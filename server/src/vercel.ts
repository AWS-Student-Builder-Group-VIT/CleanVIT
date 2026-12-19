import type { IncomingMessage, ServerResponse } from 'node:http';
import type { FastifyInstance } from 'fastify';
import { buildApp } from './app.js';
import { getPrisma } from './lib/prisma.js';
import { PushNotifier } from './modules/notifications/push.js';
import { runAutoClose } from './modules/jobs/autoClose.js';

// Entry point when the server runs on Vercel (api/index.js re-exports this).
// On Render or Docker, src/server.ts starts a normal long-running server instead.
//
// Vercel keeps a warm copy of this function between requests, so the app is built
// once per copy and reused. There is no always-on process for the 15-minute
// auto-close timer, so it runs here instead: at most once every 15 minutes per
// copy, just before handling a request. It is a single quick query when nothing
// is overdue, and closing the same request twice is harmless (the second try is
// refused by the state machine and only logged).

const AUTO_CLOSE_EVERY_MS = 15 * 60 * 1000;

let appPromise: Promise<FastifyInstance> | null = null;
let lastAutoClose = 0;

function getApp(): Promise<FastifyInstance> {
  appPromise ??= buildApp({ prisma: getPrisma() })
    .then(async (app) => {
      await app.ready();
      return app;
    })
    .catch((err: unknown) => {
      appPromise = null; // let the next request try again
      throw err;
    });
  return appPromise;
}

async function autoCloseIfDue(app: FastifyInstance): Promise<void> {
  const now = Date.now();
  if (now - lastAutoClose < AUTO_CLOSE_EVERY_MS) return;
  lastAutoClose = now;
  try {
    const { closedCount, expiredCount, remindedCount, backup } = await runAutoClose(getPrisma(), new PushNotifier(getPrisma(), app.log), app.log);
    const backupCount = backup.asked + backup.moved + backup.released;
    if (closedCount + expiredCount + remindedCount + backupCount > 0) app.log.info({ closedCount, expiredCount, remindedCount, backup }, 'Request timers ran');
  } catch (err) {
    app.log.error({ err }, 'Auto-close failed');
  }
}

export default async function handler(req: IncomingMessage, res: ServerResponse): Promise<void> {
  const app = await getApp();
  await autoCloseIfDue(app);
  app.server.emit('request', req, res);
}
