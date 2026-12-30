import type { FastifyInstance } from 'fastify';
import { classifySentiment } from '../feedback/sentiment.js';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireRole } from '../../guards/requireRole.js';
import { actingBlockId, DIRECTOR_ROLES, getSupervisorBlockId, getSupervisorBlockIds, isDirector, staffBlockWhere } from '../../guards/blockScope.js';
import { empIdProblem, nameProblem } from '../../lib/limits.js';
import { Errors } from '../../lib/errors.js';
import { toSkipTake } from '../../lib/pagination.js';
import { asSystem } from '../../lib/rls.js';
import { HOSTELS, MAX_FLOOR } from '../blocks/campus.js';
import { floorLabel } from '../requests/allocation.js';
import type { Notifier } from '../notifications/notifier.js';
import { EXPIRED_REASON, transition } from '../requests/stateMachine.js';
import { roomCleaningsThisYear } from '../requests/roomQuota.js';
import { computeOperationsAnalytics } from './analytics.js';
import {
  requestDetailDtoSchema,
  requestDtoSchema,
  requestIdParamSchema,
  requestStatusEnum,
  serviceTypeEnum,
} from '../requests/schemas.js';

const supervisorListQuerySchema = z.object({
  status: requestStatusEnum.optional(),
  serviceType: serviceTypeEnum.optional(),
  floor: z.coerce.number().int().min(0).max(MAX_FLOOR).optional(),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  q: z.string().trim().max(50).optional(),
  /** Superadmin only: limit to one block. Supervisors always get their own. */
  blockId: z.string().uuid().optional(),
  from: z.coerce.date().optional(),
  to: z.coerce.date().optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});

const typed = (problem: (v: string) => string | null) =>
  z
    .string()
    .trim()
    .superRefine((v, ctx) => {
      const message = problem(v);
      if (message) ctx.addIssue({ code: 'custom', message });
    })
    .optional();

/** The housekeeper sent, typed in by hand because they aren't on the staff list (`cleanerId`). */
const workerFields = {
  workerName: typed(nameProblem),
  workerEmpId: typed(empIdProblem),
};

const assignBodySchema = z.preprocess(
  (v) => v ?? {},
  z.object({
    cleanerId: z.string().uuid().optional(),
    note: z.string().trim().max(300).optional(),
    ...workerFields,
  }),
);

const reassignBodySchema = z.object({
  cleanerId: z.string().uuid().optional(),
  note: z.string().trim().max(300).optional(),
  ...workerFields,
});

/** One is enough to know the student was unhappy. */
const BAD_FEEDBACK = { where: { sentiment: 'BAD' }, select: { id: true }, take: 1 } as const;

const couldNotCompleteBodySchema = z.object({
  reason: z.string().trim().min(1).max(300),
});

const supervisorRequestItemSchema = requestDtoSchema.extend({
  roomNumber: z.string(),
  /** The floors its slot is shared with, and how many bookings a slot takes there. */
  floorGroup: z.object({ minFloor: z.number().int(), maxFloor: z.number().int(), maxCapacity: z.number().int() }).nullable(),
  feedbackCount: z.number().int(),
  /** The student left a message that reads as unhappy. */
  badFeedback: z.boolean(),
});

const supervisorRequestDetailSchema = requestDetailDtoSchema.extend({
  roomNumber: z.string(),
  feedbackCount: z.number().int(),
  badFeedback: z.boolean(),
  /** Room cleanings this room has used this year (corridor requests: null). */
  roomUsage: z.object({ year: z.number().int(), used: z.number().int(), limit: z.number().int() }).nullable(),
});

const supervisorStatsSchema = z.object({
  pendingCount: z.number().int(),
  assignedCount: z.number().int(),
  doneToday: z.number().int(),
  avgMinutesToAssign: z.number().nullable(),
});

