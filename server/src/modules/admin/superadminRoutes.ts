import type { FastifyInstance } from 'fastify';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { requireRole } from '../../guards/requireRole.js';
import { requireBedToTurnOn } from '../blocks/campus.js';
import { Errors } from '../../lib/errors.js';
import { generateTemporaryPassword, hashPassword } from '../../lib/password.js';
import { revokeAllUserSessions } from '../../lib/session.js';
import { DEFAULT_TIME_SLOTS } from '../requests/allocation.js';
import { roleEnum } from '../requests/schemas.js';
import { registerCampusRoutes } from './campusRoutes.js';
import { registerSuperadminDirectoryRoutes } from './studentRoutes.js';

/** Creates the first Superadmin (SUPERADMIN) from env, if none exists. Returns true when it made one. */
export async function bootstrapSuperadmin(prisma: PrismaClient): Promise<boolean> {
  const env = getEnv();
  if (!env.SUPERADMIN_USERNAME || !env.SUPERADMIN_INITIAL_PASSWORD) return false;

  const existing = await prisma.user.findFirst({
    where: { role: 'SUPERADMIN' },
    select: { id: true },
  });
  if (existing) return false;

  const passwordHash = await hashPassword(env.SUPERADMIN_INITIAL_PASSWORD);
  await prisma.user.create({
    data: {
      role: 'SUPERADMIN',
      name: 'Superadmin',
      username: env.SUPERADMIN_USERNAME,
      passwordHash,
      mustChangePassword: true,
      isActive: true,
    },
  });
  return true;
}

