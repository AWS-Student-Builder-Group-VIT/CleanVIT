import 'dotenv/config';
import { getEnv } from './config/env.js';
import { buildApp } from './app.js';
import { disconnectPrisma, getPrisma } from './lib/prisma.js';
import { ConsoleNotifier } from './modules/notifications/notifier.js';
import { startAutoCloseJob } from './modules/jobs/autoClose.js';

async function main(): Promise<void> {
  const env = getEnv();
  const prisma = getPrisma();
  const app = await buildApp({ prisma });
  const notifier = new ConsoleNotifier(app.log);
  const autoCloseTask = startAutoCloseJob(prisma, notifier, app.log);

  const shutdown = async (signal: string) => {
    app.log.info({ signal }, 'Shutting down');
    autoCloseTask.stop();
    await app.close();
    await disconnectPrisma();
    process.exit(0);
  };

  process.on('SIGINT', () => void shutdown('SIGINT'));
  process.on('SIGTERM', () => void shutdown('SIGTERM'));

  await app.listen({ port: env.PORT, host: env.HOST });
}

main().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
