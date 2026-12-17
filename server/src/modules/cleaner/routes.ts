import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireRole } from '../../guards/requireRole.js';
import type { Notifier } from '../notifications/notifier.js';
import { requestDtoSchema, requestIdParamSchema, requestStatusEnum } from '../requests/schemas.js';
import { transition } from '../requests/stateMachine.js';

export function registerCleanerRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  notifier: Notifier,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/cleaner/requests',
    {
      schema: {
        tags: ['Cleaner'],
        summary: 'List cleaning requests assigned to the authenticated cleaner',
        querystring: z.object({
          status: requestStatusEnum.optional(),
        }),
        response: {
          200: z.object({
            items: z.array(
              requestDtoSchema.extend({
                roomNumber: z.string().nullable(),
                blockName: z.string().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'CLEANER');
      const items = await prisma.request.findMany({
        where: {
          assignedCleanerId: session.userId,
          ...(request.query.status ? { status: request.query.status } : {}),
        },
        include: {
          room: { select: { number: true, block: { select: { name: true } } } },
          block: { select: { name: true } },
          assignedCleaner: { select: { name: true } },
        },
        orderBy: [{ slotDate: 'asc' }, { slotStart: 'asc' }, { createdAt: 'asc' }],
      });

      return {
        items: items.map(({ room, block, assignedCleaner, ...rest }) => ({
          ...rest,
          assignedCleanerName: assignedCleaner?.name ?? null,
          roomNumber: room?.number ?? null,
          blockName: block?.name ?? room?.block.name ?? null,
        })),
      };
    },
  );

  typedApp.post(
    '/cleaner/requests/:id/start',
    {
      schema: {
        tags: ['Cleaner'],
        summary: 'Mark an assigned cleaning request as in progress (CLEANING_PENDING)',
        params: requestIdParamSchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'CLEANER');
      return transition(prisma, request.params.id, 'start-cleaning', {
        type: 'CLEANER',
        userId: session.userId,
      });
    },
  );

  typedApp.post(
    '/cleaner/requests/:id/complete',
    {
      schema: {
        tags: ['Cleaner'],
        summary: 'Mark an assigned cleaning request as completed by the cleaner',
        params: requestIdParamSchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'CLEANER');
      const completed = await transition(prisma, request.params.id, 'cleaner-complete', {
        type: 'CLEANER',
        userId: session.userId,
      });
      await notifier.notify('completed', {
        requestId: completed.id,
        roomId: completed.roomId,
        blockId: completed.blockId ?? undefined,
        fromRole: 'CLEANER',
      });
      return completed;
    },
  );
}
