import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { buildApp } from '../src/app.js';
import { blindIndex, encrypt } from '../src/lib/crypto.js';
import { hashPassword } from '../src/lib/password.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { setupTestEnv } from './helpers/testEnv.js';

const PASSWORD = 'a-long-test-password';

describe('One Google sign-in for everyone', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;

  const google = (idToken: string) => app.inject({ method: 'POST', url: '/auth/google', payload: { idToken, client: 'web' } });
  const cookieOf = (res: Awaited<ReturnType<typeof google>>) => ({ cookie: `cleanvit_session=${res.cookies.find((c) => c.name === 'cleanvit_session')!.value}` });
  const me = (headers: Record<string, string>) => app.inject({ method: 'GET', url: '/me', headers });
  const withEmail = (id: string, email: string, more: object = {}) =>
    prisma.user.update({ where: { id }, data: { emailEnc: encrypt(email), emailHash: blindIndex(email), ...more } });

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, googleVerifier: async (idToken) => ({ email: idToken, name: 'Someone', emailVerified: true }), logger: false });
    await app.ready();
  });
  beforeEach(() => resetDb(prisma));
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('opens each account as what it is, whatever the email looks like', async () => {
    const { block } = await createBlockAndRoom(prisma, 'A', '201');
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id });
    const boss = await createStaff(prisma, { role: 'SUPERADMIN', username: 'boss' });
    await withEmail(sup.id, 'ravi@gmail.com');
    await withEmail(boss.id, 'warden@vit.ac.in');

    for (const [email, role] of [['ravi@gmail.com', 'SUPERVISOR'], ['warden@vit.ac.in', 'SUPERADMIN'], ['new.kid2026@vitstudent.ac.in', 'STUDENT']] as const) {
      const res = await google(email);
      expect(res.statusCode).toBe(200);
      expect(res.json().user.role).toBe(role);
      expect((await me(cookieOf(res))).json().role).toBe(role);
    }
  });

  it('turns away emails nobody added, and makes no account for them', async () => {
    for (const email of ['stranger@gmail.com', 'teacher@vit.ac.in', 'x@vitstudent.ac.in.evil.com', 'x@notvitstudent.ac.in']) {
      const res = await google(email);
      expect(res.statusCode).toBe(403);
      expect(res.json().error.code).toBe('DOMAIN_NOT_ALLOWED');
      expect(res.cookies).toHaveLength(0);
    }
    expect(await prisma.user.count()).toBe(0);
  });

  it('refuses housekeepers and accounts that are turned off', async () => {
    const cleaner = await createStaff(prisma, { role: 'CLEANER', username: 'EMP1' });
    const off = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supB', isActive: false });
    await withEmail(cleaner.id, 'cleaner@vitstudent.ac.in');
    await withEmail(off.id, 'off@gmail.com');
    expect((await google('cleaner@vitstudent.ac.in')).statusCode).toBe(403);
    expect((await google('off@gmail.com')).statusCode).toBe(403);
  });

  it('needs no password from a new supervisor, and ends the temporary one', async () => {
    const { block } = await createBlockAndRoom(prisma, 'A', '201');
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id });
    await withEmail(sup.id, 'ravi@gmail.com', { mustChangePassword: true, passwordHash: await hashPassword(PASSWORD) });
    const res = await google('ravi@gmail.com');
    const mine = await me(cookieOf(res));
    expect(mine.statusCode).toBe(200);
    // Google only from now on, so the app hides "Change password".
    expect(mine.json().hasPassword).toBe(false);
    const old = await app.inject({ method: 'POST', url: '/auth/staff/login', payload: { username: 'supA', password: PASSWORD } });
    expect(old.statusCode).toBe(401);
  });

  it('says when an account has a password, without showing it', async () => {
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supB' });
    await prisma.user.update({ where: { id: sup.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
    const res = await me({ authorization: (await authHeadersForUser(prisma, sup.id)).authorization });
    expect(res.json().hasPassword).toBe(true);
    expect(res.body).not.toContain('passwordHash');
  });

  it('signs a supervisor out when their email is changed, but not when it stays the same', async () => {
    const { block } = await createBlockAndRoom(prisma, 'A', '201');
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id });
    const boss = await createStaff(prisma, { role: 'SUPERADMIN', username: 'boss' });
    await withEmail(sup.id, 'ravi@gmail.com');
    const headers = await authHeadersForUser(prisma, boss.id);
    const theirs = cookieOf(await google('ravi@gmail.com'));
    const change = (email: string) => app.inject({ method: 'PATCH', url: `/superadmin/supervisors/${sup.id}`, headers, payload: { email } });
    expect((await change('Ravi@gmail.com')).statusCode).toBe(200);
    expect((await me(theirs)).statusCode).toBe(200);
    expect((await change('mani@gmail.com')).statusCode).toBe(200);
    expect((await me(theirs)).statusCode).toBe(401);
    expect((await google('ravi@gmail.com')).statusCode).toBe(403);
    expect((await google('mani@gmail.com')).json().user.role).toBe('SUPERVISOR');
  });

  it('lets only the Superadmin connect their own Google account, with their password', async () => {
    const boss = await createStaff(prisma, { role: 'SUPERADMIN', username: 'boss' });
    await prisma.user.update({ where: { id: boss.id }, data: { passwordHash: await hashPassword(PASSWORD) } });
    const student = await createStudent(prisma, { email: 'kid2026@vitstudent.ac.in' });
    const headers = await authHeadersForUser(prisma, boss.id);
    const link = (idToken: string, password = PASSWORD, h = headers) => app.inject({ method: 'POST', url: '/auth/google/link', headers: h, payload: { idToken, password } });

    expect((await link('boss@gmail.com', 'wrong')).statusCode).toBe(400);
    expect((await link('kid2026@vitstudent.ac.in')).statusCode).toBe(409);
    expect((await link('boss@gmail.com', PASSWORD, await authHeadersForUser(prisma, student.id))).statusCode).toBeGreaterThanOrEqual(403);
    expect((await google('boss@gmail.com')).statusCode).toBe(403);

    expect((await link('boss@gmail.com')).json()).toEqual({ email: 'boss@gmail.com' });
    expect((await app.inject({ method: 'GET', url: '/auth/google/link', headers })).json()).toEqual({ email: 'boss@gmail.com' });
    expect((await google('boss@gmail.com')).json().user.role).toBe('SUPERADMIN');
  });
});
