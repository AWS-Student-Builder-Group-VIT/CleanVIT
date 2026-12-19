import type { FastifyInstance } from 'fastify';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireRole } from '../../guards/requireRole.js';
import { DIRECTOR_ROLES, isDirector } from '../../guards/blockScope.js';
import { Errors } from '../../lib/errors.js';
import { paginationQuerySchema, toSkipTake } from '../../lib/pagination.js';
import { generateTemporaryPassword, hashPassword } from '../../lib/password.js';
import { revokeAllUserSessions } from '../../lib/session.js';
import { importRooms, importStudents } from './importService.js';

const importResultSchema = z.object({
  created: z.number().int(),
  updated: z.number().int(),
  skipped: z.number().int(),
});

const blockDtoSchema = z.object({
  id: z.string().uuid(),
  name: z.string(),
});

const supervisorDtoSchema = z.object({
  id: z.string().uuid(),
  username: z.string().nullable(),
  name: z.string(),
  blockId: z.string().uuid().nullable(),
  blockName: z.string().nullable(),
  isActive: z.boolean(),
  mustChangePassword: z.boolean(),
  createdAt: z.date(),
});

export function registerAdminRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.post(
    '/admin/blocks',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Create a hostel block',
        body: z.object({ name: z.string().trim().min(1).max(50) }),
        response: { 201: blockDtoSchema },
      },
    },
    async (request, reply) => {
      requireRole(request, ...DIRECTOR_ROLES);
      try {
        const block = await prisma.block.create({
          data: { name: request.body.name },
          select: { id: true, name: true },
        });
        return reply.status(201).send(block);
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw Errors.conflict('BLOCK_EXISTS', 'Block already exists');
        }
        throw err;
      }
    },
  );

  typedApp.get(
    '/admin/blocks',
    {
      schema: {
        tags: ['Admin'],
        summary: 'List all blocks (admin)',
        response: { 200: z.object({ items: z.array(blockDtoSchema) }) },
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const items = await prisma.block.findMany({
        orderBy: { name: 'asc' },
        select: { id: true, name: true },
      });
      return { items };
    },
  );

  typedApp.post(
    '/admin/rooms/import',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Bulk import blocks and rooms idempotently',
        body: z.object({
          rows: z
            .array(
              z.object({
                block: z.string().min(1).max(50),
                number: z.string().min(1).max(20),
              }),
            )
            .min(1)
            .max(5000),
        }),
        response: { 200: importResultSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      return importRooms(prisma, request.body.rows, session.userId);
    },
  );

  typedApp.post(
    '/admin/students/import',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Bulk import pre-verified student profiles idempotently',
        body: z.object({
          rows: z
            .array(
              z.object({
                regNo: z.string().min(1).max(30),
                email: z.string().email(),
                name: z.string().min(1).max(120),
                block: z.string().min(1).max(50),
                room: z.string().min(1).max(20),
              }),
            )
            .min(1)
            .max(5000),
        }),
        response: { 200: importResultSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      return importStudents(prisma, request.body.rows, session.userId);
    },
  );

  typedApp.post(
    '/admin/supervisors',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Create a block supervisor with a one-time temporary password',
        body: z.object({
          username: z.string().trim().min(3).max(50),
          name: z.string().trim().min(1).max(120),
          blockId: z.string().uuid(),
        }),
        response: {
          201: z.object({
            supervisor: supervisorDtoSchema,
            temporaryPassword: z.string(),
          }),
        },
      },
    },
    async (request, reply) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { username, name, blockId } = request.body;

      const block = await prisma.block.findUnique({
        where: { id: blockId },
        select: { id: true, name: true },
      });
      if (!block) {
        throw Errors.notFound('Block not found');
      }

      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);

      try {
        const created = await prisma.user.create({
          data: {
            role: 'SUPERVISOR',
            username,
            name,
            passwordHash,
            blockId: block.id,
            mustChangePassword: true,
          },
        });

        await prisma.auditLog.create({
          data: {
            actorId: session.userId,
            action: 'SUPERVISOR_CREATE',
            target: created.id,
            meta: { username, blockId: block.id },
          },
        });

        return reply.status(201).send({
          supervisor: {
            id: created.id,
            username: created.username,
            name: created.name,
            blockId: created.blockId,
            blockName: block.name,
            isActive: created.isActive,
            mustChangePassword: created.mustChangePassword,
            createdAt: created.createdAt,
          },
          temporaryPassword,
        });
      } catch (err) {
        if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
          throw Errors.conflict('USERNAME_EXISTS', 'Username already exists');
        }
        throw err;
      }
    },
  );

  typedApp.get(
    '/admin/supervisors',
    {
      schema: {
        tags: ['Admin'],
        summary: 'List all supervisors',
        response: {
          200: z.object({
            items: z.array(supervisorDtoSchema),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const supervisors = await prisma.user.findMany({
        where: { role: 'SUPERVISOR' },
        orderBy: { createdAt: 'desc' },
        include: { block: { select: { name: true } } },
      });

      return {
        items: supervisors.map((u) => ({
          id: u.id,
          username: u.username,
          name: u.name,
          blockId: u.blockId,
          blockName: u.block?.name ?? null,
          isActive: u.isActive,
          mustChangePassword: u.mustChangePassword,
          createdAt: u.createdAt,
        })),
      };
    },
  );

  typedApp.post(
    '/admin/supervisors/:id/reset-password',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Reset a supervisor password and revoke all sessions',
        params: z.object({ id: z.string().uuid() }),
        response: {
          200: z.object({
            temporaryPassword: z.string(),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const user = await prisma.user.findFirst({
        where: { id: request.params.id, role: 'SUPERVISOR' },
        select: { id: true },
      });
      if (!user) {
        throw Errors.notFound('Supervisor not found');
      }

      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);

      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash,
          mustChangePassword: true,
          failedLogins: 0,
          lockedUntil: null,
        },
      });
      await revokeAllUserSessions(prisma, user.id);

      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: 'SUPERVISOR_PASSWORD_RESET',
          target: user.id,
        },
      });

      return { temporaryPassword };
    },
  );

  typedApp.patch(
    '/admin/users/:id/active',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Activate or deactivate a user account',
        params: z.object({ id: z.string().uuid() }),
        body: z.object({ isActive: z.boolean() }),
        response: {
          200: z.object({
            id: z.string().uuid(),
            isActive: z.boolean(),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const user = await prisma.user.findUnique({
        where: { id: request.params.id },
        select: { id: true, role: true },
      });
      if (!user) {
        throw Errors.notFound('User not found');
      }
      if (user.id === session.userId) {
        throw Errors.badRequest('CANNOT_CHANGE_SELF', 'You cannot switch off your own account');
      }
      if (user.role === 'SUPERADMIN' && session.user.role !== 'SUPERADMIN') {
        throw Errors.forbidden('FORBIDDEN', 'Only the MH Director can change this account');
      }

      const updated = await prisma.user.update({
        where: { id: user.id },
        data: { isActive: request.body.isActive },
        select: { id: true, isActive: true },
      });

      if (!request.body.isActive) {
        await revokeAllUserSessions(prisma, user.id);
      }

      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: request.body.isActive ? 'USER_ACTIVATE' : 'USER_DEACTIVATE',
          target: user.id,
        },
      });

      return updated;
    },
  );

  typedApp.get(
    '/admin/profiles',
    {
      schema: {
        tags: ['Admin'],
        summary: 'List student profiles filtered by status',
        querystring: paginationQuerySchema.extend({
          status: z
            .enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED'])
            .default('PENDING_APPROVAL'),
        }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                userId: z.string().uuid(),
                studentName: z.string(),
                roomId: z.string().uuid(),
                blockName: z.string(),
                roomNumber: z.string(),
                status: z.enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
                source: z.enum(['MANUAL', 'CSV', 'VTOP']),
                updatedAt: z.date(),
              }),
            ),
            page: z.number().int(),
            pageSize: z.number().int(),
            total: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      // Warden controls: supervisors see their own block's students; the Director sees all.
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const { status, page, pageSize } = request.query;
      const where = { status, ...(isDirector(session) ? {} : { room: { blockId: session.user.blockId ?? '' } }) };

      const [rows, total] = await Promise.all([
        prisma.studentProfile.findMany({
          where,
          orderBy: { updatedAt: 'asc' },
          ...toSkipTake({ page, pageSize }),
          include: {
            user: { select: { name: true } },
            room: { include: { block: { select: { name: true } } } },
          },
        }),
        prisma.studentProfile.count({ where }),
      ]);

      return {
        items: rows.map((p) => ({
          userId: p.userId,
          studentName: p.user.name,
          roomId: p.roomId,
          blockName: p.room.block.name,
          roomNumber: p.room.number,
          status: p.status,
          source: p.source,
          updatedAt: p.updatedAt,
        })),
        page,
        pageSize,
        total,
      };
    },
  );

  typedApp.post(
    '/admin/profiles/:userId/approve',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Approve a student profile',
        params: z.object({ userId: z.string().uuid() }),
        response: {
          200: z.object({ userId: z.string().uuid(), status: z.literal('VERIFIED') }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const profile = await prisma.studentProfile.findUnique({
        where: { userId: request.params.userId },
        include: { room: { select: { blockId: true } } },
      });
      if (!profile || (!isDirector(session) && profile.room.blockId !== session.user.blockId)) {
        throw Errors.notFound('Profile not found');
      }

      await prisma.studentProfile.update({
        where: { userId: profile.userId },
        data: { status: 'VERIFIED', decidedBy: session.userId },
      });

      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: 'PROFILE_APPROVE',
          target: profile.userId,
        },
      });

      return { userId: profile.userId, status: 'VERIFIED' as const };
    },
  );

  typedApp.post(
    '/admin/profiles/:userId/reject',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Reject a student profile',
        params: z.object({ userId: z.string().uuid() }),
        response: {
          200: z.object({ userId: z.string().uuid(), status: z.literal('REJECTED') }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const profile = await prisma.studentProfile.findUnique({
        where: { userId: request.params.userId },
        include: { room: { select: { blockId: true } } },
      });
      if (!profile || (!isDirector(session) && profile.room.blockId !== session.user.blockId)) {
        throw Errors.notFound('Profile not found');
      }

      await prisma.studentProfile.update({
        where: { userId: profile.userId },
        data: { status: 'REJECTED', decidedBy: session.userId },
      });

      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: 'PROFILE_REJECT',
          target: profile.userId,
        },
      });

      return { userId: profile.userId, status: 'REJECTED' as const };
    },
  );

  typedApp.get(
    '/admin/room-changes',
    {
      schema: {
        tags: ['Admin'],
        summary: 'List pending room change requests',
        querystring: paginationQuerySchema,
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string().uuid(),
                userId: z.string().uuid(),
                studentName: z.string(),
                requestedRoomId: z.string().uuid(),
                requestedBlockName: z.string(),
                requestedRoomNumber: z.string(),
                status: z.enum(['PENDING_APPROVAL', 'VERIFIED', 'REJECTED']),
                createdAt: z.date(),
              }),
            ),
            page: z.number().int(),
            pageSize: z.number().int(),
            total: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      // Supervisors see moves into or out of their own block; the Director sees all.
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const { page, pageSize } = request.query;
      const blockId = session.user.blockId ?? '';
      const where = {
        status: 'PENDING_APPROVAL' as const,
        ...(isDirector(session)
          ? {}
          : { OR: [{ requestedRoom: { blockId } }, { user: { profile: { room: { blockId } } } }] }),
      };

      const [rows, total] = await Promise.all([
        prisma.roomChangeRequest.findMany({
          where,
          orderBy: { createdAt: 'asc' },
          ...toSkipTake({ page, pageSize }),
          include: {
            user: { select: { name: true } },
            requestedRoom: { include: { block: { select: { name: true } } } },
          },
        }),
        prisma.roomChangeRequest.count({ where }),
      ]);

      return {
        items: rows.map((r) => ({
          id: r.id,
          userId: r.userId,
          studentName: r.user.name,
          requestedRoomId: r.requestedRoomId,
          requestedBlockName: r.requestedRoom.block.name,
          requestedRoomNumber: r.requestedRoom.number,
          status: r.status,
          createdAt: r.createdAt,
        })),
        page,
        pageSize,
        total,
      };
    },
  );

  typedApp.post(
    '/admin/room-changes/:id/approve',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Approve a room change request and update student room',
        params: z.object({ id: z.string().uuid() }),
        response: {
          200: z.object({ id: z.string().uuid(), status: z.literal('VERIFIED') }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const changeReq = await prisma.roomChangeRequest.findUnique({
        where: { id: request.params.id },
        include: {
          requestedRoom: { select: { blockId: true } },
          user: { select: { profile: { select: { room: { select: { blockId: true } } } } } },
        },
      });
      const ownBlock = session.user.blockId;
      const inBlock =
        isDirector(session) ||
        changeReq?.requestedRoom.blockId === ownBlock ||
        changeReq?.user.profile?.room.blockId === ownBlock;
      if (!changeReq || !inBlock) {
        throw Errors.notFound('Room change request not found');
      }
      if (changeReq.status !== 'PENDING_APPROVAL') {
        throw Errors.conflict('ALREADY_DECIDED', 'Room change request already decided');
      }
      // Moving someone INTO another hostel is that hostel's (or the Director's) call.
      if (!isDirector(session) && changeReq.requestedRoom.blockId !== ownBlock) {
        throw Errors.forbidden('OTHER_HOSTEL', 'The new room is in another hostel: its supervisor or the MH Director must approve this move');
      }

      await prisma.$transaction(async (tx) => {
        await tx.roomChangeRequest.update({
          where: { id: changeReq.id },
          data: { status: 'VERIFIED', decidedBy: session.userId },
        });
        await tx.studentProfile.upsert({
          where: { userId: changeReq.userId },
          create: {
            userId: changeReq.userId,
            roomId: changeReq.requestedRoomId,
            status: 'VERIFIED',
            source: 'MANUAL',
            decidedBy: session.userId,
          },
          update: {
            roomId: changeReq.requestedRoomId,
            status: 'VERIFIED',
            decidedBy: session.userId,
          },
        });
        await tx.auditLog.create({
          data: {
            actorId: session.userId,
            action: 'ROOM_CHANGE_APPROVE',
            target: changeReq.id,
            meta: {
              userId: changeReq.userId,
              requestedRoomId: changeReq.requestedRoomId,
            },
          },
        });
      });

      return { id: changeReq.id, status: 'VERIFIED' as const };
    },
  );

  typedApp.post(
    '/admin/room-changes/:id/reject',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Reject a room change request',
        params: z.object({ id: z.string().uuid() }),
        response: {
          200: z.object({ id: z.string().uuid(), status: z.literal('REJECTED') }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const changeReq = await prisma.roomChangeRequest.findUnique({
        where: { id: request.params.id },
        include: {
          requestedRoom: { select: { blockId: true } },
          user: { select: { profile: { select: { room: { select: { blockId: true } } } } } },
        },
      });
      const ownBlock = session.user.blockId;
      const inBlock =
        isDirector(session) ||
        changeReq?.requestedRoom.blockId === ownBlock ||
        changeReq?.user.profile?.room.blockId === ownBlock;
      if (!changeReq || !inBlock) {
        throw Errors.notFound('Room change request not found');
      }
      if (changeReq.status !== 'PENDING_APPROVAL') {
        throw Errors.conflict('ALREADY_DECIDED', 'Room change request already decided');
      }

      await prisma.$transaction(async (tx) => {
        await tx.roomChangeRequest.update({
          where: { id: changeReq.id },
          data: { status: 'REJECTED', decidedBy: session.userId },
        });
        await tx.auditLog.create({
          data: {
            actorId: session.userId,
            action: 'ROOM_CHANGE_REJECT',
            target: changeReq.id,
            meta: { userId: changeReq.userId },
          },
        });
      });

      return { id: changeReq.id, status: 'REJECTED' as const };
    },
  );

  typedApp.get(
    '/admin/audit',
    {
      schema: {
        tags: ['Admin'],
        summary: 'Get paginated audit log',
        querystring: paginationQuerySchema,
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string().uuid(),
                actorId: z.string().uuid().nullable(),
                action: z.string(),
                target: z.string().nullable(),
                meta: z.unknown().nullable(),
                at: z.date(),
              }),
            ),
            page: z.number().int(),
            pageSize: z.number().int(),
            total: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const { page, pageSize } = request.query;

      const [items, total] = await Promise.all([
        prisma.auditLog.findMany({
          orderBy: { at: 'desc' },
          ...toSkipTake({ page, pageSize }),
        }),
        prisma.auditLog.count(),
      ]);

      return { items, page, pageSize, total };
    },
  );
}
