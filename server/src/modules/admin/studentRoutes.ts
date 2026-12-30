import { asSystem } from '../../lib/rls.js';
import type { FastifyInstance } from 'fastify';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { DIRECTOR_ROLES, inHostel } from '../../guards/blockScope.js';
import { requireRole } from '../../guards/requireRole.js';
import { blindIndex, decrypt, encrypt } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { check, nameProblem, regNoInName, regNoProblem } from '../../lib/limits.js';
import { paginationQuerySchema, toSkipTake } from '../../lib/pagination.js';
import { generateTemporaryPassword, hashPassword } from '../../lib/password.js';
import { revokeAllUserSessions } from '../../lib/session.js';
import { HOSTELS, findOpenRoom, requireBed, requireOpenBlock } from '../blocks/campus.js';
import { bulkImportStudents, IMPORT_BODY_LIMIT } from './bulkImport.js';
import { endYear, yearEndCounts } from './yearEnd.js';
import { importStaff, importSupervisors, USERNAME, type PeoplePreview, type PeopleResult } from './peopleImport.js';

function safeDecrypt(cipher: string | null): string | null {
  if (!cipher) return null;
  try {
    return decrypt(cipher);
  } catch {
    return null;
  }
}

/** Turns "that email or reg no is taken" from the database into a message the Superadmin can act on. */
function explainDuplicate(err: unknown): unknown {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') return err;
  return JSON.stringify(err.meta?.target ?? '').includes('regNoHash')
    ? Errors.conflict('REGNO_EXISTS', 'Another student already has this registration number')
    : Errors.conflict('EMAIL_EXISTS', 'A user with this email already exists');
}

/** Students sign in with their VIT email, so any other address would lock them out. */
const studentEmailProblem = (email: string) => {
  const domains = getEnv().ALLOWED_EMAIL_DOMAINS;
  return domains.includes(email.split('@')[1] ?? '') ? null : `Students sign in with a VIT email (${domains.map((d) => `@${d}`).join(' or ')})`;
};

export function registerSuperadminDirectoryRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  // ---------- Student CRUD ----------

  typedApp.get(
    '/superadmin/students',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'List all students with block/room allocation',
        querystring: paginationQuerySchema.extend({
          q: z.string().trim().max(100).optional(),
          blockId: z.string().uuid().optional(),
          hostel: z.enum(HOSTELS).optional(),
          noRoom: z.enum(['true', 'false']).optional(),
          roomId: z.string().uuid().optional().describe('Only who lives in this room, turned off or not'),
        }),
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const { q, blockId, hostel, noRoom, roomId, page, pageSize } = request.query;

      // Emails and reg nos are stored encrypted, so they match only when typed in full. Looked up
      // on their own first: one query for everything is slow with a whole campus in the list.
      const hash = q ? blindIndex(q) : '';
      const exact = q
        ? ((await prisma.user.findUnique({ where: { emailHash: hash }, select: { id: true } }))?.id ??
          (await prisma.studentProfile.findUnique({ where: { regNoHash: hash }, select: { userId: true } }))?.userId)
        : undefined;
      // Otherwise a search with a number in it means a room, anything else a name.
      // A whole reg no that isn't saved yet can still be found in the student's Google name.
      const byRoom = !!q && !exact && noRoom !== 'true' && /\d/.test(q) && !regNoInName(q);
      const room = {
        ...(blockId ? { blockId } : hostel ? { block: inHostel(hostel) } : {}),
        ...(byRoom ? { number: { contains: q, mode: 'insensitive' as const } } : {}),
      };
      const where = {
        role: 'STUDENT' as const,
        ...(roomId ? { profile: { roomId } } : noRoom === 'true' ? { profile: null, isActive: true } : blockId || hostel || byRoom ? { profile: { room } } : {}),
        ...(exact ? { id: exact } : q && !byRoom ? { name: { contains: q, mode: 'insensitive' as const } } : {}),
      };

      const [rows, total] = await Promise.all([
        prisma.user.findMany({
          where,
          // An import adds thousands at the same moment: the id keeps pages from overlapping.
          orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
          ...toSkipTake({ page, pageSize }),
          include: {
            profile: {
              include: {
                room: { include: { block: { select: { id: true, name: true } } } },
              },
            },
          },
        }),
        prisma.user.count({ where }),
      ]);

      return {
        items: rows.map((u) => ({
          id: u.id,
          name: u.name,
          email: safeDecrypt(u.emailEnc),
          regNo: safeDecrypt(u.profile?.regNoEnc ?? null),
          blockId: u.profile?.room.block.id ?? null,
          blockName: u.profile?.room.block.name ?? null,
          roomId: u.profile?.roomId ?? null,
          roomNumber: u.profile?.room.number ?? null,
          isActive: u.isActive,
          createdAt: u.createdAt,
        })),
        page,
        pageSize,
        total,
      };
    },
  );

  typedApp.post(
    '/superadmin/students',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Create a student and assign block/room directly',
        body: z.object({
          name: z.string().trim().min(1).max(120),
          email: z.string().trim().email(),
          regNo: z.string().trim().max(30).optional(),
          block: z.string().trim().min(1).max(50),
          room: z.string().trim().min(1).max(20),
        }),
      },
    },
    async (request, reply) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const email = request.body.email.toLowerCase();
      const emailHash = blindIndex(email);
      check(nameProblem, request.body.name);
      check(studentEmailProblem, email);
      check(regNoProblem, request.body.regNo?.toUpperCase());

      const existing = await prisma.user.findUnique({ where: { emailHash }, select: { id: true } });
      if (existing) {
        throw Errors.conflict('EMAIL_EXISTS', 'A user with this email already exists');
      }

      const room = await findOpenRoom(prisma, request.body.block, request.body.room);
      const regNo = request.body.regNo ? request.body.regNo.toUpperCase() : null;

      const created = await prisma
        .$transaction(async (tx) => {
        await requireOpenBlock(tx, room.block.id);
        await requireBed(tx, room.id);
        const user = await tx.user.create({
          data: {
            role: 'STUDENT',
            name: request.body.name,
            emailEnc: encrypt(email),
            emailHash,
          },
        });
        await tx.studentProfile.create({
          data: {
            userId: user.id,
            regNoEnc: regNo ? encrypt(regNo) : null,
            regNoHash: regNo ? blindIndex(regNo) : null,
            roomId: room.id,
            status: 'VERIFIED',
            source: 'MANUAL',
            decidedBy: session.userId,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: session.userId,
            action: 'STUDENT_CREATE',
            target: user.id,
            meta: { block: room.block.name, room: room.number },
          },
        });
        return user;
      })
        .catch((err: unknown) => {
          throw explainDuplicate(err);
        });

      return reply.status(201).send({
        id: created.id,
        name: created.name,
        email,
        regNo,
        blockId: room.block.id,
        blockName: room.block.name,
        roomId: room.id,
        roomNumber: room.number,
        isActive: created.isActive,
      });
    },
  );

  typedApp.patch(
    '/superadmin/students/:id',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Edit student details or room allocation directly',
        params: z.object({ id: z.string().uuid() }),
        body: z.object({
          name: z.string().trim().min(1).max(120).optional(),
          email: z.string().trim().email().optional(),
          regNo: z.string().trim().max(30).nullable().optional(),
          block: z.string().trim().min(1).max(50).optional(),
          room: z.string().trim().min(1).max(20).optional(),
          isActive: z.boolean().optional(),
        }),
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const user = await prisma.user.findFirst({
        where: { id: request.params.id, role: 'STUDENT' },
        include: { profile: { include: { room: { include: { block: true } } } } },
      });
      if (!user) throw Errors.notFound('Student not found');
      check(nameProblem, request.body.name, user.name);
      check(studentEmailProblem, request.body.email?.toLowerCase(), safeDecrypt(user.emailEnc));
      check(regNoProblem, request.body.regNo?.toUpperCase(), safeDecrypt(user.profile?.regNoEnc ?? null));

      let targetRoomId = user.profile?.roomId ?? null;
      let targetBlockId = user.profile?.room.blockId ?? null;
      if (request.body.block && request.body.room) {
        const room = await findOpenRoom(prisma, request.body.block, request.body.room);
        targetRoomId = room.id;
        targetBlockId = room.block.id;
      }
      const moved = targetRoomId !== (user.profile?.roomId ?? null);
      // The registration number is saved with the room, so without one it would quietly be lost.
      if (request.body.regNo && !targetRoomId) {
        throw Errors.badRequest('ROOM_REQUIRED', 'Pick a block and room too. The registration number is saved with them.');
      }

      const nextEmail = request.body.email?.toLowerCase();
      await prisma
        .$transaction(async (tx) => {
        // Moving into a closed block, or turning an account back on inside one, is refused.
        if (targetBlockId && (moved || (request.body.isActive && !user.isActive))) {
          await requireOpenBlock(tx, targetBlockId);
        }
        // Only someone new to the room needs a free bed.
        const staysOn = request.body.isActive ?? user.isActive;
        if (targetRoomId && staysOn && (moved || !user.isActive)) await requireBed(tx, targetRoomId, user.id);
        await tx.user.update({
          where: { id: user.id },
          data: {
            ...(request.body.name !== undefined ? { name: request.body.name } : {}),
            ...(nextEmail !== undefined
              ? { emailEnc: encrypt(nextEmail), emailHash: blindIndex(nextEmail) }
              : {}),
            ...(request.body.isActive !== undefined ? { isActive: request.body.isActive } : {}),
          },
        });

        if (targetRoomId) {
          const regNo =
            request.body.regNo !== undefined
              ? request.body.regNo
                ? request.body.regNo.toUpperCase()
                : null
              : undefined;
          await tx.studentProfile.upsert({
            where: { userId: user.id },
            create: {
              userId: user.id,
              roomId: targetRoomId,
              regNoEnc: regNo ? encrypt(regNo) : null,
              regNoHash: regNo ? blindIndex(regNo) : null,
              status: 'VERIFIED',
              source: 'MANUAL',
              decidedBy: session.userId,
            },
            update: {
              roomId: targetRoomId,
              // Placing a student approves them; fixing a name or turning them off must not.
              ...(request.body.room ? { status: 'VERIFIED' as const, decidedBy: session.userId } : {}),
              ...(regNo !== undefined
                ? {
                    regNoEnc: regNo ? encrypt(regNo) : null,
                    regNoHash: regNo ? blindIndex(regNo) : null,
                  }
                : {}),
            },
          });
        }

        await tx.auditLog.create({
          data: {
            actorId: session.userId,
            action:
              request.body.isActive !== undefined && request.body.isActive !== user.isActive
                ? request.body.isActive
                  ? 'USER_ACTIVATE'
                  : 'USER_DEACTIVATE'
                : moved
                  ? 'STUDENT_MOVE'
                  : 'STUDENT_UPDATE',
            target: user.id,
          },
        });
      })
        .catch((err: unknown) => {
          throw explainDuplicate(err);
        });

      if (request.body.isActive === false) {
        await revokeAllUserSessions(prisma, user.id);
      }

      return { ok: true };
    },
  );

  typedApp.delete(
    '/superadmin/students/:id',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Delete or deactivate a student record',
        params: z.object({ id: z.string().uuid() }),
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const user = await prisma.user.findFirst({
        where: { id: request.params.id, role: 'STUDENT' },
        select: { id: true, _count: { select: { requests: true } } },
      });
      if (!user) throw Errors.notFound('Student not found');

      await revokeAllUserSessions(prisma, user.id);

      if (user._count.requests === 0) {
        await prisma.$transaction(async (tx) => {
          await tx.studentProfile.deleteMany({ where: { userId: user.id } });
          await tx.studentTimetable.deleteMany({ where: { userId: user.id } });
          await tx.pushSubscription.deleteMany({ where: { userId: user.id } });
          await tx.session.deleteMany({ where: { userId: user.id } });
          await tx.user.delete({ where: { id: user.id } });
          await tx.auditLog.create({
            data: { actorId: session.userId, action: 'STUDENT_DELETE', target: user.id },
          });
        });
      } else {
        await prisma.user.update({
          where: { id: user.id },
          data: { isActive: false },
        });
        await prisma.auditLog.create({
          data: { actorId: session.userId, action: 'STUDENT_DEACTIVATE', target: user.id },
        });
      }

      return { ok: true, outcome: user._count.requests === 0 ? 'deleted' : 'turned_off' };
    },
  );

  /**
   * Every import has a twin ending in /check that saves nothing and says what would happen. It is its
   * own address, not an option, so a server from before it existed can never save a preview.
   */
  const text = z.string().default('');
  const studentRows = z.array(z.object({ regNo: text, email: text, name: text, block: text, room: text })).min(1).max(5000);

  typedApp.post(
    '/superadmin/students/import',
    {
      bodyLimit: IMPORT_BODY_LIMIT,
      schema: {
        tags: ['Superadmin'],
        summary: 'Bulk upload students and block/room assignments with row-level validation summary',
        body: z.object({ rows: studentRows }),
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      return bulkImportStudents(prisma, request.body.rows, session.userId);
    },
  );

  typedApp.post(
    '/superadmin/students/import/check',
    {
      bodyLimit: IMPORT_BODY_LIMIT,
      schema: {
        tags: ['Superadmin'],
        summary: 'What importing these students would do. Saves nothing',
        body: z.object({ rows: studentRows, rooms: z.array(z.object({ block: text, number: text, beds: text })).max(5000).default([]) }),
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      return bulkImportStudents(prisma, request.body.rows, session.userId, { rooms: request.body.rooms });
    },
  );

  const people = [
    { path: 'staff', what: 'cleaning staff', rows: z.array(z.object({ name: text, empId: text, block: text, floors: text.optional() })).min(1).max(5000), run: importStaff },
    { path: 'supervisors', what: 'supervisors', rows: z.array(z.object({ name: text, username: text, email: text, blocks: text })).min(1).max(500), run: importSupervisors },
  ] as const;
  for (const { path, what, rows, run } of people) {
    // Each `run` takes the rows its own schema describes.
    const start = run as (prisma: PrismaClient, rows: unknown[], actorId: string, preview?: PeoplePreview) => Promise<PeopleResult>;
    typedApp.post(
      `/superadmin/${path}/import`,
      {
        bodyLimit: IMPORT_BODY_LIMIT,
        schema: { tags: ['Superadmin'], summary: `Add or update ${what} from a file. Says which rows failed and why`, body: z.object({ rows }) },
      },
      async (request) => start(prisma, request.body.rows, requireRole(request, ...DIRECTOR_ROLES).userId),
    );
    typedApp.post(
      `/superadmin/${path}/import/check`,
      {
        bodyLimit: IMPORT_BODY_LIMIT,
        schema: { tags: ['Superadmin'], summary: `What importing these ${what} would do. Saves nothing`, body: z.object({ rows, blocks: z.array(z.string().max(50)).max(200).default([]) }) },
      },
      async (request) => start(prisma, request.body.rows, requireRole(request, ...DIRECTOR_ROLES).userId, { blocks: request.body.blocks }),
    );
  }

  // ---------- Year end ----------

  const yearEndSchema = z.object({ students: z.number().int(), openRequests: z.number().int(), requests: z.number().int(), since: z.date().nullable() });

  typedApp.get(
    '/superadmin/year-end',
    { schema: { tags: ['Superadmin'], summary: 'How much ending the year would remove. Changes nothing', response: { 200: yearEndSchema } } },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      return yearEndCounts(prisma);
    },
  );

  typedApp.post(
    '/superadmin/year-end',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Remove every student and their details for good. Blocks, rooms, staff and request figures stay',
        body: z.object({ students: z.number().int().min(1).describe('How many students there are, as typed to confirm. Refused if it is not the number right now') }),
        response: { 200: yearEndSchema },
      },
    },
    // Superadmin only; it locks tables, which needs the owner role.
    async (request) => {
      const { userId } = requireRole(request, ...DIRECTOR_ROLES);
      return asSystem(() => endYear(prisma, userId, request.body.students));
    },
  );

  typedApp.get(
    '/superadmin/students/export',
    { schema: { tags: ['Superadmin'], summary: 'Every student at once, for an Excel file' } },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const rows = await prisma.user.findMany({
        where: { role: 'STUDENT' },
        select: { name: true, emailEnc: true, isActive: true, profile: { select: { regNoEnc: true, room: { select: { number: true, block: { select: { name: true } } } } } } },
      });
      return {
        items: rows.map((u) => ({
          name: u.name,
          email: safeDecrypt(u.emailEnc),
          regNo: safeDecrypt(u.profile?.regNoEnc ?? null) ?? regNoInName(u.name),
          blockName: u.profile?.room.block.name ?? null,
          roomNumber: u.profile?.room.number ?? null,
          isActive: u.isActive,
        })),
      };
    },
  );

  // ---------- Multi-block Supervisor / Vendor CRUD ----------

  typedApp.get(
    '/superadmin/supervisors',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'List supervisors/vendors with assigned blocks and email',
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const rows = await prisma.user.findMany({
        where: { role: 'SUPERVISOR' },
        orderBy: { createdAt: 'desc' },
        include: {
          block: { select: { id: true, name: true } },
          supervisorBlocks: { include: { block: { select: { id: true, name: true } } } },
        },
      });

      return {
        items: rows.map((u) => {
          const map = new Map<string, string>();
          if (u.block) map.set(u.block.id, u.block.name);
          for (const sb of u.supervisorBlocks) map.set(sb.block.id, sb.block.name);
          const blocks = [...map.entries()]
            .map(([id, name]) => ({ id, name }))
            .sort((a, b) => a.name.localeCompare(b.name));
          return {
            id: u.id,
            name: u.name,
            email: safeDecrypt(u.emailEnc),
            username: u.username,
            blocks,
            isActive: u.isActive,
            mustChangePassword: u.mustChangePassword,
            lastLoginAt: u.lastLoginAt,
            createdAt: u.createdAt,
          };
        }),
      };
    },
  );

  typedApp.post(
    '/superadmin/supervisors',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Create a supervisor/vendor account with username, temporary password, and multiple blocks',
        body: z.object({
          name: z.string().trim().min(1).max(120),
          username: z.string().trim().regex(USERNAME, 'Username: 3-30 letters/numbers/._-'),
          email: z.string().trim().email().optional(),
          blockIds: z.array(z.string().uuid()).min(1),
        }),
      },
    },
    async (request, reply) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      check(nameProblem, request.body.name);
      const username = request.body.username;
      const existingUsername = await prisma.user.findUnique({ where: { username }, select: { id: true } });
      if (existingUsername) {
        throw Errors.conflict('USERNAME_EXISTS', 'Username is already taken');
      }

      const email = request.body.email ? request.body.email.toLowerCase() : null;
      const emailHash = email ? blindIndex(email) : null;
      if (emailHash) {
        const existingEmail = await prisma.user.findUnique({ where: { emailHash }, select: { id: true } });
        if (existingEmail) {
          throw Errors.conflict('EMAIL_EXISTS', 'A user with this email already exists');
        }
      }

      const uniqueBlockIds = [...new Set(request.body.blockIds)];
      const blocks = await prisma.block.findMany({
        where: { id: { in: uniqueBlockIds }, closedAt: null },
        select: { id: true, name: true },
      });
      if (blocks.length !== uniqueBlockIds.length) {
        throw Errors.badRequest('INVALID_BLOCK', 'One or more blockIds do not exist');
      }

      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);

      const created = await prisma.$transaction(async (tx) => {
        const user = await tx.user.create({
          data: {
            role: 'SUPERVISOR',
            name: request.body.name,
            username,
            passwordHash,
            mustChangePassword: true,
            ...(email && emailHash ? { emailEnc: encrypt(email), emailHash } : {}),
            blockId: uniqueBlockIds[0]!,
            isActive: true,
          },
        });
        await tx.supervisorBlock.createMany({
          data: uniqueBlockIds.map((blockId) => ({ userId: user.id, blockId })),
        });
        await tx.auditLog.create({
          data: {
            actorId: session.userId,
            action: 'SUPERVISOR_CREATE',
            target: user.id,
            meta: { blockIds: uniqueBlockIds },
          },
        });
        return user;
      });

      return reply.status(201).send({
        id: created.id,
        name: created.name,
        username: created.username,
        email,
        blocks,
        isActive: created.isActive,
        mustChangePassword: created.mustChangePassword,
        temporaryPassword,
      });
    },
  );

  typedApp.patch(
    '/superadmin/supervisors/:id',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Update supervisor/vendor name, email, active state, or assigned blocks',
        params: z.object({ id: z.string().uuid() }),
        body: z.object({
          name: z.string().trim().min(1).max(120).optional(),
          email: z.string().trim().email().optional(),
          /** Empty takes them off every block; the account stays. */
          blockIds: z.array(z.string().uuid()).optional(),
          isActive: z.boolean().optional(),
        }),
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const user = await prisma.user.findFirst({
        where: { id: request.params.id, role: 'SUPERVISOR' },
        select: { id: true, name: true, emailHash: true },
      });
      if (!user) throw Errors.notFound('Supervisor not found');
      check(nameProblem, request.body.name, user.name);

      const uniqueBlockIds = request.body.blockIds ? [...new Set(request.body.blockIds)] : undefined;
      if (uniqueBlockIds) {
        const count = await prisma.block.count({ where: { id: { in: uniqueBlockIds }, closedAt: null } });
        if (count !== uniqueBlockIds.length) {
          throw Errors.badRequest('INVALID_BLOCK', 'One or more blockIds do not exist');
        }
      }

      const nextEmail = request.body.email?.toLowerCase();
      await prisma.$transaction(async (tx) => {
        await tx.user.update({
          where: { id: user.id },
          data: {
            ...(request.body.name !== undefined ? { name: request.body.name } : {}),
            ...(nextEmail !== undefined
              ? { emailEnc: encrypt(nextEmail), emailHash: blindIndex(nextEmail) }
              : {}),
            ...(uniqueBlockIds ? { blockId: uniqueBlockIds[0] ?? null } : {}),
            ...(request.body.isActive !== undefined ? { isActive: request.body.isActive } : {}),
          },
        });
        if (uniqueBlockIds) {
          await tx.supervisorBlock.deleteMany({ where: { userId: user.id } });
          await tx.supervisorBlock.createMany({
            data: uniqueBlockIds.map((blockId) => ({ userId: user.id, blockId })),
          });
        }
        await tx.auditLog.create({
          data: {
            actorId: session.userId,
            action:
              request.body.isActive === undefined
                ? 'SUPERVISOR_UPDATE'
                : request.body.isActive
                  ? 'USER_ACTIVATE'
                  : 'USER_DEACTIVATE',
            target: user.id,
          },
        });
      })
        .catch((err: unknown) => {
          throw explainDuplicate(err);
        });

      // The email is their sign-in: whoever used the old one is signed out.
      const newEmail = nextEmail !== undefined && blindIndex(nextEmail) !== user.emailHash;
      if (request.body.isActive === false || newEmail) {
        await revokeAllUserSessions(prisma, user.id);
      }
      return { ok: true };
    },
  );

  typedApp.delete(
    '/superadmin/supervisors/:id',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Remove/deactivate a supervisor/vendor account',
        params: z.object({ id: z.string().uuid() }),
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const user = await prisma.user.findFirst({
        where: { id: request.params.id, role: 'SUPERVISOR' },
        select: { id: true, name: true, lastLoginAt: true, _count: { select: { assignedByRequests: true } } },
      });
      if (!user) throw Errors.notFound('Supervisor not found');

      // Never signed in, so nothing in the records points at them: remove the account itself.
      if (!user.lastLoginAt && user._count.assignedByRequests === 0) {
        await prisma.$transaction([
          prisma.session.deleteMany({ where: { userId: user.id } }),
          prisma.user.delete({ where: { id: user.id } }),
          prisma.auditLog.create({
            data: { actorId: session.userId, action: 'SUPERVISOR_DELETE', target: user.id, meta: { name: user.name } },
          }),
        ]);
        return { ok: true, outcome: 'deleted' };
      }

      await revokeAllUserSessions(prisma, user.id);
      await prisma.user.update({
        where: { id: user.id },
        data: { isActive: false },
      });
      await prisma.auditLog.create({
        data: { actorId: session.userId, action: 'SUPERVISOR_REMOVE', target: user.id },
      });
      return { ok: true, outcome: 'turned_off' };
    },
  );
}