const insightsSchema = z.object({
  days: z.number().int(),
  totals: z.object({
    requests: z.number().int(),
    done: z.number().int(),
    unconfirmed: z.number().int(),
    couldNotComplete: z.number().int(),
    expired: z.number().int(),
    cancelled: z.number().int(),
    /** Of `cancelled`, how many a supervisor or the Superadmin cancelled (the rest the student did). */
    cancelledByStaff: z.number().int(),
    open: z.number().int(),
  }),
  /** Minutes from request to housekeeper assigned. */
  minutesToAssign: z.object({ average: z.number().nullable(), median: z.number().nullable() }),
  /** Hours from assigned to the student confirming it clean. */
  hoursToDone: z.object({ average: z.number().nullable() }),
  rating: z.object({
    count: z.number().int(),
    average: z.number().nullable(),
    /** How many 1, 2, 3, 4, 5-star ratings. */
    distribution: z.array(z.number().int()).length(5),
    issues: z.array(z.object({ issue: z.string(), count: z.number().int() })),
  }),
  /** One entry per India day, oldest first. */
  perDay: z.array(z.object({ date: z.string(), requests: z.number().int(), done: z.number().int() })),
  /** Requests made in each hour of the day (India time), 0-23. */
  byHour: z.array(z.number().int()).length(24),
});

/** One row per request for the Excel report. The note is raw: the app decodes areas and times from it. */
const reportItemSchema = z.object({
  id: z.string(),
  roomId: z.string().nullable(),
  createdById: z.string().nullable(),
  roomNumber: z.string(),
  blockName: z.string(),
  /** Empty once the student was removed at year end. */
  studentName: z.string().nullable(),
  status: z.string(),
  serviceType: z.string(),
  floor: z.number().int(),
  slotDate: z.date().nullable(),
  slotStart: z.string().nullable(),
  slotEnd: z.string().nullable(),
  cleanerName: z.string().nullable(),
  completedByRole: z.string().nullable(),
  preferredTime: z.date().nullable(),
  note: z.string().nullable(),
  assignedNote: z.string().nullable(),
  workerName: z.string().nullable(),
  workerEmpId: z.string().nullable(),
  closeReason: z.string().nullable(),
  createdAt: z.date(),
  assignedAt: z.date().nullable(),
  closedAt: z.date().nullable(),
  rating: z.number().int().nullable(),
  ratingIssues: z.array(z.string()),
  feedbackCount: z.number().int(),
});

const dateParam = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .refine((d) => !Number.isNaN(Date.parse(d)), 'Not a real date');

/** The last `days` days, or India dates `from`..`to` (both included); optionally one block. */
export const analyticsQuerySchema = z
  .object({
    days: z.coerce.number().int().min(1).max(366).optional(),
    from: dateParam.optional(),
    to: dateParam.optional(),
    blockId: z.string().uuid().optional(),
    hostel: z.enum(HOSTELS).optional(),
  })
  .refine((q) => !q.from === !q.to, 'Send both from and to')
  .refine((q) => {
    if (!q.from || !q.to) return true;
    const span = (Date.parse(q.to) - Date.parse(q.from)) / 86_400_000;
    return span >= 0 && span < 366;
  }, 'from must not be after to, and the range can be at most 366 days');

/** How many India days a resolved range covers (part of today counts as a day). */
export const rangeDays = (range: { from: Date; to: Date }) =>
  Math.max(1, Math.ceil((range.to.getTime() - range.from.getTime()) / 86_400_000));

export function resolveAnalyticsRange(query: { days?: number; from?: string; to?: string }): {
  from: Date;
  to: Date;
} {
  const now = new Date();
  if (query.from && query.to) {
    const from = new Date(`${query.from}T00:00:00.000Z`);
    const to = new Date(`${query.to}T23:59:59.999Z`);
    return {
      from: new Date(from.getTime() - IST_MS),
      to: new Date(to.getTime() - IST_MS),
    };
  }
  const days = query.days ?? 7;
  return {
    from: windowStart(days, now),
    to: now,
  };
}

const IST_MS = (5 * 60 + 30) * 60 * 1000;
/** India midnight `days - 1` days ago, so "7 days" = today + the 6 before. */
export const windowStart = (days: number, now = new Date()) =>
  new Date(Date.parse(istDate(now) + 'T00:00:00Z') - IST_MS - (days - 1) * 86_400_000);
const istDate = (d: Date) => new Date(d.getTime() + IST_MS).toISOString().slice(0, 10);
const round1 = (n: number) => Math.round(n * 10) / 10;
const median = (xs: number[]) => {
  if (xs.length === 0) return null;
  const s = [...xs].sort((a, b) => a - b);
  const m = Math.floor(s.length / 2);
  return s.length % 2 ? s[m]! : (s[m - 1]! + s[m]!) / 2;
};

