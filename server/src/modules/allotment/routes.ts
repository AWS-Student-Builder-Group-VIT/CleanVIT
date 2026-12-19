import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireRole } from '../../guards/requireRole.js';
import { DIRECTOR_ROLES } from '../../guards/blockScope.js';
import { Errors } from '../../lib/errors.js';
import { blindIndex, encrypt } from '../../lib/crypto.js';
import { makeAllotmentCode, readAllotmentCode, type Allotment } from '../../lib/allotmentCode.js';

const rowSchema = z.object({
  regNo: z.string().max(40),
  email: z.string().max(200),
  name: z.string().max(200),
  block: z.string().max(60),
  room: z.string().max(20),
});

const codeBodySchema = z.object({ code: z.string().min(1).max(1000) });

const previewSchema = z.object({
  regNo: z.string(),
  name: z.string(),
  blockName: z.string(),
  roomNumber: z.string(),
  issuedAt: z.string(),
  /** False when the code was made for a different VIT email than the signed-in one. */
  isYours: z.boolean(),
  roomExists: z.boolean(),
});

const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

export function registerAllotmentRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  async function findRoom(a: Pick<Allotment, 'block' | 'room'>) {
    return prisma.room.findFirst({
      where: { number: a.room, block: { name: a.block } },
      select: { id: true, number: true, blockId: true, block: { select: { name: true } } },
    });
  }

  // The MH Director turns the hostel's allotment list into QR codes (the app draws and prints them).
  typedApp.post(
    '/director/allotment-codes',
    {
      schema: {
        tags: ['Director'],
        summary: 'Make sealed allotment QR codes for a list of students',
        body: z.object({ rows: z.array(rowSchema).min(1).max(5000) }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                index: z.number().int(),
                code: z.string().nullable(),
                problem: z.enum(['MISSING_FIELDS', 'BAD_EMAIL', 'ROOM_NOT_FOUND']).nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const rooms = await prisma.room.findMany({
        select: { number: true, block: { select: { name: true } } },
      });
      const known = new Set(rooms.map((r) => `${r.block.name.toLowerCase()}|${r.number.toLowerCase()}`));
      const now = new Date();
      return {
        items: request.body.rows.map((row, index) => {
          const r = { regNo: row.regNo.trim(), email: row.email.trim(), name: row.name.trim(), block: row.block.trim(), room: row.room.trim() };
          if (!r.regNo || !r.email || !r.name || !r.block || !r.room) return { index, code: null, problem: 'MISSING_FIELDS' as const };
          if (!EMAIL.test(r.email)) return { index, code: null, problem: 'BAD_EMAIL' as const };
          if (!known.has(`${r.block.toLowerCase()}|${r.room.toLowerCase()}`)) return { index, code: null, problem: 'ROOM_NOT_FOUND' as const };
          // Use the block's spelling from the database, so the code matches at claim time.
          const block = rooms.find((x) => x.block.name.toLowerCase() === r.block.toLowerCase())!.block.name;
          const room = rooms.find((x) => x.block.name === block && x.number.toLowerCase() === r.room.toLowerCase())!.number;
          return { index, code: makeAllotmentCode({ ...r, block, room }, now), problem: null };
        }),
      };
    },
  );

  async function open(request: { body: { code: string } }, userId: string) {
    const a = readAllotmentCode(request.body.code);
    if (!a) throw Errors.badRequest('BAD_ALLOTMENT_CODE', 'This QR code is not a CleanVIT allotment code');
    const me = await prisma.user.findUnique({ where: { id: userId }, select: { emailHash: true } });
    const isYours = !!me?.emailHash && me.emailHash === blindIndex(a.email);
    return { a, isYours };
  }

  // Student scanned their allotment QR: show what it says before they confirm.
  typedApp.post(
    '/me/allotment/preview',
    {
      config: { rateLimit: { max: 20, timeWindow: '1 minute' } },
      schema: { tags: ['Me'], summary: 'Read an allotment QR code', body: codeBodySchema, response: { 200: previewSchema } },
    },
    async (request) => {
      const session = requireRole(request, 'STUDENT');
      const { a, isYours } = await open(request, session.userId);
      const room = await findRoom(a);
      return {
        // Only show the reg no to its owner.
        regNo: isYours ? a.regNo : '',
        name: isYours ? a.name : '',
        blockName: a.block,
        roomNumber: a.room,
        issuedAt: a.issuedAt.toISOString(),
        isYours,
        roomExists: !!room,
      };
    },
  );

  // Student confirms: their room is set from the allotment, already verified.
  typedApp.post(
    '/me/allotment',
    {
      config: { rateLimit: { max: 10, timeWindow: '1 minute' } },
      schema: {
        tags: ['Me'],
        summary: 'Set my room from my allotment QR code',
        body: codeBodySchema,
        response: {
          200: z.object({
            roomId: z.string(),
            blockId: z.string(),
            blockName: z.string(),
            roomNumber: z.string(),
            status: z.enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
            source: z.enum(['MANUAL', 'CSV', 'VTOP']),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'STUDENT');
      const { a, isYours } = await open(request, session.userId);
      if (!isYours) throw Errors.forbidden('ALLOTMENT_NOT_YOURS', 'This allotment QR belongs to a different VIT email');
      const room = await findRoom(a);
      if (!room) throw Errors.conflict('ROOM_NOT_FOUND', 'The room on this allotment is not set up in CleanVIT yet');

      const regNoHash = blindIndex(a.regNo);
      const holder = await prisma.studentProfile.findUnique({ where: { regNoHash }, select: { userId: true } });
      if (holder && holder.userId !== session.userId) {
        throw Errors.conflict('REG_NO_IN_USE', 'This registration number is already linked to another account');
      }

      const data = {
        roomId: room.id,
        status: 'VERIFIED' as const,
        source: 'CSV' as const,
        regNoEnc: encrypt(a.regNo),
        regNoHash,
        decidedBy: null,
      };
      const saved = await prisma.$transaction(async (tx) => {
        const p = await tx.studentProfile.upsert({
          where: { userId: session.userId },
          create: { userId: session.userId, ...data },
          update: data,
        });
        // A room change waiting for approval is settled by the allotment.
        await tx.roomChangeRequest.updateMany({
          where: { userId: session.userId, status: 'PENDING_APPROVAL' },
          data: { status: 'REJECTED' },
        });
        if (a.name && a.name !== session.user.name) {
          await tx.user.update({ where: { id: session.userId }, data: { name: a.name } });
        }
        return p;
      });

      return {
        roomId: saved.roomId,
        blockId: room.blockId,
        blockName: room.block.name,
        roomNumber: room.number,
        status: saved.status,
        source: saved.source,
      };
    },
  );
}
