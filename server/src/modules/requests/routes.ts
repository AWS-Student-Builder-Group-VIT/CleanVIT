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
  confirmBodySchema,
  RATING_WINDOW_DAYS,
  ratingBodySchema,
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
        summary: 'Confirm room cleaning is done (optionally with a 1-5 star rating)',
        params: requestIdParamSchema,
        body: confirmBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const { session, roomId } = requireVerifiedStudent(request);
      const confirmed = await transition(prisma, request.params.id, 'confirm', {
        type: 'STUDENT',
        userId: session.userId,
        roomId,
      });
      const { rating, issues } = request.body ?? {};
      if (!rating) return confirmed;
      return saveRating(confirmed.id, roomId, rating, issues ?? []);
    },
  );

  async function saveRating(id: string, roomId: string, rating: number, issues: string[]) {
    const rated = await prisma.request.update({
      where: { id },
      data: { rating, ratingIssues: [...new Set(issues)], ratedAt: new Date() },
    });
    // A bad rating is worth the supervisor's attention right away.
    if (rating <= 2) await notifier.notify('low-rating', { requestId: id, roomId });
    return rated;
  }

  typedApp.put(
    '/requests/:id/rating',
    {
      schema: {
        tags: ['Requests'],
        summary: `Rate a confirmed cleaning (1-5 stars), up to ${RATING_WINDOW_DAYS} days after confirming`,
        params: requestIdParamSchema,
        body: ratingBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const { roomId } = requireVerifiedStudent(request);
      const existing = await prisma.request.findFirst({ where: { id: request.params.id, roomId } });
      if (!existing) throw Errors.notFound('Request not found');
      if (existing.status !== 'CLEANING_DONE' || !existing.closedAt) {
        throw Errors.conflict('NOT_RATEABLE', 'Only a cleaning you confirmed can be rated');
      }
      if (Date.now() - existing.closedAt.getTime() > RATING_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
        throw Errors.conflict('RATING_WINDOW_EXPIRED', 'This cleaning is too old to rate');
      }
      return saveRating(existing.id, roomId, request.body.rating, request.body.issues);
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
