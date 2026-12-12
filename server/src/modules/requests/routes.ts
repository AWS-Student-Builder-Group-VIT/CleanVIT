import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireVerifiedStudent } from '../../guards/requireRole.js';
import { Errors } from '../../lib/errors.js';
import { toSkipTake } from '../../lib/pagination.js';
import { createRequest, transition } from './stateMachine.js';
import type { Notifier } from '../notifications/notifier.js';
import {
  createRequestBodySchema,
  listRequestsQuerySchema,
  requestDetailDtoSchema,
  requestDtoSchema,
  requestIdParamSchema,
} from './schemas.js';

export function registerRequestRoutes(app: FastifyInstance, prisma: PrismaClient, notifier: Notifier): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.post(
    '/requests',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Create a cleaning request for the student room',
        body: createRequestBodySchema,
        response: { 201: requestDtoSchema },
      },
    },
    async (request, reply) => {
      const { session, roomId } = requireVerifiedStudent(request);
      const created = await createRequest(
        prisma,
        { userId: session.userId, roomId },
        request.body,
      );
      await notifier.notify('new-request', { requestId: created.id, roomId });
      return reply.status(201).send(created);
    },
  );

  typedApp.get(
    '/requests',
    {
      schema: {
        tags: ['Requests'],
        summary: 'List cleaning requests for the student room',
        querystring: listRequestsQuerySchema,
        response: {
          200: z.object({
            items: z.array(requestDtoSchema),
            page: z.number().int(),
            pageSize: z.number().int(),
            total: z.number().int(),
          }),
        },
      },
    },
    async (request) => {
      const { roomId } = requireVerifiedStudent(request);
      const { status, page, pageSize } = request.query;
      const where = {
        roomId,
        ...(status ? { status } : {}),
      };

      const [items, total] = await Promise.all([
        prisma.request.findMany({
          where,
          orderBy: { createdAt: 'desc' },
          ...toSkipTake({ page, pageSize }),
        }),
        prisma.request.count({ where }),
      ]);

      return { items, page, pageSize, total };
    },
  );

  typedApp.get(
    '/requests/:id',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Get request details and status timeline',
        params: requestIdParamSchema,
        response: { 200: requestDetailDtoSchema },
      },
    },
    async (request) => {
      const { roomId } = requireVerifiedStudent(request);
      const found = await prisma.request.findFirst({
        where: { id: request.params.id, roomId },
        include: {
          events: {
            orderBy: { at: 'asc' },
          },
        },
      });
      if (!found) {
        throw Errors.notFound('Request not found');
      }
      return found;
    },
  );

  typedApp.post(
    '/requests/:id/confirm',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Confirm room cleaning is done',
        params: requestIdParamSchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const { session, roomId } = requireVerifiedStudent(request);
      return transition(prisma, request.params.id, 'confirm', {
        type: 'STUDENT',
        userId: session.userId,
        roomId,
      });
    },
  );

  typedApp.post(
    '/requests/:id/cancel',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Cancel a pending cleaning request',
        params: requestIdParamSchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const { session, roomId } = requireVerifiedStudent(request);
      return transition(prisma, request.params.id, 'cancel', {
        type: 'STUDENT',
        userId: session.userId,
        roomId,
      });
    },
  );

  typedApp.post(
    '/requests/:id/reopen',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Reopen a recently completed cleaning request',
        params: requestIdParamSchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const { session, roomId } = requireVerifiedStudent(request);
      const reopened = await transition(prisma, request.params.id, 'reopen', {
        type: 'STUDENT',
        userId: session.userId,
        roomId,
      });
      await notifier.notify('new-request', { requestId: reopened.id, roomId });
      return reopened;
    },
  );
}
