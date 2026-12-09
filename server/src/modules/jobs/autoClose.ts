import cron, { type ScheduledTask } from 'node-cron';
import type { PrismaClient } from '@prisma/client';
import type { FastifyBaseLogger } from 'fastify';
import { getEnv } from '../../config/env.js';
import { transition } from '../requests/stateMachine.js';
import type { Notifier } from '../notifications/notifier.js';

export async function runAutoClose(
  prisma: PrismaClient,
  notifier: Notifier,
  logger?: FastifyBaseLogger,
): Promise<{ closedCount: number }> {
  const env = getEnv();
  const cutoff = new Date(Date.now() - env.AUTO_CLOSE_HOURS * 60 * 60 * 1000);

  const staleRequests = await prisma.request.findMany({
    where: {
      status: 'ASSIGNED',
      assignedAt: { lte: cutoff },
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
