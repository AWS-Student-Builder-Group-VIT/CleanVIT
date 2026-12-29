import type { FastifyInstance } from 'fastify';
import type { PrismaClient, RequestStatus } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { requireRole } from '../../guards/requireRole.js';
import { asSystem } from '../../lib/rls.js';
import { ofStudent } from '../requests/stateMachine.js';

/** Alerts older than this are not shown. */
export const ALERT_DAYS = 30;
const MAX_ALERTS = 50;

const alertKind = z.enum([
  'assigned',
  'reassigned',
  'moved',
  'done',
  'cancelled',
  'missed',
  'not-done',
  'auto-closed',
  'message',
  'room-changed',
  'details-changed',
]);
type AlertKind = z.infer<typeof alertKind>;

const alertSchema = z.object({
  id: z.string(),
  kind: alertKind,
  at: z.date(),
  requestId: z.string().uuid().nullable(),
  /** The supervisor's words, or the timer's reason. The app translates the ones it knows. */
  text: z.string().nullable(),
  /** For 'moved': the new slot. */
  slotDate: z.string().nullable(),
  slotStart: z.string().nullable(),
});

interface EventRow {
  actorId: string | null;
  fromStatus: RequestStatus | null;
  toStatus: RequestStatus;
  meta: unknown;
}

/** What a step in a request's history tells the student. Null for what they did themselves. */
export function alertFor(event: EventRow, closeReason: string | null): { kind: AlertKind; text?: string | null; slot?: string } | null {
  const meta = (event.meta ?? {}) as Record<string, string | undefined>;
  const bySystem = !event.actorId;
  if (meta.movedToBackup) return meta.by === 'SYSTEM' ? { kind: 'moved', slot: meta.movedToBackup } : null;
  switch (event.toStatus) {
    case 'ASSIGNED':
      return { kind: event.fromStatus === 'PENDING' ? 'assigned' : 'reassigned' };
    case 'CLEANING_DONE':
      return meta.completedByRole && meta.completedByRole !== 'STUDENT' ? { kind: 'done' } : null;
    case 'CANCELLED':
      if (bySystem) return { kind: 'missed', text: closeReason };
      return meta.cancelledBy && meta.cancelledBy !== 'STUDENT' ? { kind: 'cancelled', text: meta.reason } : null;
    case 'COULD_NOT_COMPLETE':
      return bySystem ? { kind: 'missed', text: closeReason } : { kind: 'not-done', text: meta.reason };
    case 'UNCONFIRMED':
      return { kind: 'auto-closed' };
    default:
      return null;
  }
}

/** The student's Alerts tab. Built from history that is already saved, so past alerts show too. */
export function registerAlertRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  app.withTypeProvider<ZodTypeProvider>().get(
    '/me/alerts',
    {
      schema: {
        tags: ['Me'],
        summary: "What happened to the student's requests and account in the last 30 days, newest first",
        response: { 200: z.object({ items: z.array(alertSchema) }) },
      },
    },
    async (request) => {
      const { userId, user } = requireRole(request, 'STUDENT');
      const since = new Date(Date.now() - ALERT_DAYS * 24 * 60 * 60 * 1000);
      const roomId = user.profile?.status === 'VERIFIED' ? user.profile.roomId : null;
      const mine = roomId ? ofStudent(roomId, userId) : { createdById: userId };

      const [events, messages, account] = await Promise.all([
        prisma.requestEvent.findMany({
          // Leave out what students did themselves, so it can't push real alerts past the limit.
          where: { at: { gte: since }, request: mine, OR: [{ actorId: null }, { actorId: { not: userId } }] },
          select: { id: true, requestId: true, actorId: true, fromStatus: true, toStatus: true, at: true, meta: true, request: { select: { closeReason: true } } },
          orderBy: { at: 'desc' },
          take: MAX_ALERTS * 2,
        }),
        prisma.feedback.findMany({
          where: { createdAt: { gte: since }, authorRole: { not: 'STUDENT' }, request: mine },
          select: { id: true, requestId: true, body: true, createdAt: true },
          orderBy: { createdAt: 'desc' },
          take: MAX_ALERTS,
        }),
        // Students can't read the activity log. Only entries about this student, and only what kind.
        asSystem(() =>
          prisma.auditLog.findMany({
            where: { target: userId, at: { gte: since }, action: { in: ['STUDENT_MOVE', 'STUDENT_UPDATE'] } },
            select: { id: true, action: true, at: true },
            orderBy: { at: 'desc' },
            take: 10,
          }),
        ),
      ]);

      const none = { requestId: null, text: null, slotDate: null, slotStart: null };
      const items: z.infer<typeof alertSchema>[] = [
        ...events.flatMap((e) => {
          const alert = alertFor(e, e.request.closeReason);
          if (!alert) return [];
          const [slotDate = null, slotStart = null] = alert.slot?.split(' ') ?? [];
          return [{ id: e.id, kind: alert.kind, at: e.at, requestId: e.requestId, text: alert.text ?? null, slotDate, slotStart }];
        }),
        ...messages.map((m) => ({ ...none, id: m.id, kind: 'message' as const, at: m.createdAt, requestId: m.requestId, text: m.body })),
        ...account.map((a) => ({ ...none, id: a.id, kind: a.action === 'STUDENT_MOVE' ? ('room-changed' as const) : ('details-changed' as const), at: a.at })),
      ];
      items.sort((a, b) => b.at.getTime() - a.at.getTime());
      return { items: items.slice(0, MAX_ALERTS) };
    },
  );
}
