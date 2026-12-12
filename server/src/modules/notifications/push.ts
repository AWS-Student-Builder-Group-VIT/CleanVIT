import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import webpush from 'web-push';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { requireAuth } from '../../guards/requireAuth.js';
import { ConsoleNotifier, type NotificationEvent, type NotificationPayload, type Notifier } from './notifier.js';

/** What the phone shows. `url` is the page that opens when it is tapped. */
interface PushMessage {
  title: string;
  body: string;
  url: string;
  /** Same tag replaces an older notification for the same request instead of stacking. */
  tag: string;
}

type Audience = 'student' | 'supervisors';

let configured: boolean | null = null;

/** Push works only when the VAPID keys are set; without them notifications are just logged. */
export function pushEnabled(): boolean {
  if (configured !== null) return configured;
  const env = getEnv();
  configured = Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
  if (configured) webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  return configured;
}

/** Who hears about each event, and what it says. Text is English for now. */
function messagesFor(
  event: NotificationEvent,
  ctx: { id: string; room: string; reason: string | null; fromRole?: string },
): Partial<Record<Audience, PushMessage>> {
  const student = (title: string, body: string): PushMessage => ({ title, body, url: `/student/requests/${ctx.id}`, tag: `req-${ctx.id}` });
  const sup = (title: string, body: string): PushMessage => ({ title, body, url: `/supervisor/requests/${ctx.id}`, tag: `req-${ctx.id}` });
  switch (event) {
    case 'new-request':
      return { supervisors: sup('New cleaning request', `Room ${ctx.room} needs cleaning.`) };
    case 'pending-reminder':
      return { supervisors: sup('Still waiting for a housekeeper', `Room ${ctx.room} has waited over 3 hours.`) };
    case 'assign':
      return { student: student('Housekeeper assigned', 'Please be in your room at the time you picked. Tap "Mark cleaning done" once it\'s clean.') };
    case 'could-not-complete':
      return { student: student('Cleaning could not be done', ctx.reason ?? 'Open the app to see why.') };
    case 'auto-close':
      return { student: student('Request closed', 'It closed by itself because it was not marked done.') };
    case 'expire':
      return {
        student: student('Request closed', 'No housekeeper was assigned in time. Please request again.'),
        supervisors: sup('Request closed unhandled', `Room ${ctx.room}'s request closed because no one was assigned.`),
      };
    case 'feedback':
      return ctx.fromRole === 'SUPERVISOR'
        ? { student: student('New message from your supervisor', 'Open the app to read it.') }
        : { supervisors: sup(`New message from room ${ctx.room}`, 'Open the app to read it.') };
  }
}

/** Logs every event like before, and also sends it to the phones that asked for notifications. */
export class PushNotifier implements Notifier {
  private readonly console: ConsoleNotifier;

  constructor(
    private readonly prisma: PrismaClient,
    private readonly logger?: FastifyBaseLogger,
  ) {
    this.console = new ConsoleNotifier(logger);
  }

  async notify(event: NotificationEvent, payload: NotificationPayload): Promise<void> {
    await this.console.notify(event, payload);
    if (!pushEnabled()) return;
    try {
      const req = await this.prisma.request.findUnique({
        where: { id: payload.requestId },
        select: { id: true, createdById: true, closeReason: true, room: { select: { number: true, blockId: true } } },
      });
      if (!req) return;
      const msgs = messagesFor(event, { id: req.id, room: req.room.number, reason: req.closeReason, fromRole: payload.fromRole });
      const sends: Promise<void>[] = [];
      if (msgs.student) sends.push(this.sendTo({ userId: req.createdById }, msgs.student));
      if (msgs.supervisors) {
        sends.push(this.sendTo({ user: { role: 'SUPERVISOR', blockId: req.room.blockId, isActive: true } }, msgs.supervisors));
      }
      await Promise.all(sends);
    } catch (err) {
      // A notification must never break the action that caused it.
      this.logger?.warn({ err, event, requestId: payload.requestId }, 'Push notification failed');
    }
  }

  private async sendTo(
    where: { userId: string } | { user: { role: 'SUPERVISOR'; blockId: string; isActive: boolean } },
    msg: PushMessage,
  ): Promise<void> {
    const subs = await this.prisma.pushSubscription.findMany({ where, take: 50 });
    const body = JSON.stringify(msg);
    await Promise.all(
      subs.map(async (s) => {
        try {
          await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, body, {
            TTL: 12 * 60 * 60,
            timeout: 5000,
            urgency: 'high',
          });
        } catch (err) {
          const status = (err as { statusCode?: number }).statusCode;
          // 404/410: the phone unsubscribed or the app was removed. Forget it.
          if (status === 404 || status === 410) {
            await this.prisma.pushSubscription.deleteMany({ where: { id: s.id } });
          } else {
            this.logger?.warn({ status, reason: (err as Error).message, subscriptionId: s.id }, 'Push send failed');
          }
        }
      }),
    );
  }
}

const subscriptionBody = z.object({
  endpoint: z.string().url().max(1000),
  keys: z.object({ p256dh: z.string().min(1).max(200), auth: z.string().min(1).max(100) }),
});

export function registerPushRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/push/public-key',
    {
      schema: {
        tags: ['Push'],
        summary: 'Public key the app needs to ask for notifications (null when push is off)',
        response: { 200: z.object({ publicKey: z.string().nullable() }) },
      },
    },
    async () => ({ publicKey: pushEnabled() ? getEnv().VAPID_PUBLIC_KEY : null }),
  );

  typedApp.post(
    '/push/subscriptions',
    {
      schema: {
        tags: ['Push'],
        summary: 'Save this phone so the signed-in user gets notifications on it',
        body: subscriptionBody,
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const session = requireAuth(request);
      const { endpoint, keys } = request.body;
      // The same phone may switch accounts: the newest sign-in owns the subscription.
      await prisma.pushSubscription.upsert({
        where: { endpoint },
        create: { userId: session.userId, endpoint, p256dh: keys.p256dh, auth: keys.auth },
        update: { userId: session.userId, p256dh: keys.p256dh, auth: keys.auth },
      });
      return reply.status(204).send(null);
    },
  );

  typedApp.delete(
    '/push/subscriptions',
    {
      schema: {
        tags: ['Push'],
        summary: 'Stop notifications on this phone',
        body: z.object({ endpoint: z.string().url().max(1000) }),
        response: { 204: z.null() },
      },
    },
    async (request, reply) => {
      const session = requireAuth(request);
      await prisma.pushSubscription.deleteMany({ where: { endpoint: request.body.endpoint, userId: session.userId } });
      return reply.status(204).send(null);
    },
  );
}
