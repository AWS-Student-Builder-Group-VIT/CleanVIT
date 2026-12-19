import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireAuth } from '../../guards/requireAuth.js';
import { requireRole } from '../../guards/requireRole.js';
import { Errors } from '../../lib/errors.js';
import { ManualProfileProvider } from '../profile-providers/manualProvider.js';

const meResponseSchema = z.object({
  id: z.string().uuid(),
  role: z.enum(['STUDENT', 'CLEANER', 'SUPERVISOR', 'ADMIN', 'SUPERADMIN']),
  name: z.string(),
  mustChangePassword: z.boolean(),
  block: z
    .object({
      id: z.string().uuid(),
      name: z.string(),
    })
    .nullable(),
  profile: z
    .object({
      roomId: z.string().uuid(),
      blockId: z.string().uuid(),
      blockName: z.string(),
      roomNumber: z.string(),
      status: z.enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
    })
    .nullable(),
});

const putProfileBodySchema = z.object({
  roomId: z.string().uuid(),
});

const putProfileResponseSchema = z.object({
  roomId: z.string().uuid(),
  blockId: z.string().uuid(),
  blockName: z.string(),
  roomNumber: z.string(),
  status: z.enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
  source: z.enum(['MANUAL', 'CSV', 'VTOP']),
});

const roomChangeBodySchema = z.object({
  requestedRoomId: z.string().uuid(),
});

const roomChangeResponseSchema = z.object({
  id: z.string().uuid(),
  userId: z.string().uuid(),
  requestedRoomId: z.string().uuid(),
  status: z.enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
  createdAt: z.date(),
});

export function registerMeRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();
  const manualProvider = new ManualProfileProvider(prisma);

  typedApp.get(
    '/me',
    {
      schema: {
        tags: ['Me'],
        summary: 'Get current authenticated user and profile',
        response: { 200: meResponseSchema },
      },
    },
    async (request) => {
      const session = requireAuth(request);
      const { user } = session;
      return {
        id: user.id,
        role: user.role,
        name: user.name,
        mustChangePassword: user.mustChangePassword,
        block:
          user.blockId && user.blockName
            ? { id: user.blockId, name: user.blockName }
            : null,
        profile: user.profile,
      };
    },
  );

  typedApp.put(
    '/me/language',
    {
      schema: {
        tags: ['Me'],
        summary: 'Save the app language, so notifications come in it',
        body: z.object({ language: z.enum(['en', 'hi', 'ta']) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const session = requireAuth(request);
      await prisma.user.update({ where: { id: session.userId }, data: { language: request.body.language } });
      return reply.status(204).send(null);
    },
  );

  typedApp.put(
    '/me/profile',
    {
      schema: {
        tags: ['Me'],
        summary: 'Set or update student hostel room profile',
        body: putProfileBodySchema,
        response: { 200: putProfileResponseSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'STUDENT');

      if (session.user.profile?.status === 'VERIFIED') {
        throw Errors.conflict(
          'PROFILE_LOCKED',
          'Profile is already verified; submit a room change request instead',
        );
      }

      const resolved = await manualProvider.resolve(request.body);
      // Auto-approve only into an empty room, and never after a supervisor said no. Otherwise
      // anyone could attach themselves to another student's room and act on its requests.
      const previous = await prisma.studentProfile.findUnique({ where: { userId: session.userId }, select: { status: true } });
      const roomTaken = await prisma.studentProfile.count({
        where: { roomId: resolved.roomId, status: 'VERIFIED', userId: { not: session.userId } },
      });
      const autoOk = resolved.verified && previous?.status !== 'REJECTED' && roomTaken === 0;
      const status = autoOk ? 'VERIFIED' : 'PENDING_APPROVAL';

      const saved = await prisma.studentProfile.upsert({
        where: { userId: session.userId },
        create: {
          userId: session.userId,
          roomId: resolved.roomId,
          status,
          source: 'MANUAL',
        },
        update: {
          roomId: resolved.roomId,
          status,
          source: 'MANUAL',
          decidedBy: null,
        },
        include: {
          room: {
            include: { block: { select: { name: true } } },
          },
        },
      });

      return {
        roomId: saved.roomId,
        blockId: saved.room.blockId,
        blockName: saved.room.block.name,
        roomNumber: saved.room.number,
        status: saved.status,
        source: saved.source,
      };
    },
  );

  typedApp.post(
    '/me/room-change',
    {
      schema: {
        tags: ['Me'],
        summary: 'Request a room change for admin approval',
        body: roomChangeBodySchema,
        response: { 201: roomChangeResponseSchema },
      },
    },
    async (request, reply) => {
      const session = requireRole(request, 'STUDENT');
      const { requestedRoomId } = request.body;

      if (session.user.profile?.roomId === requestedRoomId) {
        throw Errors.badRequest('SAME_ROOM', 'Requested room is already your current room');
      }

      const room = await prisma.room.findUnique({
        where: { id: requestedRoomId },
        select: { id: true },
      });
      if (!room) {
        throw Errors.notFound('Requested room not found');
      }

      const existingPending = await prisma.roomChangeRequest.findFirst({
        where: {
          userId: session.userId,
          status: 'PENDING_APPROVAL',
        },
        select: { id: true },
      });
      if (existingPending) {
        throw Errors.conflict(
          'ROOM_CHANGE_PENDING',
          'A room change request is already pending approval',
        );
      }

      const created = await prisma.roomChangeRequest.create({
        data: {
          userId: session.userId,
          requestedRoomId,
          status: 'PENDING_APPROVAL',
        },
      });

      return reply.status(201).send(created);
    },
  );
}
