import cron, { type ScheduledTask } from 'node-cron';
import type { PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { getEnv } from '../../config/env.js';
import { MOVED_REASON, moveToBackup, releaseBackup, transition } from '../requests/stateMachine.js';
import type { Notifier } from '../notifications/notifier.js';

// Hostels are in India, so the "day" a request was assigned is an India (IST, UTC+5:30) day.
// India has no daylight saving, so a fixed offset is exact.
const IST_OFFSET_MS = (5 * 60 + 30) * 60 * 1000;
const DAY_MS = 24 * 60 * 60 * 1000;

/** Midnight IST at the start of the India day that `at` falls in, as a real instant. */
export function startOfIstDay(at: Date): Date {
  const ist = at.getTime() + IST_OFFSET_MS;
  return new Date(ist - (((ist % DAY_MS) + DAY_MS) % DAY_MS) - IST_OFFSET_MS);
}

/** When a request assigned at `assignedAt` closes by itself: midnight at the end of day `days`. */
export function autoCloseDeadline(assignedAt: Date, days: number): Date {
  return new Date(startOfIstDay(assignedAt).getTime() + days * DAY_MS);
}

export async function runAutoClose(
  prisma: PrismaClient,
  notifier: Notifier,
  logger?: FastifyBaseLogger,
): Promise<{ closedCount: number; expiredCount: number; remindedCount: number; backup: BackupResult }> {
  const env = getEnv();
  // Backup slots first: a request moved to today's backup slot must not be closed below.
  const backup = await runBackupSlots(prisma, notifier, logger);
  // A request is due once its deadline has passed. With days = 2 that is anything assigned
  // before the start of yesterday (IST): assigned yesterday -> closes tonight at midnight.
  const cutoff = new Date(startOfIstDay(new Date()).getTime() - (env.AUTO_CLOSE_DAYS - 1) * DAY_MS);

  const staleRequests = await prisma.request.findMany({
    where: {
      status: 'ASSIGNED',
      assignedAt: { lt: cutoff },
    },
    include: { room: { select: { blockId: true } } },
  });

  let closedCount = 0;
  for (const req of staleRequests) {
    try {
      await transition(prisma, req.id, 'auto-close', { type: 'SYSTEM' });
      await notifier.notify('auto-close', {
        requestId: req.id,
        roomId: req.roomId,
        blockId: req.blockId ?? req.room?.blockId,
      });
      closedCount++;
    } catch (err) {
      logger?.warn({ err, requestId: req.id }, 'Auto-close skipped request');
    }
  }

  const now = new Date();
  const today = istDateKey(now);

  // Booked slots that were missed, with no backup slot left.
  const missedCount = await cancelMissed(prisma, notifier, logger);

  // Expire legacy slotless PENDING requests past the AUTO_CLOSE_DAYS cutoff.
  const pendingCandidates = await prisma.request.findMany({
    where: {
      status: 'PENDING',
      createdAt: { lt: cutoff },
      OR: [{ slotDate: null }, { slotDate: { lt: today } }],
    },
    include: { room: { select: { blockId: true } } },
  });
  let expiredCount = missedCount;
  for (const req of pendingCandidates) {
    try {
      await transition(prisma, req.id, 'expire', { type: 'SYSTEM' });
      await notifier.notify('expire', {
        requestId: req.id,
        roomId: req.roomId,
        blockId: req.blockId ?? req.room?.blockId,
      });
      expiredCount++;
    } catch (err) {
      logger?.warn({ err, requestId: req.id }, 'Expire skipped request');
    }
  }

  const remindedCount = (await remindWaiting(prisma, notifier, logger)) + (await remindSlots(prisma, notifier, logger));
  return { closedCount, expiredCount, remindedCount, backup };
}

/**
 * Cancels booked requests with no backup slot left: still unassigned when the slot starts, or
 * (after moving to the backup slot) still not cleaned when it ends.
 */
async function cancelMissed(prisma: PrismaClient, notifier: Notifier, logger?: FastifyBaseLogger): Promise<number> {
  const now = new Date();
  const open = await prisma.request.findMany({
    where: {
      status: { in: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'] },
      backupSlotDate: null,
      slotDate: { not: null, lte: istDateKey(now) },
      slotStart: { not: null },
    },
    include: { room: { select: { blockId: true } }, events: { select: { meta: true } } },
  });
  let count = 0;
  for (const req of open) {
    const pending = req.status === 'PENDING';
    const onBackup = req.events.some((e) => !!(e.meta as { movedToBackup?: string } | null)?.movedToBackup);
    const deadline = pending ? req.slotStart : onBackup ? req.slotEnd : null;
    if (!deadline || slotInstant(req.slotDate!, deadline) > now) continue;
    try {
      await transition(prisma, req.id, 'slot-missed', { type: 'SYSTEM' });
      await notifier.notify('expire', { requestId: req.id, roomId: req.roomId, blockId: req.blockId ?? req.room?.blockId });
      count++;
    } catch (err) {
      logger?.warn({ err, requestId: req.id }, 'Missed slot skipped request');
    }
  }
  return count;
}

/** Today's India date as the midnight-UTC Date that slot dates are stored as. */
export function istDateKey(now: Date): Date {
  return new Date(`${new Date(now.getTime() + IST_OFFSET_MS).toISOString().slice(0, 10)}T00:00:00.000Z`);
}

/** A slot time as a real instant: slot times are India times. */
const slotInstant = (slotDate: Date, time: string) => new Date(`${slotDate.toISOString().slice(0, 10)}T${time}:00+05:30`);

/** When a slot ends, as a real instant. */
export function slotEndInstant(slotDate: Date, slotEnd: string): Date {
  return new Date(`${slotDate.toISOString().slice(0, 10)}T${slotEnd}:00+05:30`);
}

export interface BackupResult {
  asked: number;
  moved: number;
  released: number;
}

/**
 * Requests holding a backup slot (the next day):
 * - Today's slot has ended and it is still Assigned: ask the student "was it cleaned?" (once).
 * - The backup day has started and it was never confirmed: move it to the backup slot, so the
 *   housekeeper comes again. A Done request (the supervisor marked it) just lets the backup go.
 */
export async function runBackupSlots(prisma: PrismaClient, notifier: Notifier, logger?: FastifyBaseLogger): Promise<BackupResult> {
  const now = new Date();
  const today = istDateKey(now);
  const result: BackupResult = { asked: 0, moved: 0, released: 0 };

  const due = await prisma.request.findMany({
    where: { backupSlotDate: { lte: today }, status: { in: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'] } },
    select: { id: true },
    take: 200,
  });
  // Nobody was assigned before the first slot started: it was missed, so don't wait for the backup day.
  const unassigned = await prisma.request.findMany({
    where: { status: 'PENDING', backupSlotDate: { gt: today }, slotDate: { lte: today }, slotStart: { not: null } },
    select: { id: true, slotDate: true, slotStart: true },
    take: 200,
  });
  due.push(...unassigned.filter((r) => slotInstant(r.slotDate!, r.slotStart!) <= now));
  for (const { id } of due) {
    try {
      const { request } = await moveToBackup(prisma, id, { type: 'SYSTEM' });
      await notifier.notify('moved-to-backup', {
        requestId: request.id,
        roomId: request.roomId,
        blockId: request.blockId ?? undefined,
        ...(request.closeReason === MOVED_REASON ? { reason: MOVED_REASON } : {}),
      });
      result.moved++;
    } catch (err) {
      logger?.warn({ err, requestId: id }, 'Backup move skipped request');
    }
  }

  const doneAndWaiting = await prisma.request.findMany({
    where: { backupSlotDate: { lte: today }, status: 'CLEANING_DONE' },
    select: { id: true },
    take: 200,
  });
  for (const { id } of doneAndWaiting) {
    try {
      await releaseBackup(prisma, id, { type: 'SYSTEM' });
      result.released++;
    } catch (err) {
      logger?.warn({ err, requestId: id }, 'Backup release skipped request');
    }
  }

  const waiting = await prisma.request.findMany({
    where: {
      backupSlotDate: { not: null },
      doneCheckAt: null,
      status: { in: ['ASSIGNED', 'CLEANING_PENDING'] },
      slotDate: { not: null, lte: today },
      slotEnd: { not: null },
    },
    select: { id: true, roomId: true, blockId: true, slotDate: true, slotEnd: true },
    take: 200,
  });
  for (const req of waiting) {
    if (slotEndInstant(req.slotDate!, req.slotEnd!) > now) continue;
    try {
      const claimed = await prisma.request.updateMany({ where: { id: req.id, doneCheckAt: null }, data: { doneCheckAt: now } });
      if (claimed.count === 0) continue;
      await notifier.notify('done-check', { requestId: req.id, roomId: req.roomId, blockId: req.blockId ?? undefined });
      result.asked++;
    } catch (err) {
      logger?.warn({ err, requestId: req.id }, 'Done check skipped request');
    }
  }
  return result;
}

/** A Pending request this old gets one reminder to the block's supervisors. */
export const REMIND_AFTER_HOURS = 3;

/** Reminders only go out 8 AM to 8 PM India time; a late-night request is reminded at 8 AM. */
export function isReminderHour(now: Date): boolean {
  const istHour = new Date(now.getTime() + IST_OFFSET_MS).getUTCHours();
  return istHour >= 8 && istHour < 20;
}

async function remindWaiting(prisma: PrismaClient, notifier: Notifier, logger?: FastifyBaseLogger): Promise<number> {
  const now = new Date();
  if (!isReminderHour(now)) return 0;
  const waiting = await prisma.request.findMany({
    where: { status: 'PENDING', remindedAt: null, createdAt: { lte: new Date(now.getTime() - REMIND_AFTER_HOURS * 60 * 60 * 1000) } },
    include: { room: { select: { blockId: true } } },
    take: 100,
  });
  let count = 0;
  for (const req of waiting) {
    try {
      // Mark first so two overlapping runs can't both remind.
      const claimed = await prisma.request.updateMany({ where: { id: req.id, remindedAt: null }, data: { remindedAt: now } });
      if (claimed.count === 0) continue;
      await notifier.notify('pending-reminder', {
        requestId: req.id,
        roomId: req.roomId,
        blockId: req.blockId ?? req.room?.blockId,
      });
      count++;
    } catch (err) {
      logger?.warn({ err, requestId: req.id }, 'Reminder skipped request');
    }
  }
  return count;
}

/** Students are reminded this long before their slot starts. */
export const SLOT_REMINDER_MINUTES = 60;

/** Tells a student their housekeeper comes soon, once per booked slot. */
export async function remindSlots(prisma: PrismaClient, notifier: Notifier, logger?: FastifyBaseLogger): Promise<number> {
  const now = new Date();
  const lead = SLOT_REMINDER_MINUTES * 60 * 1000;
  // Shortly before midnight the slot can be on the next day.
  const days = [istDateKey(now), istDateKey(new Date(now.getTime() + lead))];
  const assigned = await prisma.request.findMany({
    where: { status: 'ASSIGNED', slotDate: { in: days }, slotStart: { not: null }, createdById: { not: null } },
    select: { id: true, roomId: true, blockId: true, slotDate: true, slotStart: true, assignedAt: true },
  });
  let count = 0;
  for (const req of assigned) {
    const start = slotInstant(req.slotDate!, req.slotStart!).getTime();
    if (start <= now.getTime() || start - lead > now.getTime()) continue;
    // Assigned within the last hour: "Housekeeper assigned" has only just told them.
    if (req.assignedAt && req.assignedAt.getTime() > start - lead) continue;
    try {
      // The unique key makes sure two overlapping runs can't both remind.
      const claimed = await prisma.notificationLog.createMany({
        data: {
          requestId: req.id,
          event: 'slot-reminder',
          channel: 'PUSH',
          recipientHash: '',
          dedupeKey: `slot-reminder:${req.id}:${req.slotDate!.toISOString().slice(0, 10)}:${req.slotStart}`,
          status: 'SENT',
          sentAt: now,
        },
        skipDuplicates: true,
      });
      if (claimed.count === 0) continue;
      await notifier.notify('slot-reminder', { requestId: req.id, roomId: req.roomId, blockId: req.blockId ?? undefined });
      count++;
    } catch (err) {
      logger?.warn({ err, requestId: req.id }, 'Slot reminder skipped request');
    }
  }
  return count;
}

export function startAutoCloseJob(
  prisma: PrismaClient,
  notifier: Notifier,
  logger: FastifyBaseLogger,
): ScheduledTask {
  return cron.schedule('* * * * *', () => {
    void runAutoClose(prisma, notifier, logger).catch((err) => {
      logger.error({ err }, 'Auto-close job failed');
    });
  });
}