export function registerSuperadminRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();
  registerSuperadminDirectoryRoutes(app, prisma);
  registerCampusRoutes(app, prisma);

  typedApp.get(
    '/superadmin/users',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'List users by role',
        querystring: z.object({
          role: roleEnum.optional(),
        }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string().uuid(),
                role: roleEnum,
                name: z.string(),
                username: z.string().nullable(),
                blockId: z.string().uuid().nullable(),
                blockName: z.string().nullable(),
                isActive: z.boolean(),
                mustChangePassword: z.boolean(),
                createdAt: z.date(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, 'SUPERADMIN', 'ADMIN');
      const users = await prisma.user.findMany({
        where: request.query.role ? { role: request.query.role } : { role: { not: 'STUDENT' } },
        include: { block: { select: { name: true } } },
        orderBy: [{ role: 'asc' }, { createdAt: 'desc' }],
        take: 200,
      });
      return {
        items: users.map(({ block, ...u }) => ({
          id: u.id,
          role: u.role,
          name: u.name,
          username: u.username,
          blockId: u.blockId,
          blockName: block?.name ?? null,
          isActive: u.isActive,
          mustChangePassword: u.mustChangePassword,
          createdAt: u.createdAt,
        })),
      };
    },
  );

  typedApp.post(
    '/superadmin/cleaners',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Provision a new cleaner account',
        body: z.object({
          name: z.string().trim().min(1).max(100),
          username: z.string().trim().min(3).max(50),
          blockId: z.string().uuid().nullable().optional(),
        }),
        response: {
          201: z.object({
            id: z.string().uuid(),
            name: z.string(),
            username: z.string().nullable(),
            temporaryPassword: z.string(),
          }),
        },
      },
    },
    async (request, reply) => {
      const session = requireRole(request, 'SUPERADMIN', 'ADMIN');
      const temporaryPassword = generateTemporaryPassword();
      const passwordHash = await hashPassword(temporaryPassword);

      try {
        const created = await prisma.user.create({
          data: {
            role: 'CLEANER',
            name: request.body.name,
            username: request.body.username,
            blockId: request.body.blockId ?? null,
            passwordHash,
            mustChangePassword: true,
            isActive: true,
          },
        });

        await prisma.auditLog.create({
          data: {
            actorId: session.userId,
            action: 'CREATE_CLEANER',
            target: created.id,
            meta: { username: created.username, blockId: created.blockId },
          },
        });

        return reply.status(201).send({
          id: created.id,
          name: created.name,
          username: created.username,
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

  typedApp.patch(
    '/superadmin/users/:id/status',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Activate or deactivate a user account',
        params: z.object({ id: z.string().uuid() }),
        body: z.object({ isActive: z.boolean() }),
        response: { 200: z.object({ id: z.string().uuid(), isActive: z.boolean() }) },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERADMIN', 'ADMIN');
      if (request.params.id === session.userId && !request.body.isActive) {
        throw Errors.badRequest('CANNOT_DEACTIVATE_SELF', 'Cannot deactivate your own account');
      }

      const updated = await prisma.$transaction(async (tx) => {
        if (request.body.isActive) await requireBedToTurnOn(tx, request.params.id);
        return tx.user.update({
          where: { id: request.params.id },
          data: { isActive: request.body.isActive },
          select: { id: true, isActive: true },
        });
      });

      if (!updated.isActive) {
        await revokeAllUserSessions(prisma, updated.id);
      }

      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: updated.isActive ? 'ACTIVATE_USER' : 'DEACTIVATE_USER',
          target: updated.id,
        },
      });

      return updated;
    },
  );

  typedApp.get(
    '/superadmin/floor-groups',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'List configured floor groups',
        querystring: z.object({ blockId: z.string().uuid().optional() }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string().uuid(),
                blockId: z.string().uuid(),
                name: z.string(),
                minFloor: z.number().int(),
                maxFloor: z.number().int(),
                maxCapacity: z.number().int(),
                isActive: z.boolean(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, 'SUPERADMIN', 'ADMIN');
      const items = await prisma.floorGroup.findMany({
        where: request.query.blockId ? { blockId: request.query.blockId } : undefined,
        orderBy: [{ blockId: 'asc' }, { minFloor: 'asc' }],
      });
      return { items };
    },
  );

  typedApp.put(
    '/superadmin/floor-groups',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Create or update a floor group capacity rule',
        body: z.object({
          blockId: z.string().uuid(),
          name: z.string().trim().min(1).max(60),
          minFloor: z.number().int().min(0).max(30),
          maxFloor: z.number().int().min(0).max(30),
          maxCapacity: z.number().int().min(1).max(20).default(5),
          isActive: z.boolean().default(true),
        }),
        response: {
          200: z.object({
            id: z.string().uuid(),
            blockId: z.string().uuid(),
            name: z.string(),
            minFloor: z.number().int(),
            maxFloor: z.number().int(),
            maxCapacity: z.number().int(),
            isActive: z.boolean(),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERADMIN', 'ADMIN');
      const { blockId, name, minFloor, maxFloor, maxCapacity, isActive } = request.body;
      if (minFloor > maxFloor) {
        throw Errors.badRequest('INVALID_FLOOR_RANGE', 'minFloor cannot exceed maxFloor');
      }

      const group = await prisma.floorGroup.upsert({
        where: { blockId_minFloor_maxFloor: { blockId, minFloor, maxFloor } },
        update: { name, maxCapacity, isActive },
        create: { blockId, name, minFloor, maxFloor, maxCapacity, isActive },
      });

      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: 'UPSERT_FLOOR_GROUP',
          target: group.id,
          meta: { blockId, name, minFloor, maxFloor, maxCapacity },
        },
      });

      return group;
    },
  );

  typedApp.get(
    '/superadmin/time-slots',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'List configurable booking time slots',
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string(),
                label: z.string(),
                startTime: z.string(),
                endTime: z.string(),
                durationMinutes: z.number().int(),
                isActive: z.boolean(),
                sortOrder: z.number().int(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, 'SUPERADMIN', 'ADMIN');
      const items = await prisma.timeSlotConfig.findMany({ orderBy: { sortOrder: 'asc' } });
      if (items.length === 0) {
        return {
          items: DEFAULT_TIME_SLOTS.map((s, idx) => ({
            id: `default-${idx}`,
            ...s,
            isActive: true,
          })),
        };
      }
      return { items };
    },
  );

  typedApp.put(
    '/superadmin/time-slots',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Create or update a time slot configuration',
        body: z.object({
          label: z.string().trim().min(1).max(50),
          startTime: z.string().regex(/^\d{2}:\d{2}$/),
          endTime: z.string().regex(/^\d{2}:\d{2}$/),
          durationMinutes: z.number().int().min(10).max(180).default(15),
          isActive: z.boolean().default(true),
          sortOrder: z.number().int().default(0),
        }),
        response: {
          200: z.object({
            id: z.string().uuid(),
            label: z.string(),
            startTime: z.string(),
            endTime: z.string(),
            durationMinutes: z.number().int(),
            isActive: z.boolean(),
            sortOrder: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERADMIN', 'ADMIN');
      const { label, startTime, endTime, durationMinutes, isActive, sortOrder } = request.body;
      const slot = await prisma.timeSlotConfig.upsert({
        where: { startTime_endTime: { startTime, endTime } },
        update: { label, durationMinutes, isActive, sortOrder },
        create: { label, startTime, endTime, durationMinutes, isActive, sortOrder },
      });

      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: 'UPSERT_TIME_SLOT',
          target: slot.id,
          meta: { startTime, endTime, durationMinutes, isActive },
        },
      });

      return slot;
    },
  );

  typedApp.get(
    '/superadmin/analytics',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'System-wide CleanVIT 2.0 analytics',
        response: {
          200: z.object({
            totalRequests: z.number().int(),
            pendingRequests: z.number().int(),
            completedRequests: z.number().int(),
            reportedUncleaned: z.number().int(),
            activeCleaners: z.number().int(),
            activeSupervisors: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, 'SUPERADMIN', 'ADMIN');
      const [
        totalRequests,
        pendingRequests,
        completedRequests,
        reportedUncleaned,
        activeCleaners,
        activeSupervisors,
      ] = await Promise.all([
        prisma.request.count(),
        prisma.request.count({ where: { status: { in: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'] } } }),
        prisma.request.count({ where: { status: 'CLEANING_DONE' } }),
        prisma.request.count({ where: { status: 'REPORTED_UNCLEANED' } }),
        prisma.user.count({ where: { role: 'CLEANER', isActive: true } }),
        prisma.user.count({ where: { role: 'SUPERVISOR', isActive: true } }),
      ]);

      return {
        totalRequests,
        pendingRequests,
        completedRequests,
        reportedUncleaned,
        activeCleaners,
        activeSupervisors,
      };
    },
  );

  typedApp.get(
    '/superadmin/audit-logs',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'List recent administrative audit logs',
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string().uuid(),
                actorId: z.string().uuid().nullable(),
                actorName: z.string().nullable(),
                action: z.string(),
                target: z.string().nullable(),
                /** Name of the person or block it was done to, if known. */
                targetName: z.string().nullable(),
                /** How many rows or rooms it covered, for imports and new rooms. */
                count: z.number().nullable(),
                at: z.date(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, 'SUPERADMIN', 'ADMIN');
      const items = await prisma.auditLog.findMany({
        orderBy: { at: 'desc' },
        take: 100,
        select: { id: true, actorId: true, action: true, target: true, meta: true, at: true },
      });
      const ids = [...new Set(items.flatMap((i) => [i.actorId, i.target]).filter((v): v is string => !!v))];
      const [users, blocks] = await Promise.all([
        prisma.user.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
        prisma.block.findMany({ where: { id: { in: ids } }, select: { id: true, name: true } }),
      ]);
      const names = new Map([...users, ...blocks].map((x) => [x.id, x.name]));
      return {
        items: items.map(({ meta, ...i }) => {
          const m = (meta ?? {}) as Record<string, unknown>;
          const count = m.created ?? m.succeeded ?? m.count ?? m.rooms;
          return {
            ...i,
            actorName: (i.actorId && names.get(i.actorId)) || null,
            targetName: (typeof m.name === 'string' ? m.name : i.target && names.get(i.target)) || null,
            count: typeof count === 'number' ? count : null,
          };
        }),
      };
    },
  );
}
