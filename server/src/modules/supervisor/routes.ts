import type { FastifyInstance } from 'fastify';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireRole } from '../../guards/requireRole.js';
import { getSupervisorBlockId, supervisorBlockWhere } from '../../guards/blockScope.js';
import { Errors } from '../../lib/errors.js';
import { toSkipTake } from '../../lib/pagination.js';
import type { Notifier } from '../notifications/notifier.js';
import { transition } from '../requests/stateMachine.js';
import {
  requestDetailDtoSchema,
  requestDtoSchema,
  requestIdParamSchema,
  requestStatusEnum,
} from '../requests/schemas.js';

const supervisorListQuerySchema = z.object({
  status: requestStatusEnum.optional(),
  q: z.string().trim().max(50).optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const assignBodySchema = z.object({
  note: z.string().trim().max(300).optional(),
});

const couldNotCompleteBodySchema = z.object({
  reason: z.string().trim().min(1).max(300),
});

const supervisorRequestItemSchema = requestDtoSchema.extend({
  roomNumber: z.string(),
});

const supervisorRequestDetailSchema = requestDetailDtoSchema.extend({
  roomNumber: z.string(),
  feedbackCount: z.number().int(),
});

const supervisorStatsSchema = z.object({
  pendingCount: z.number().int(),
  assignedCount: z.number().int(),
  doneToday: z.number().int(),
  avgMinutesToAssign: z.number().nullable(),
});

export function registerSupervisorRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  notifier: Notifier,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/supervisor/requests',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'List block-scoped cleaning requests',
        querystring: supervisorListQuerySchema,
        response: {
          200: z.object({
            items: z.array(supervisorRequestItemSchema),
            page: z.number().int(),
            pageSize: z.number().int(),
            total: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR');
      const blockScope = supervisorBlockWhere(session);
      const { status, q, from, to, page, pageSize } = request.query;

      const where: Prisma.RequestWhereInput = {
        room: {
          ...blockScope.room,
          ...(q ? { number: { contains: q, mode: 'insensitive' } } : {}),
        },
        ...(status ? { status } : {}),
        ...(from || to
          ? {
              createdAt: {
                ...(from ? { gte: from } : {}),
                ...(to ? { lte: to } : {}),
              },
            }
          : {}),
      };

      const { skip, take } = toSkipTake({ page, pageSize });

      const [allMatching, total] = await Promise.all([
        prisma.request.findMany({
          where,
          include: { room: { select: { number: true } } },
        }),
        prisma.request.count({ where }),
      ]);

      allMatching.sort((a, b) => {
        const aPending = a.status === 'PENDING' ? 0 : 1;
        const bPending = b.status === 'PENDING' ? 0 : 1;
        if (aPending !== bPending) return aPending - bPending;
        if (aPending === 0) {
          return a.createdAt.getTime() - b.createdAt.getTime();
        }
        return b.createdAt.getTime() - a.createdAt.getTime();
      });

      const paged = allMatching.slice(skip, skip + take).map(({ room, ...rest }) => ({
        ...rest,
        roomNumber: room.number,
      }));

      return { items: paged, page, pageSize, total };
    },
  );

  typedApp.get(
    '/supervisor/requests/:id',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'Get block-scoped request details, timeline, and feedback count',
        params: requestIdParamSchema,
        response: { 200: supervisorRequestDetailSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR');
      const blockScope = supervisorBlockWhere(session);

      const found = await prisma.request.findFirst({
        where: {
          id: request.params.id,
          ...blockScope,
        },
        include: {
          room: { select: { number: true } },
          events: { orderBy: { at: 'asc' } },
          _count: { select: { feedback: true } },
        },
      });
      if (!found) {
        throw Errors.notFound('Request not found');
      }

      const { room, _count, ...rest } = found;
      return {
        ...rest,
        roomNumber: room.number,
        feedbackCount: _count.feedback,
      };
    },
  );

  typedApp.post(
    '/supervisor/requests/:id/assign',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'Assign a pending request in the supervisor block',
        params: requestIdParamSchema,
        body: assignBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR');
      const blockId = getSupervisorBlockId(session);
      const updated = await transition(
        prisma,
        request.params.id,
        'assign',
        { type: 'SUPERVISOR', userId: session.userId, blockId },
        { note: request.body.note },
      );

      await notifier.notify('assign', {
        requestId: updated.id,
        roomId: updated.roomId,
        blockId,
      });

      return updated;
    },
  );

  typedApp.post(
    '/supervisor/requests/:id/could-not-complete',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'Mark an assigned request as could-not-complete with reason',
        params: requestIdParamSchema,
        body: couldNotCompleteBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR');
      const blockId = getSupervisorBlockId(session);
      const updated = await transition(
        prisma,
        request.params.id,
        'could-not-complete',
        { type: 'SUPERVISOR', userId: session.userId, blockId },
        { reason: request.body.reason },
      );

      await notifier.notify('could-not-complete', {
        requestId: updated.id,
        roomId: updated.roomId,
        blockId,
      });

      return updated;
    },
  );

  typedApp.get(
    '/supervisor/stats',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'Get cleaning statistics for the supervisor block',
        response: { 200: supervisorStatsSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR');
      const blockScope = supervisorBlockWhere(session);

      const now = new Date();
      const startOfToday = new Date(
        Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()),
      );
      const thirtyDaysAgo = new Date(now.getTime() - 30 * 24 * 60 * 60 * 1000);

      const [pendingCount, assignedCount, doneToday, assignedLast30] = await Promise.all([
        prisma.request.count({ where: { ...blockScope, status: 'PENDING' } }),
        prisma.request.count({ where: { ...blockScope, status: 'ASSIGNED' } }),
        prisma.request.count({
          where: {
            ...blockScope,
            status: 'CLEANING_DONE',
            closedAt: { gte: startOfToday },
          },
        }),
        prisma.request.findMany({
          where: {
            ...blockScope,
            assignedAt: { gte: thirtyDaysAgo },
          },
          select: { createdAt: true, assignedAt: true },
        }),
      ]);

      let avgMinutesToAssign: number | null = null;
      if (assignedLast30.length > 0) {
        const totalMs = assignedLast30.reduce((sum, r) => {
          return sum + ((r.assignedAt?.getTime() ?? r.createdAt.getTime()) - r.createdAt.getTime());
        }, 0);
        avgMinutesToAssign = Math.round((totalMs / assignedLast30.length / 60000) * 100) / 100;
      }

      return {
        pendingCount,
        assignedCount,
        doneToday,
        avgMinutesToAssign,
      };
    },
  );
}
