import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { hashPassword } from '../src/lib/password.js';
import type { Notifier } from '../src/modules/notifications/notifier.js';

describe('Housekeeper (CLEANER) sign-in is switched off', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const notifier: Notifier = { async notify() {} };

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier, logger: false });
    await app.ready();
  });
  beforeEach(async () => {
    await resetDb(prisma);
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('refuses a cleaner account with the right password', async () => {
    await prisma.user.create({
      data: { role: 'CLEANER', name: 'Ramesh', username: 'cleanramesh', passwordHash: await hashPassword('RightPass123!'), isActive: true },
    });
    const res = await app.inject({ method: 'POST', url: '/auth/staff/login', payload: { username: 'cleanramesh', password: 'RightPass123!' } });
    expect(res.statusCode).toBe(401);
  });
});
