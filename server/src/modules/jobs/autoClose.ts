import cron, { type ScheduledTask } from 'node-cron';
import type { PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { getEnv } from '../../config/env.js';
import { transition } from '../requests/stateMachine.js';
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
): Promise<{ closedCount: number }> {
  const env = getEnv();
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
        blockId: req.room.blockId,
      });
      closedCount++;
    } catch (err) {
      logger?.warn({ err, requestId: req.id }, 'Auto-close skipped request');
    }
  }

  return { closedCount };
}

export function startAutoCloseJob(
  prisma: PrismaClient,
  notifier: Notifier,
  logger: FastifyBaseLogger,
): ScheduledTask {
  return cron.schedule('*/15 * * * *', () => {
    void runAutoClose(prisma, notifier, logger).catch((err) => {
      logger.error({ err }, 'Auto-close job failed');
    });
  });
}
