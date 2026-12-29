import { asSystem } from '../../lib/rls.js';
import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireVerifiedStudent } from '../../guards/requireRole.js';
import { requireAuth } from '../../guards/requireAuth.js';
import { Errors } from '../../lib/errors.js';
import { toSkipTake } from '../../lib/pagination.js';
import { getSlotAvailability } from './allocation.js';
import { MAX_FLOOR } from '../blocks/campus.js';
import { createRequest, moveToBackup, ofStudent, releaseBackup, transition } from './stateMachine.js';
import { roomCleaningsThisYear } from './roomQuota.js';
import type { Notifier } from '../notifications/notifier.js';
import {
  cancelBodySchema,
  confirmBodySchema,
  dayCheckBodySchema,
  reasonBodySchema,
  createRequestBodySchema,
  listRequestsQuerySchema,
  RATING_WINDOW_DAYS,
  ratingBodySchema,
  requestDetailDtoSchema,
  requestDtoSchema,
  requestIdParamSchema,
} from './schemas.js';

function formatRequestDto<T extends Record<string, unknown>>(
  req: T & { assignedCleaner?: { name: string } | null },
) {
  const { assignedCleaner, ...rest } = req;
  return {
    ...rest,
    assignedCleanerName: assignedCleaner?.name ?? null,
  } as Omit<T, 'assignedCleaner'> & { assignedCleanerName: string | null };
}

