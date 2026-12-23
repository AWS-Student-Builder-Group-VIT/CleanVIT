import type { FastifyInstance } from 'fastify';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { DIRECTOR_ROLES } from '../../guards/blockScope.js';
import { requireRole } from '../../guards/requireRole.js';
import { blindIndex, decrypt, encrypt } from '../../lib/crypto.js';
import { AppError, Errors } from '../../lib/errors.js';
import { paginationQuerySchema, toSkipTake } from '../../lib/pagination.js';
import { generateTemporaryPassword, hashPassword } from '../../lib/password.js';
import { revokeAllUserSessions } from '../../lib/session.js';
import { findOpenRoom, requireOpenBlock } from '../blocks/campus.js';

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
          noRoom: z.enum(['true', 'false']).optional(),
        }),
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const { q, blockId, noRoom, page, pageSize } = request.query;

      const where = {
        role: 'STUDENT' as const,
        ...(noRoom === 'true'
          ? { profile: null, isActive: true }
          : blockId
            ? { profile: { room: { blockId } } }
            : {}),
        ...(q
          ? {
              OR: [
                { name: { contains: q, mode: 'insensitive' as const } },
                { profile: { room: { number: { contains: q, mode: 'insensitive' as const } } } },
                // Stored encrypted, so these two only match when typed in full.
                { emailHash: blindIndex(q.toLowerCase()) },
                { profile: { regNoHash: blindIndex(q.toUpperCase()) } },
              ],
            }
          : {}),
      };

      const [rows, total] = await Promise.all([
        prisma.user.findMany({
          where,
          orderBy: { createdAt: 'desc' },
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

      const existing = await prisma.user.findUnique({ where: { emailHash }, select: { id: true } });
      if (existing) {
        throw Errors.conflict('EMAIL_EXISTS', 'A user with this email already exists');
      }

      const room = await findOpenRoom(prisma, request.body.block, request.body.room);
      const regNo = request.body.regNo ? request.body.regNo.toUpperCase() : null;

      const created = await prisma
        .$transaction(async (tx) => {
        await requireOpenBlock(tx, room.block.id);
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

      let targetRoomId = user.profile?.roomId ?? null;
      let targetBlockId = user.profile?.room.blockId ?? null;
      if (request.body.block && request.body.room) {
        const room = await findOpenRoom(prisma, request.body.block, request.body.room);
        targetRoomId = room.id;
        targetBlockId = room.block.id;
      }
      const moved = targetRoomId !== (user.profile?.roomId ?? null);

      const nextEmail = request.body.email?.toLowerCase();
      await prisma
        .$transaction(async (tx) => {
        // Moving into a closed block, or turning an account back on inside one, is refused.
        if (targetBlockId && (moved || (request.body.isActive && !user.isActive))) {
          await requireOpenBlock(tx, targetBlockId);
        }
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

  typedApp.post(
    '/superadmin/students/import',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Bulk upload students and block/room assignments with row-level validation summary',
        body: z.object({
          rows: z
            .array(
              z.object({
                regNo: z.string().optional().default(''),
                email: z.string().default(''),
                name: z.string().default(''),
                block: z.string().default(''),
                room: z.string().default(''),
              }),
            )
            .min(1)
            .max(5000),
        }),
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      let succeeded = 0;
      const failed: Array<{ row: number; email?: string; reason: string }> = [];

      for (let idx = 0; idx < request.body.rows.length; idx++) {
        const raw = request.body.rows[idx]!;
        const rowNum = idx + 1;
        const email = raw.email.trim().toLowerCase();
        const name = raw.name.trim();
        const block = raw.block.trim().toUpperCase();
        const roomNum = raw.room.trim().toUpperCase();
        const regNo = raw.regNo.trim().toUpperCase();

        if (!email || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
          failed.push({ row: rowNum, email: raw.email, reason: 'Invalid or missing email' });
          continue;
        }
        if (!name) {
          failed.push({ row: rowNum, email, reason: 'Missing student name' });
          continue;
        }
        if (!block || !roomNum) {
          failed.push({ row: rowNum, email, reason: 'Missing block or room' });
          continue;
        }

        try {
          const room = await findOpenRoom(prisma, block, roomNum);
          const emailHash = blindIndex(email);
          const regNoHash = regNo ? blindIndex(regNo) : null;

          const existing = await prisma.user.findUnique({
            where: { emailHash },
            select: { id: true, role: true },
          });

          if (existing && existing.role !== 'STUDENT') {
            failed.push({ row: rowNum, email, reason: `Email belongs to ${existing.role}` });
            continue;
          }

          await prisma.$transaction(async (tx) => {
            await requireOpenBlock(tx, room.block.id);
            const user = existing
              ? await tx.user.update({
                  where: { id: existing.id },
                  data: { name, isActive: true },
                })
              : await tx.user.create({
                  data: {
                    role: 'STUDENT',
                    name,
                    emailEnc: encrypt(email),
                    emailHash,
                  },
                });

            await tx.studentProfile.upsert({
              where: { userId: user.id },
              create: {
                userId: user.id,
                regNoEnc: regNo ? encrypt(regNo) : null,
                regNoHash,
                roomId: room.id,
                status: 'VERIFIED',
                source: 'CSV',
                decidedBy: session.userId,
              },
              update: {
                regNoEnc: regNo ? encrypt(regNo) : null,
                regNoHash,
                roomId: room.id,
                status: 'VERIFIED',
                source: 'CSV',
                decidedBy: session.userId,
              },
            });
          });
          succeeded++;
        } catch (raw) {
          const err = explainDuplicate(raw);
          if (!(err instanceof AppError)) request.log.error({ err }, 'student import row failed');
          failed.push({
            row: rowNum,
            email,
            reason: err instanceof AppError ? err.message : 'Could not save this row',
          });
        }
      }

      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: 'STUDENTS_BULK_IMPORT',
          meta: { total: request.body.rows.length, succeeded, failedCount: failed.length },
        },
      });

      return { succeeded, failed };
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
          username: z.string().trim().regex(/^[A-Za-z0-9._-]{3,30}$/, 'Username: 3-30 letters/numbers/._-'),
          email: z.string().trim().email().optional(),
          blockIds: z.array(z.string().uuid()).min(1),
        }),
      },
    },
    async (request, reply) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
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
        select: { id: true },
      });
      if (!user) throw Errors.notFound('Supervisor not found');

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

      if (request.body.isActive === false) {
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
