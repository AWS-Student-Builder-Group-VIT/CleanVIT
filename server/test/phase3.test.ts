import { Writable } from 'node:stream';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import {
  authHeadersForUser,
  createBlockAndRoom,
  createStudent,
  resetDb,
} from './helpers/factories.js';
import { buildApp, REDACT_PATHS } from '../src/app.js';
import { resetEnvCache } from '../src/config/env.js';
import type { VtopFetcher } from '../src/modules/profile-providers/vtopProvider.js';

describe('Phase 3: VTOP Link Scaffolding', () => {
  let prisma: PrismaClient;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
  });

  beforeEach(async () => {
    setupTestEnv();
    await resetDb(prisma);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('returns 404 when FEATURE_VTOP_LINK=false', async () => {
    const app: FastifyInstance = await buildApp({ prisma, logger: false });
    await app.ready();

    const student = await createStudent(prisma, { email: 'v1@vitstudent.ac.in' });
    const auth = await authHeadersForUser(prisma, student.id);

    const res = await app.inject({
      method: 'POST',
      url: '/me/link-vtop',
      headers: { authorization: auth.authorization },
      payload: { username: '24BCE0001', password: 'VtopSecretPassword123' },
    });
    expect(res.statusCode).toBe(404);
    await app.close();
  });

  it('throws 501 NOT_IMPLEMENTED with default stub when FEATURE_VTOP_LINK=true', async () => {
    process.env.FEATURE_VTOP_LINK = 'true';
    resetEnvCache();

    const app = await buildApp({ prisma, logger: false });
    await app.ready();

    const student = await createStudent(prisma, { email: 'v2@vitstudent.ac.in' });
    const auth = await authHeadersForUser(prisma, student.id);

    const res = await app.inject({
      method: 'POST',
      url: '/me/link-vtop',
      headers: { authorization: auth.authorization },
      payload: { username: '24BCE0001', password: 'VtopSecretPassword123' },
    });
    expect(res.statusCode).toBe(501);
    expect(res.json().error.code).toBe('NOT_IMPLEMENTED');
    await app.close();
  });

  it('links profile via mocked provider, enforces EMAIL_CONTAINS_REGNO, rate limits, and never logs password', async () => {
    process.env.FEATURE_VTOP_LINK = 'true';
    process.env.EMAIL_CONTAINS_REGNO = 'true';
    resetEnvCache();

    const logs: string[] = [];
    const stream = new Writable({
      write(chunk, _enc, cb) {
        logs.push(chunk.toString());
        cb();
      },
    });

    const mockVtop: VtopFetcher = async () => ({
      regNo: '24BCE1234',
      block: 'A',
      room: '101',
    });

    const app = await buildApp({
      prisma,
      vtopFetcher: mockVtop,
      logger: {
        level: 'info',
        redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
        stream,
      },
    });
    await app.ready();

    await createBlockAndRoom(prisma, 'A', '101');
    const mismatchStudent = await createStudent(prisma, {
      email: 'other.student@vitstudent.ac.in',
    });
    const matchStudent = await createStudent(prisma, {
      email: 'arjun.24bce1234@vitstudent.ac.in',
    });

    const mismatchAuth = await authHeadersForUser(prisma, mismatchStudent.id);
    const matchAuth = await authHeadersForUser(prisma, matchStudent.id);

    const secretPw = 'UltraSecretVtopPass99!';

    const mismatchRes = await app.inject({
      method: 'POST',
      url: '/me/link-vtop',
      headers: { authorization: mismatchAuth.authorization },
      payload: { username: '24BCE1234', password: secretPw },
    });
    expect(mismatchRes.statusCode).toBe(403);

    const matchRes = await app.inject({
      method: 'POST',
      url: '/me/link-vtop',
      headers: { authorization: matchAuth.authorization },
      payload: { username: '24BCE1234', password: secretPw },
    });
    expect(matchRes.statusCode).toBe(200);
    expect(matchRes.json().source).toBe('VTOP');
    expect(matchRes.json().status).toBe('VERIFIED');

    // Rate limit: 3 attempts/hour per user (matchStudent used 1; 2 more ok, 4th -> 429)
    await app.inject({
      method: 'POST',
      url: '/me/link-vtop',
      headers: { authorization: matchAuth.authorization },
      payload: { username: '24BCE1234', password: secretPw },
    });
    await app.inject({
      method: 'POST',
      url: '/me/link-vtop',
      headers: { authorization: matchAuth.authorization },
      payload: { username: '24BCE1234', password: secretPw },
    });
    const rateLimited = await app.inject({
      method: 'POST',
      url: '/me/link-vtop',
      headers: { authorization: matchAuth.authorization },
      payload: { username: '24BCE1234', password: secretPw },
    });
    expect(rateLimited.statusCode).toBe(429);

    expect(logs.join('\n')).not.toContain(secretPw);
    await app.close();
  });
});