export function registerSupervisorRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  notifier: Notifier,
): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/supervisor/feedback',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'Latest good and bad student feedback in the block',
        querystring: z.object({ blockId: z.string().optional() }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string(),
                requestId: z.string(),
                body: z.string(),
                sentiment: z.enum(['GOOD', 'BAD']),
                createdAt: z.date(),
                roomNumber: z.string().nullable(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const rows = await prisma.feedback.findMany({
        where: { authorRole: 'STUDENT', request: staffBlockWhere(session, request.query.blockId) },
        include: { request: { select: { room: { select: { number: true } } } } },
        orderBy: { createdAt: 'desc' },
        take: 500,
      });
      // Messages saved without a mark (older ones) are read from their wording now.
      const items = rows.flatMap(({ request: r, ...f }) => {
        const sentiment = f.sentiment ?? classifySentiment(f.body);
        return sentiment ? [{ ...f, sentiment, roomNumber: r.room?.number ?? null }] : [];
      });
      return { items: items.slice(0, 100) };
    },
  );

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
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const { status, serviceType, floor, slotDate, q, blockId, from, to, page, pageSize } = request.query;
      const blockScope = staffBlockWhere(session, blockId);

      const where: Prisma.RequestWhereInput = {
        ...blockScope,
        ...(q ? { room: { number: { contains: q, mode: 'insensitive' } } } : {}),
        ...(status ? { status } : {}),
        ...(serviceType ? { serviceType } : {}),
        ...(floor !== undefined ? { floor } : {}),
        ...(slotDate ? { slotDate: new Date(`${slotDate}T00:00:00.000Z`) } : {}),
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

      // Waiting requests first (oldest first), then the rest (newest first), paged in the
      // database: loading every row would grow without limit as the year goes on.
      const include = {
        room: { select: { number: true } },
        assignedCleaner: { select: { name: true } },
        floorGroup: { select: { minFloor: true, maxFloor: true, maxCapacity: true } },
        _count: { select: { feedback: true } },
        feedback: BAD_FEEDBACK,
      } as const;
      const pendingWhere: Prisma.RequestWhereInput = { AND: [where, { status: 'PENDING' }] };
      const restWhere: Prisma.RequestWhereInput = { AND: [where, { status: { not: 'PENDING' } }] };
      const [pendingCount, total] = await Promise.all([prisma.request.count({ where: pendingWhere }), prisma.request.count({ where })]);
      const pendingPart =
        skip < pendingCount
          ? await prisma.request.findMany({ where: pendingWhere, include, orderBy: [{ createdAt: 'asc' }, { id: 'asc' }], skip, take })
          : [];
      const restTake = take - pendingPart.length;
      const restPart =
        restTake > 0
          ? await prisma.request.findMany({
              where: restWhere,
              include,
              orderBy: [{ createdAt: 'desc' }, { id: 'asc' }],
              skip: Math.max(0, skip - pendingCount),
              take: restTake,
            })
          : [];

      const paged = [...pendingPart, ...restPart]
        .map(({ room, assignedCleaner, _count, feedback, ...rest }) => ({
          ...rest,
          feedbackCount: _count.feedback,
          badFeedback: feedback.length > 0,
          assignedCleanerName: assignedCleaner?.name ?? null,
          roomNumber: room?.number ?? floorLabel(rest.floor),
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
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const blockScope = staffBlockWhere(session);

      const found = await prisma.request.findFirst({
        where: {
          id: request.params.id,
          ...blockScope,
        },
        include: {
          room: { select: { number: true } },
          assignedCleaner: { select: { name: true } },
          events: { orderBy: { at: 'asc' } },
          _count: { select: { feedback: true } },
          feedback: BAD_FEEDBACK,
        },
      });
      if (!found) {
        throw Errors.notFound('Request not found');
      }

      const { room, assignedCleaner, _count, feedback, ...rest } = found;
      return {
        ...rest,
        assignedCleanerName: assignedCleaner?.name ?? null,
        roomNumber: room?.number ?? floorLabel(rest.floor),
        feedbackCount: _count.feedback,
        badFeedback: feedback.length > 0,
        roomUsage: rest.roomId ? await roomCleaningsThisYear(prisma, rest.roomId) : null,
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
      const session = requireRole(request, 'SUPERVISOR'); // the Superadmin only monitors: no request actions
      const blockId = await actingBlockId(prisma, session, request.params.id);
      const updated = await transition(
        prisma,
        request.params.id,
        'assign',
        { type: 'SUPERVISOR', userId: session.userId, blockId },
        { note: request.body.note, cleanerId: request.body.cleanerId, workerName: request.body.workerName, workerEmpId: request.body.workerEmpId },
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
    '/supervisor/requests/:id/reassign',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'Reassign a cleaner to an assigned request in the supervisor block',
        params: requestIdParamSchema,
        body: reassignBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR'); // the Superadmin only monitors: no request actions
      const blockId = await actingBlockId(prisma, session, request.params.id);
      const updated = await transition(
        prisma,
        request.params.id,
        'reassign',
        { type: 'SUPERVISOR', userId: session.userId, blockId },
        { note: request.body.note, cleanerId: request.body.cleanerId, workerName: request.body.workerName, workerEmpId: request.body.workerEmpId },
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
    '/supervisor/requests/:id/complete',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'Mark a request as completed by the supervisor',
        params: requestIdParamSchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR'); // the Superadmin only monitors: no request actions
      const blockId = await actingBlockId(prisma, session, request.params.id);
      const updated = await transition(prisma, request.params.id, 'supervisor-complete', {
        type: 'SUPERVISOR',
        userId: session.userId,
        blockId,
      });

      await notifier.notify('completed', {
        requestId: updated.id,
        roomId: updated.roomId,
        blockId,
        fromRole: 'SUPERVISOR',
      });

      return updated;
    },
  );

  typedApp.get(
    '/supervisor/cleaners',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'List active cleaners and their current workload',
        querystring: z.object({
          blockId: z.string().uuid().optional(),
          /** The slot someone is needed for: says who already has a room then. */
          slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
          slotStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
        }),
        response: {
          200: z.object({
            items: z.array(
              z.object({
                id: z.string().uuid(),
                name: z.string(),
                username: z.string().nullable(),
                blockId: z.string().uuid().nullable(),
                activeCount: z.number().int(),
                /** The floors they usually work on, or null. Only a suggestion. */
                minFloor: z.number().int().nullable(),
                maxFloor: z.number().int().nullable(),
                /** Already has a room in the slot asked about. */
                busy: z.boolean(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR', ...DIRECTOR_ROLES);
      const { slotDate, slotStart } = request.query;
      let { blockId } = request.query;
      // The Director picks a block (the request's); without one they see every cleaner.
      if (!isDirector(session)) {
        if (blockId && !getSupervisorBlockIds(session).includes(blockId)) throw Errors.notFound();
        blockId ??= getSupervisorBlockId(session);
      }
      const active: Prisma.RequestWhereInput = { status: { in: ['ASSIGNED', 'CLEANING_PENDING'] } };
      // Someone who works in several blocks can be busy in one this supervisor can't see.
      const cleaners = await asSystem(() => prisma.user.findMany({
        where: {
          role: 'CLEANER',
          isActive: true,
          ...(blockId ? { OR: [{ blockId }, { blockId: null }] } : {}),
        },
        select: {
          id: true,
          name: true,
          username: true,
          blockId: true,
          minFloor: true,
          maxFloor: true,
          _count: { select: { assignedCleanerRequests: { where: active } } },
          assignedCleanerRequests: {
            where: slotDate && slotStart ? { ...active, slotDate: new Date(`${slotDate}T00:00:00.000Z`), slotStart } : { id: { in: [] } },
            select: { id: true },
            take: 1,
          },
        },
        orderBy: { name: 'asc' },
      }));

      return {
        items: cleaners.map(({ _count, assignedCleanerRequests, ...c }) => ({
          ...c,
          activeCount: _count.assignedCleanerRequests,
          busy: assignedCleanerRequests.length > 0,
        })),
      };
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
      const session = requireRole(request, 'SUPERVISOR'); // the Superadmin only monitors: no request actions
      const blockId = await actingBlockId(prisma, session, request.params.id);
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

  typedApp.post(
    '/supervisor/requests/:id/cancel',
    {
      schema: {
        tags: ['Supervisor'],
        summary: 'Cancel a request (any time before it is done), with the reason the student sees',
        params: requestIdParamSchema,
        body: couldNotCompleteBodySchema,
        response: { 200: requestDtoSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, 'SUPERVISOR'); // the Superadmin only monitors: no request actions
      const blockId = await actingBlockId(prisma, session, request.params.id);
      const updated = await transition(
        prisma,
        request.params.id,
        'cancel',
        { type: 'SUPERVISOR', userId: session.userId, blockId },
        { reason: request.body.reason },
      );
      await notifier.notify('cancel', {
        requestId: updated.id,
        roomId: updated.roomId,
        blockId,
        fromRole: 'SUPERVISOR',
        reason: request.body.reason,
      });
      return updated;
    },
  );

  typedApp.get(
    '/superadmin/report',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Every request across blocks for the analytics range, oldest first, for Excel download',
        querystring: analyticsQuerySchema,
        response: { 200: z.object({ days: z.number().int(), items: z.array(reportItemSchema) }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { blockId, hostel } = request.query;
      // Same range as the analytics, so the Request Records sheet matches the dashboard.
      const range = resolveAnalyticsRange(request.query);
      const days = rangeDays(range);
      const rows = await prisma.request.findMany({
        where: { ...staffBlockWhere(session, blockId, hostel), createdAt: { gte: range.from, lte: range.to } },
        orderBy: { createdAt: 'asc' },
        take: 5_000,
        select: {
          id: true,
          roomId: true,
          createdById: true,
          status: true,
          preferredTime: true,
          note: true,
          assignedNote: true,
          workerName: true,
          workerEmpId: true,
          closeReason: true,
          createdAt: true,
          assignedAt: true,
          closedAt: true,
          rating: true,
          ratingIssues: true,
          serviceType: true,
          floor: true,
          slotDate: true,
          slotStart: true,
          slotEnd: true,
          completedByRole: true,
          block: { select: { name: true } },
          room: { select: { number: true, block: { select: { name: true } } } },
          assignedCleaner: { select: { name: true } },
          createdBy: { select: { name: true } },
          _count: { select: { feedback: true } },
        },
      });
      return {
        days,
        items: rows.map(({ room, block, assignedCleaner, createdBy, _count, ...r }) => ({
          ...r,
          blockName: block?.name ?? room?.block.name ?? '',
          cleanerName: assignedCleaner?.name ?? null,
          roomNumber: room?.number ?? 'Corridor',
          studentName: createdBy?.name ?? null,
          feedbackCount: _count.feedback,
        })),
      };
    },
  );

  typedApp.get(
    '/superadmin/insights',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Numbers for the range: volume, speed, ratings, busy hours',
        querystring: analyticsQuerySchema,
        response: { 200: insightsSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { blockId, hostel } = request.query;
      const blockScope = staffBlockWhere(session, blockId, hostel);
      const range = resolveAnalyticsRange(request.query);
      const days = rangeDays(range);

      const rows = await prisma.request.findMany({
        where: { ...blockScope, createdAt: { gte: range.from, lte: range.to } },
        select: { status: true, createdAt: true, assignedAt: true, closedAt: true, closeReason: true, completedByRole: true, rating: true, ratingIssues: true },
        take: 20_000,
      });

      const totals = { requests: rows.length, done: 0, unconfirmed: 0, couldNotComplete: 0, expired: 0, cancelled: 0, cancelledByStaff: 0, open: 0 };
      const assignMins: number[] = [];
      const doneHours: number[] = [];
      const distribution = [0, 0, 0, 0, 0];
      const issueCounts = new Map<string, number>();
      const byHour = Array<number>(24).fill(0);
      const perDay = new Map<string, { requests: number; done: number }>();
      for (let i = 0; i < days; i++) perDay.set(istDate(new Date(range.from.getTime() + i * 86_400_000)), { requests: 0, done: 0 });

      for (const r of rows) {
        if (r.status === 'CLEANING_DONE') totals.done++;
        else if (r.status === 'UNCONFIRMED') totals.unconfirmed++;
        else if (r.status === 'CANCELLED') {
          totals.cancelled++;
          // Older cancels have no role saved; only students could cancel then.
          if (r.completedByRole && r.completedByRole !== 'STUDENT') totals.cancelledByStaff++;
        } else if (r.status === 'COULD_NOT_COMPLETE') {
          if (r.closeReason === EXPIRED_REASON) totals.expired++;
          else totals.couldNotComplete++;
        } else totals.open++;

        if (r.assignedAt) assignMins.push((r.assignedAt.getTime() - r.createdAt.getTime()) / 60000);
        if (r.status === 'CLEANING_DONE' && r.assignedAt && r.closedAt) doneHours.push((r.closedAt.getTime() - r.assignedAt.getTime()) / 3_600_000);
        if (r.rating && r.rating >= 1 && r.rating <= 5) distribution[r.rating - 1] = (distribution[r.rating - 1] ?? 0) + 1;
        for (const issue of r.ratingIssues) issueCounts.set(issue, (issueCounts.get(issue) ?? 0) + 1);
        const hour = new Date(r.createdAt.getTime() + IST_MS).getUTCHours();
        byHour[hour] = (byHour[hour] ?? 0) + 1;
        const day = perDay.get(istDate(r.createdAt));
        if (day) {
          day.requests++;
          if (r.status === 'CLEANING_DONE') day.done++;
        }
      }

      const ratingCount = distribution.reduce((a, b) => a + b, 0);
      const ratingSum = distribution.reduce((a, n, i) => a + n * (i + 1), 0);
      const avg = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null);
      const med = median(assignMins);
      return {
        days,
        totals,
        minutesToAssign: { average: avg(assignMins), median: med === null ? null : round1(med) },
        hoursToDone: { average: avg(doneHours) },
        rating: {
          count: ratingCount,
          average: ratingCount ? round1(ratingSum / ratingCount) : null,
          distribution,
          issues: [...issueCounts].map(([issue, count]) => ({ issue, count })).sort((a, b) => b.count - a.count),
        },
        perDay: [...perDay].map(([date, v]) => ({ date, ...v })),
        byHour,
      };
    },
  );

  typedApp.get(
    '/superadmin/stats',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Get cleaning statistics (Superadmin)',
        response: { 200: supervisorStatsSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const blockScope = staffBlockWhere(session);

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

  typedApp.get(
    '/superadmin/operations-analytics',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Detailed room, worker, category, time, and bottleneck analytics',
        querystring: analyticsQuerySchema,
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { blockId, hostel } = request.query;
      const range = resolveAnalyticsRange(request.query);
      const blockScope = staffBlockWhere(session, blockId, hostel);
      const scopedBlockId = blockId;

      const [rows, cleaners, rooms] = await Promise.all([
        prisma.request.findMany({
          where: {
            ...blockScope,
            createdAt: { gte: range.from, lte: range.to },
          },
          orderBy: { createdAt: 'asc' },
          take: 20_000,
          select: {
            id: true,
            blockId: true,
            roomId: true,
            serviceType: true,
            note: true,
            status: true,
            createdAt: true,
            assignedAt: true,
            closedAt: true,
            workerName: true,
            workerEmpId: true,
            assignedCleanerId: true,
            rating: true,
            ratingIssues: true,
            block: { select: { name: true } },
            room: { select: { number: true, block: { select: { name: true } } } },
            assignedCleaner: { select: { name: true } },
            assignments: {
              orderBy: { assignedAt: 'asc' },
              select: {
                id: true,
                requestId: true,
                workerKey: true,
                workerName: true,
                workerEmpId: true,
                assignedAt: true,
                endedAt: true,
                status: true,
              },
            },
          },
        }),
        prisma.user.findMany({
          where: {
            role: 'CLEANER',
            isActive: true,
            ...(scopedBlockId ? { OR: [{ blockId: scopedBlockId }, { blockId: null }] } : {}),
          },
          select: { id: true, name: true, username: true },
        }),
        scopedBlockId
          ? prisma.room.findMany({
              where: { blockId: scopedBlockId },
              select: { number: true, block: { select: { name: true } } },
              take: 2_000,
            })
          : Promise.resolve([]),
      ]);

      return computeOperationsAnalytics(
        rows.map((r) => ({
          id: r.id,
          blockId: r.blockId,
          blockName: r.block?.name ?? r.room?.block.name ?? '',
          roomId: r.roomId,
          roomNumber: r.room?.number ?? 'Corridor',
          serviceType: r.serviceType,
          note: r.note,
          status: r.status,
          createdAt: r.createdAt,
          assignedAt: r.assignedAt,
          closedAt: r.closedAt,
          workerName: r.workerName,
          workerEmpId: r.workerEmpId,
          assignedCleanerId: r.assignedCleanerId,
          assignedCleanerName: r.assignedCleaner?.name ?? null,
          rating: r.rating,
          ratingIssues: r.ratingIssues,
          assignments: r.assignments,
        })),
        range,
        {
          knownWorkers: cleaners.map((c) => ({
            // Same key as their assignments, so each person is one line in the report.
            workerKey: c.username ?? c.name,
            workerName: c.name,
            workerEmpId: c.username,
          })),
          knownRooms: rooms.map((rm) => ({
            blockName: rm.block.name,
            roomNumber: rm.number,
          })),
        },
      );
    },
  );
}
