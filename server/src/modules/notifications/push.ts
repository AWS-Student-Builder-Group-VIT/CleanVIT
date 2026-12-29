import { MOVED_REASON, NOT_DONE_REASON } from '../requests/stateMachine.js';
import { asSystem } from '../../lib/rls.js';
import { floorLabel } from '../requests/allocation.js';
import type { FastifyBaseLogger, FastifyInstance } from 'fastify';
import type { Prisma, PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import webpush from 'web-push';
import { z } from 'zod';
import { getEnv } from '../../config/env.js';
import { supervisorsOfBlock } from '../../guards/blockScope.js';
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
export type Lang = 'en' | 'hi' | 'ta';

/** Notification text in each app language. {room}, {stars}, {time} are filled in. */
const TEXT = {
  newRequest: {
    en: ['New cleaning request', 'Room {room} needs cleaning.'],
    hi: ['सफ़ाई का नया अनुरोध', 'कमरा {room} की सफ़ाई होनी है।'],
    ta: ['புதிய சுத்தம் கோரிக்கை', 'அறை {room} சுத்தம் செய்யப்பட வேண்டும்.'],
  },
  reminder: {
    en: ['Still waiting for a housekeeper', 'Room {room} has waited over 3 hours.'],
    hi: ['अभी भी सफ़ाई कर्मचारी का इंतज़ार', 'कमरा {room} 3 घंटे से ज़्यादा से इंतज़ार कर रहा है।'],
    ta: ['இன்னும் சுத்தம் செய்பவருக்காகக் காத்திருக்கிறது', 'அறை {room} 3 மணி நேரத்துக்கும் மேலாகக் காத்திருக்கிறது.'],
  },
  assigned: {
    en: ['Housekeeper assigned', 'Please be in your room at the time you picked. Tap "Mark cleaning done" once it\'s clean.'],
    hi: ['सफ़ाई कर्मचारी भेजा गया', 'कृपया चुने हुए समय पर कमरे में रहें। साफ़ होने पर "सफ़ाई हो गई" दबाएँ।'],
    ta: ['சுத்தம் செய்பவர் ஒதுக்கப்பட்டார்', 'நீங்கள் தேர்ந்தெடுத்த நேரத்தில் அறையில் இருங்கள். சுத்தமானதும் "சுத்தம் முடிந்தது எனக் குறி" என்பதைத் தட்டுங்கள்.'],
  },
  slotReminder: {
    en: ['Your cleaning is soon', 'The housekeeper comes at {time}. Please be in your room.'],
    hi: ['आपकी सफ़ाई जल्द होगी', 'सफ़ाई कर्मचारी {time} बजे आएँगे। कृपया कमरे में रहें।'],
    ta: ['விரைவில் சுத்தம் செய்யப்படும்', 'சுத்தம் செய்பவர் {time} மணிக்கு வருவார். அறையில் இருங்கள்.'],
  },
  notDone: {
    en: ['Cleaning could not be done', 'Open the app to see why.'],
    hi: ['सफ़ाई नहीं हो सकी', 'वजह जानने के लिए ऐप खोलें।'],
    ta: ['சுத்தம் செய்ய முடியவில்லை', 'காரணம் அறிய ஆப்பைத் திறக்கவும்.'],
  },
  autoClosed: {
    en: ['Request closed', 'It closed by itself because it was not marked done.'],
    hi: ['अनुरोध बंद हुआ', 'यह अपने आप बंद हो गया क्योंकि इसे पूरा नहीं किया गया।'],
    ta: ['கோரிக்கை மூடப்பட்டது', 'முடிந்ததாகக் குறிக்கப்படாததால் இது தானாக மூடப்பட்டது.'],
  },
  missedMoved: {
    en: ["Moved to your backup slot", "No housekeeper was assigned in time, so your request moved to your backup slot."],
    hi: ["आपके दूसरे स्लॉट पर गया", "समय पर सफ़ाई कर्मचारी नहीं भेजा गया, इसलिए अनुरोध आपके दूसरे स्लॉट पर गया।"],
    ta: ["உங்கள் இரண்டாவது நேரத்துக்கு மாற்றப்பட்டது", "சரியான நேரத்தில் யாரும் ஒதுக்கப்படாததால் கோரிக்கை இரண்டாவது நேரத்துக்கு மாற்றப்பட்டது."],
  },
  missedMovedSupervisor: {
    en: ["Missed slot: moved to backup", "Room {room} was not assigned in time. Assign before the backup slot starts."],
    hi: ["स्लॉट छूटा: दूसरे स्लॉट पर गया", "कमरा {room} के लिए समय पर किसी को नहीं भेजा गया। दूसरे स्लॉट से पहले भेजें।"],
    ta: ["நேரம் தவறியது: இரண்டாவது நேரத்துக்கு மாற்றம்", "அறை {room}க்கு சரியான நேரத்தில் யாரும் ஒதுக்கப்படவில்லை. இரண்டாவது நேரத்திற்கு முன் ஒதுக்கவும்."],
  },
  missedNotDone: {
    en: ["Request cancelled", "Your backup slot ended without the cleaning being done. Please request again."],
    hi: ["अनुरोध रद्द", "दूसरा स्लॉट बिना सफ़ाई के ख़त्म हो गया। कृपया फिर से अनुरोध करें।"],
    ta: ["கோரிக்கை ரத்து", "சுத்தம் செய்யப்படாமல் இரண்டாவது நேரம் முடிந்தது. மீண்டும் கோருங்கள்."],
  },
  missedNotDoneSupervisor: {
    en: ["Request cancelled", "Room {room} was not cleaned in the backup slot."],
    hi: ["अनुरोध रद्द", "कमरा {room} की दूसरे स्लॉट में सफ़ाई नहीं हुई।"],
    ta: ["கோரிக்கை ரத்து", "அறை {room} இரண்டாவது நேரத்தில் சுத்தம் செய்யப்படவில்லை."],
  },
  expiredStudent: {
    en: ['Request closed', 'No housekeeper was assigned in time. Please request again.'],
    hi: ['अनुरोध बंद हुआ', 'समय पर सफ़ाई कर्मचारी नहीं भेजा गया। कृपया फिर से अनुरोध करें।'],
    ta: ['கோரிக்கை மூடப்பட்டது', 'சரியான நேரத்தில் சுத்தம் செய்பவர் ஒதுக்கப்படவில்லை. மீண்டும் கோருங்கள்.'],
  },
  expiredSupervisor: {
    en: ['Request closed unhandled', "Room {room}'s request closed because no one was assigned."],
    hi: ['अनुरोध बिना काम हुए बंद', 'कमरा {room} का अनुरोध बंद हो गया क्योंकि कोई नहीं भेजा गया।'],
    ta: ['கவனிக்கப்படாமல் கோரிக்கை மூடப்பட்டது', 'யாரும் ஒதுக்கப்படாததால் அறை {room} கோரிக்கை மூடப்பட்டது.'],
  },
  messageFromSupervisor: {
    en: ['New message from your supervisor', 'Open the app to read it.'],
    hi: ['सुपरवाइज़र का नया संदेश', 'पढ़ने के लिए ऐप खोलें।'],
    ta: ['மேற்பார்வையாளரிடமிருந்து புதிய செய்தி', 'படிக்க ஆப்பைத் திறக்கவும்.'],
  },
  messageFromRoom: {
    en: ['New message from room {room}', 'Open the app to read it.'],
    hi: ['कमरा {room} से नया संदेश', 'पढ़ने के लिए ऐप खोलें।'],
    ta: ['அறை {room}-இலிருந்து புதிய செய்தி', 'படிக்க ஆப்பைத் திறக்கவும்.'],
  },
  lowRating: {
    en: ['Low rating for room {room}', 'The student rated the cleaning {stars} out of 5.'],
    hi: ['कमरा {room} की कम रेटिंग', 'छात्र ने सफ़ाई को 5 में से {stars} दिए।'],
    ta: ['அறை {room}-க்கு குறைந்த மதிப்பீடு', 'மாணவர் சுத்தத்துக்கு 5-க்கு {stars} கொடுத்தார்.'],
  },
  doneCheck: {
    en: ['Was your room cleaned?', 'Room {room}: tap to answer Yes or No. If not, the housekeeper comes again in your backup slot.'],
    hi: ['क्या आपका कमरा साफ़ हुआ?', 'कमरा {room}: हाँ या नहीं बताने के लिए दबाएँ। नहीं हुआ तो सफ़ाई कर्मचारी आपके दूसरे स्लॉट में फिर आएँगे।'],
    ta: ['உங்கள் அறை சுத்தம் செய்யப்பட்டதா?', 'அறை {room}: ஆம் அல்லது இல்லை என்று சொல்ல தட்டுங்கள். இல்லையெனில் உங்கள் இரண்டாவது நேரத்தில் சுத்தம் செய்பவர் மீண்டும் வருவார்.'],
  },
  movedToBackup: {
    en: ['Moved to the backup slot', "Room {room} wasn't done today. It's back in Pending for the student's backup slot."],
    hi: ['दूसरे स्लॉट पर गया', 'कमरा {room} आज नहीं हुआ। छात्र के दूसरे स्लॉट के लिए यह फिर से बाकी में है।'],
    ta: ['இரண்டாவது நேரத்துக்கு மாற்றப்பட்டது', 'அறை {room} இன்று முடியவில்லை. மாணவரின் இரண்டாவது நேரத்துக்காக மீண்டும் நிலுவையில் உள்ளது.'],
  },
  movedStudent: {
    en: ['Moved to your backup slot', "Today's cleaning wasn't confirmed, so the housekeeper comes in your backup slot."],
    hi: ['आपके दूसरे स्लॉट पर गया', 'आज की सफ़ाई की पुष्टि नहीं हुई, इसलिए सफ़ाई कर्मचारी आपके दूसरे स्लॉट में आएँगे।'],
    ta: ['உங்கள் இரண்டாவது நேரத்துக்கு மாற்றப்பட்டது', 'இன்றைய சுத்தம் உறுதிசெய்யப்படவில்லை, எனவே உங்கள் இரண்டாவது நேரத்தில் சுத்தம் செய்பவர் வருவார்.'],
  },
  cancelledByStudent: {
    en: ['Request cancelled', 'Room {room} cancelled their request.'],
    hi: ['अनुरोध रद्द', 'कमरा {room} ने अपना अनुरोध रद्द किया।'],
    ta: ['கோரிக்கை ரத்து', 'அறை {room} தங்கள் கோரிக்கையை ரத்து செய்தது.'],
  },
  cancelledByStaff: {
    en: ['Request cancelled by your supervisor', 'Open the app to see why.'],
    hi: ['सुपरवाइज़र ने अनुरोध रद्द किया', 'वजह जानने के लिए ऐप खोलें।'],
    ta: ['மேற்பார்வையாளர் கோரிக்கையை ரத்து செய்தார்', 'காரணம் அறிய ஆப்பைத் திறக்கவும்.'],
  },
} satisfies Record<string, Record<Lang, [string, string]>>;

type TextKey = keyof typeof TEXT;

let configured: boolean | null = null;

/** Push works only when the VAPID keys are set; without them notifications are just logged. */
export function pushEnabled(): boolean {
  if (configured !== null) return configured;
  const env = getEnv();
  configured = Boolean(env.VAPID_PUBLIC_KEY && env.VAPID_PRIVATE_KEY);
  if (configured) webpush.setVapidDetails(env.VAPID_SUBJECT, env.VAPID_PUBLIC_KEY, env.VAPID_PRIVATE_KEY);
  return configured;
}

export const toLang = (l: string | null | undefined): Lang => (l === 'hi' || l === 'ta' ? l : 'en');

/** For each audience: which text to send and where a tap goes. `body` overrides the text's body. */
function plan(
  event: NotificationEvent,
  ctx: { reason: string | null; fromRole?: string; askingDoneCheck?: boolean },
): Partial<Record<Audience, { key: TextKey; body?: string }>> {
  // A reason is shown after the room number, so the supervisor sees who and why at once.
  const withRoom = (r: string | null) => (r ? `Room {room}: ${r}` : undefined);
  switch (event) {
    case 'completed':
      // The supervisor marked today's slot done and a backup slot is still held: ask the student.
      return ctx.fromRole !== 'STUDENT' && ctx.askingDoneCheck ? { student: { key: 'doneCheck' } } : {};
    case 'done-check':
      return { student: { key: 'doneCheck' } };
    case 'moved-to-backup':
      if (ctx.reason === MOVED_REASON) return { student: { key: 'missedMoved' }, supervisors: { key: 'missedMovedSupervisor' } };
      return ctx.fromRole === 'STUDENT'
        ? { supervisors: { key: 'movedToBackup', body: withRoom(ctx.reason) } }
        : { student: { key: 'movedStudent' }, supervisors: { key: 'movedToBackup' } };
    case 'cancel':
      return ctx.fromRole === 'STUDENT'
        ? { supervisors: { key: 'cancelledByStudent', body: withRoom(ctx.reason) } }
        : { student: { key: 'cancelledByStaff', body: ctx.reason ?? undefined } };
    case 'new-request':
    case 'follow-up-request':
      return { supervisors: { key: 'newRequest' } };
    case 'pending-reminder':
      return { supervisors: { key: 'reminder' } };
    case 'assign':
      return { student: { key: 'assigned' } };
    case 'slot-reminder':
      return { student: { key: 'slotReminder' } };
    case 'could-not-complete':
      // The supervisor's own words are clearer than a generic line, in any language.
      return { student: { key: 'notDone', body: ctx.reason ?? undefined } };
    case 'auto-close':
      return { student: { key: 'autoClosed' } };
    case 'expire':
      if (ctx.reason === NOT_DONE_REASON) return { student: { key: 'missedNotDone' }, supervisors: { key: 'missedNotDoneSupervisor' } };
      return { student: { key: 'expiredStudent' }, supervisors: { key: 'expiredSupervisor' } };
    case 'feedback':
      return ctx.fromRole === 'SUPERVISOR' ? { student: { key: 'messageFromSupervisor' } } : { supervisors: { key: 'messageFromRoom' } };
    case 'low-rating':
      return { supervisors: { key: 'lowRating' } };
    default:
      return {};
  }
}

/** Builds the notification for one reader in their language. */
export function renderMessage(
  key: TextKey,
  lang: Lang,
  vars: { room: string; stars?: number; time?: string },
  where: { id: string; audience: Audience },
  bodyOverride?: string,
): PushMessage {
  const fill = (x: string) => x.replace('{room}', vars.room).replace('{stars}', String(vars.stars ?? '')).replace('{time}', vars.time ?? '');
  const [title, body] = TEXT[key][lang];
  return {
    title: fill(title),
    body: fill(bodyOverride ?? body),
    url: `/${where.audience === 'student' ? 'student' : 'supervisor'}/requests/${where.id}`,
    tag: `req-${where.id}`,
  };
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
        select: {
          id: true,
          blockId: true,
          floor: true,
          createdById: true,
          closeReason: true,
          doneCheckAt: true,
          backupSlotDate: true,
          rating: true,
          slotStart: true,
          room: { select: { number: true, blockId: true } },
        },
      });
      if (!req) return;
      const steps = plan(event, {
        reason: payload.reason ?? req.closeReason,
        fromRole: payload.fromRole,
        askingDoneCheck: !!req.doneCheckAt && !!req.backupSlotDate,
      });
      const vars = { room: req.room?.number ?? floorLabel(req.floor), stars: req.rating ?? undefined, time: req.slotStart ?? undefined };
      const blockId = req.blockId ?? req.room?.blockId;
      const sends: Promise<void>[] = [];
      for (const audience of ['student', 'supervisors'] as const) {
        const step = steps[audience];
        if (!step) continue;
        if (audience === 'supervisors' ? !blockId : !req.createdById) continue;
        const where =
          audience === 'student'
            ? { userId: req.createdById! }
            : { user: supervisorsOfBlock(blockId!) };
        sends.push(this.sendTo(where, (lang) => renderMessage(step.key, lang, vars, { id: req.id, audience }, step.body)));
      }
      await Promise.all(sends);
    } catch (err) {
      // A notification must never break the action that caused it.
      this.logger?.warn({ err, event, requestId: payload.requestId }, 'Push notification failed');
    }
  }

  private async sendTo(
    where: Prisma.PushSubscriptionWhereInput,
    message: (lang: Lang) => PushMessage,
  ): Promise<void> {
    const subs = await this.prisma.pushSubscription.findMany({
      where,
      take: 50,
      include: { user: { select: { language: true } } },
    });
    await Promise.all(
      subs.map(async (s) => {
        const body = JSON.stringify(message(toLang(s.user.language)));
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

// The server POSTs to whatever endpoint is saved, so only accept the real browser push
// services (otherwise a user could make the server call internal addresses).
const PUSH_HOSTS = [/^fcm\.googleapis\.com$/, /^android\.googleapis\.com$/, /\.push\.services\.mozilla\.com$/, /\.notify\.windows\.com$/, /^web\.push\.apple\.com$/, /\.push\.apple\.com$/];
const MAX_PHONES_PER_USER = 5;
function isPushServiceUrl(raw: string): boolean {
  try {
    const u = new URL(raw);
    return u.protocol === 'https:' && PUSH_HOSTS.some((re) => re.test(u.hostname));
  } catch {
    return false;
  }
}

const subscriptionBody = z.object({
  endpoint: z.string().url().max(1000).refine(isPushServiceUrl, 'Not a browser push service address'),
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
      await asSystem(() =>
        prisma.pushSubscription.upsert({
          where: { endpoint },
          create: { userId: session.userId, endpoint, p256dh: keys.p256dh, auth: keys.auth },
          update: { userId: session.userId, p256dh: keys.p256dh, auth: keys.auth },
        }),
      );
      // Keep only the newest few phones per account.
      const extra = await prisma.pushSubscription.findMany({
        where: { userId: session.userId },
        orderBy: { createdAt: 'desc' },
        skip: MAX_PHONES_PER_USER,
        select: { id: true },
      });
      if (extra.length) await prisma.pushSubscription.deleteMany({ where: { id: { in: extra.map((e) => e.id) } } });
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
