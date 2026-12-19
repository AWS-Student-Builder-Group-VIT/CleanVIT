import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import { setupTestEnv } from './helpers/testEnv.js';
import { resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import type { Notifier } from '../src/modules/notifications/notifier.js';

describe('First MH Director account from env', () => {
  let prisma: PrismaClient;
  const notifier: Notifier = { async notify() {} };

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
  });
  afterEach(() => {
    delete process.env.SUPERADMIN_USERNAME;
    delete process.env.SUPERADMIN_INITIAL_PASSWORD;
    resetEnvCache();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const start = async () => {
    const app = await buildApp({ prisma, notifier, logger: false });
    await app.ready();
    return app;
  };

  it('creates it once on start, and it must change its password', async () => {
    process.env.SUPERADMIN_USERNAME = 'mhdirector';
    process.env.SUPERADMIN_INITIAL_PASSWORD = 'FirstStartPass123!';
    resetEnvCache();

    const app = await start();
    const users = await prisma.user.findMany({ where: { role: 'SUPERADMIN' } });
    expect(users).toHaveLength(1);
    expect(users[0]).toMatchObject({ username: 'mhdirector', name: 'MH Director', mustChangePassword: true, isActive: true });

    const login = await app.inject({ method: 'POST', url: '/auth/staff/login', payload: { username: 'mhdirector', password: 'FirstStartPass123!', portal: 'director' } });
    expect(login.statusCode).toBe(200);
    await app.close();

    // A second start (another warm copy, or a redeploy) doesn't add another.
    const again = await start();
    expect(await prisma.user.count({ where: { role: 'SUPERADMIN' } })).toBe(1);
    await again.close();
  });

  it('does nothing when the settings are not there', async () => {
    const app = await start();
    expect(await prisma.user.count({ where: { role: 'SUPERADMIN' } })).toBe(0);
    await app.close();
  });
});