export function registerRequestRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  notifier: Notifier,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/slots/availability',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Get booking group slot capacity for a block, floor, and date',
        querystring: z.object({
          blockId: z.string().uuid(),
          floor: z.coerce.number().int().min(0).max(MAX_FLOOR),
          date: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
        }),
        response: {
          200: z.object({
            floor: z.number().int(),
            floorGroupName: z.string(),
            maxCapacity: z.number().int(),
            slots: z.array(
              z.object({
                id: z.string(),
                label: z.string(),
                startTime: z.string(),
                endTime: z.string(),
                occupied: z.number().int(),
                maxCapacity: z.number().int(),
                available: z.number().int(),
                isFull: z.boolean(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      requireAuth(request);
      // How full a slot is counts other rooms' bookings; only numbers go out.
      return asSystem(() =>
        getSlotAvailability(prisma, {
          blockId: request.query.blockId,
          floor: request.query.floor,
          dateStr: request.query.date,
        }),
      );
    },
  );

  typedApp.get(
    '/requests/room-usage',
    {
      schema: {
        tags: ['Requests'],
        summary: "How many room cleanings the student's room has used this year, and the yearly limit",
        response: { 200: z.object({ year: z.number().int(), used: z.number().int(), limit: z.number().int() }) },
      },
    },
    async (request) => {
      const { roomId } = requireVerifiedStudent(request);
      return roomCleaningsThisYear(prisma, roomId);
    },
  );

  typedApp.post(
    '/requests',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Create a cleaning request (Room, Dustbin, or Corridor) with floor-group capacity check',
        body: createRequestBodySchema,
        response: { 201: requestDtoSchema },
      },
    },
    async (request, reply) => {
      const { session, roomId } = requireVerifiedStudent(request);
      const { parentRequestId } = request.body;
      // A follow-up can only belong to one of the student's own requests.
      if (parentRequestId && !(await prisma.request.findFirst({ where: { id: parentRequestId, ...ofStudent(roomId, session.userId) }, select: { id: true } }))) {
        throw Errors.notFound('Request not found');
      }
      const created = await createRequest(
        prisma,
        { userId: session.userId, roomId },
        request.body,
      );
      await notifier.notify(parentRequestId ? 'follow-up-request' : 'new-request', {
        requestId: created.id,
        roomId: created.roomId,
        blockId: created.blockId ?? undefined,
      });
      return reply.status(201).send(formatRequestDto(created));
    },
  );

  typedApp.get(
    '/requests',
    {
      schema: {
        tags: ['Requests'],
        summary: 'List cleaning requests for the student room or corridor requests created by student',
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
      const { session, roomId } = requireVerifiedStudent(request);
      const { status, page, pageSize } = request.query;
      const where = {
        ...ofStudent(roomId, session.userId),
        ...(status ? { status } : {}),
      };

      const [items, total] = await Promise.all([
        prisma.request.findMany({
          where,
          include: { assignedCleaner: { select: { name: true } } },
          orderBy: { createdAt: 'desc' },
          ...toSkipTake({ page, pageSize }),
        }),
        prisma.request.count({ where }),
      ]);

      return { items: items.map(formatRequestDto), page, pageSize, total };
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
      const { session, roomId } = requireVerifiedStudent(request);
      const found = await prisma.request.findFirst({
        where: {
          id: request.params.id,
          ...ofStudent(roomId, session.userId),
        },
        include: {
          assignedCleaner: { select: { name: true } },
          events: {
            orderBy: { at: 'asc' },
          },
        },
      });
      if (!found) {
        throw Errors.notFound('Request not found');
      }
      return formatRequestDto(found);
    },
  );

  typedApp.post(
    '/requests/:id/confirm',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Confirm cleaning is done (optionally with a 1-5 star rating)',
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
      await notifier.notify('completed', {
        requestId: confirmed.id,
        roomId: confirmed.roomId,
        blockId: confirmed.blockId ?? undefined,
        fromRole: 'STUDENT',
      });
      const { rating, issues } = request.body ?? {};
      if (!rating) return formatRequestDto(confirmed);
      const rated = await saveRating(confirmed.id, confirmed.roomId, rating, issues ?? []);
      return formatRequestDto(rated);
    },
  );

  typedApp.post(
    '/requests/:id/report-uncleaned',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Report a request as uncleaned and optionally create a follow-up request',
        params: requestIdParamSchema,
        body: z.object({
          reason: z.string().trim().min(1).max(300),
          createFollowUp: z.boolean().default(false),
          slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          slotStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
          slotEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        }),
        response: {
          200: z.object({
            reported: requestDtoSchema,
            followUp: requestDtoSchema.nullable(),
          }),
        },
      },
    },
    async (request) => {
      const { session, roomId } = requireVerifiedStudent(request);
      const reported = await transition(
        prisma,
        request.params.id,
        'report-uncleaned',
        { type: 'STUDENT', userId: session.userId, roomId },
        { reason: request.body.reason },
      );

      await notifier.notify('report-uncleaned', {
        requestId: reported.id,
        roomId: reported.roomId,
        blockId: reported.blockId ?? undefined,
        fromRole: 'STUDENT',
      });

      let followUp = null;
      // Without a slot nobody knows when to come, so the student books the follow-up on the booking page instead.
      if (request.body.createFollowUp && request.body.slotDate && request.body.slotStart) {
        followUp = await createRequest(
          prisma,
          { userId: session.userId, roomId: reported.roomId, blockId: reported.blockId ?? undefined },
          {
            serviceType: reported.serviceType,
            floor: reported.floor,
            slotDate: request.body.slotDate,
            slotStart: request.body.slotStart,
            slotEnd: request.body.slotEnd,
            note: `Follow-up for uncleaned request: ${request.body.reason}`,
            parentRequestId: reported.id,
          },
        );
        await notifier.notify('follow-up-request', {
          requestId: followUp.id,
          roomId: followUp.roomId,
          blockId: followUp.blockId ?? undefined,
        });
      }

      return {
        reported: formatRequestDto(reported),
        followUp: followUp ? formatRequestDto(followUp) : null,
      };
    },
  );

  async function saveRating(id: string, roomId: string | null, rating: number, issues: string[]) {
    const before = await prisma.request.findUnique({ where: { id }, select: { rating: true } });
    const rated = await prisma.request.update({
      where: { id },
      data: { rating, ratingIssues: [...new Set(issues)], ratedAt: new Date() },
    });
    // Tell supervisors once per request, not every time the rating is saved again.
    const alreadyLow = before?.rating != null && before.rating <= 2;
    if (rating <= 2 && !alreadyLow) await notifier.notify('low-rating', { requestId: id, roomId });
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
      const { session, roomId } = requireVerifiedStudent(request);
      const existing = await prisma.request.findFirst({
        where: {
          id: request.params.id,
          ...ofStudent(roomId, session.userId),
        },
      });
      if (!existing) throw Errors.notFound('Request not found');
      if (existing.status !== 'CLEANING_DONE' || !existing.closedAt) {
        throw Errors.conflict('NOT_RATEABLE', 'Only a cleaning you confirmed can be rated');
      }
      if (Date.now() - existing.closedAt.getTime() > RATING_WINDOW_DAYS * 24 * 60 * 60 * 1000) {
        throw Errors.conflict('RATING_WINDOW_EXPIRED', 'This cleaning is too old to rate');
      }
      const rated = await saveRating(
        existing.id,
        existing.roomId,
        request.body.rating,
        request.body.issues,
      );
      return formatRequestDto(rated);
    },
  );

  typedApp.post(
    '/requests/:id/cancel',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Cancel a cleaning request (any time before it is done), with the reason',
        params: requestIdParamSchema,
        body: cancelBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const { session, roomId } = requireVerifiedStudent(request);
      const cancelled = await transition(
        prisma,
        request.params.id,
        'cancel',
        { type: 'STUDENT', userId: session.userId, roomId },
        { reason: request.body.reason },
      );
      await notifier.notify('cancel', {
        requestId: cancelled.id,
        roomId: cancelled.roomId,
        blockId: cancelled.blockId ?? undefined,
        fromRole: 'STUDENT',
        reason: request.body.reason,
      });
      return formatRequestDto(cancelled);
    },
  );

  typedApp.post(
    '/requests/:id/skip-today',
    {
      schema: {
        tags: ['Requests'],
        summary: "Can't make today's slot: move to the backup slot (tomorrow), with the reason",
        params: requestIdParamSchema,
        body: reasonBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const { session, roomId } = requireVerifiedStudent(request);
      const { request: moved } = await moveToBackup(
        prisma,
        request.params.id,
        { type: 'STUDENT', userId: session.userId, roomId },
        request.body.reason,
      );
      await notifier.notify('moved-to-backup', {
        requestId: moved.id,
        roomId: moved.roomId,
        blockId: moved.blockId ?? undefined,
        fromRole: 'STUDENT',
        reason: request.body.reason,
      });
      return formatRequestDto(moved);
    },
  );

  typedApp.post(
    '/requests/:id/day-check',
    {
      schema: {
        tags: ['Requests'],
        summary: 'Answer "was your room cleaned today?": yes frees the backup slot, no moves the request to it',
        params: requestIdParamSchema,
        body: dayCheckBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const { session, roomId } = requireVerifiedStudent(request);
      const actor = { type: 'STUDENT' as const, userId: session.userId, roomId };
      const existing = await prisma.request.findFirst({
        where: { id: request.params.id, ...ofStudent(roomId, session.userId) },
        select: { status: true },
      });
      if (!existing) throw Errors.notFound('Request not found');

      if (request.body.done) {
        if (existing.status === 'CLEANING_DONE') {
          return formatRequestDto(await releaseBackup(prisma, request.params.id, actor));
        }
        const confirmed = await transition(prisma, request.params.id, 'confirm', actor);
        await notifier.notify('completed', {
          requestId: confirmed.id,
          roomId: confirmed.roomId,
          blockId: confirmed.blockId ?? undefined,
          fromRole: 'STUDENT',
        });
        return formatRequestDto(confirmed);
      }

      const { request: moved } = await moveToBackup(prisma, request.params.id, actor, request.body.reason);
      await notifier.notify('moved-to-backup', {
        requestId: moved.id,
        roomId: moved.roomId,
        blockId: moved.blockId ?? undefined,
        fromRole: 'STUDENT',
        reason: request.body.reason ? `Not cleaned: ${request.body.reason}` : 'Not cleaned today',
      });
      return formatRequestDto(moved);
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
      await notifier.notify('new-request', {
        requestId: reopened.id,
        roomId: reopened.roomId,
        blockId: reopened.blockId ?? undefined,
      });
      return formatRequestDto(reopened);
    },
  );
}
