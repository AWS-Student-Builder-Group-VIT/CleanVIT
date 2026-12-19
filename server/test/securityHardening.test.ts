import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

const istDay = (offsetDays: number) => new Date(Date.now() + 5.5 * 3_600_000 + offsetDays * 86_400_000).toISOString().slice(0, 10);

describe('Security hardening', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier: { notify: async () => {} }, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('does not auto-approve a student into a room someone already lives in, or after a rejection', async () => {
    const { room: taken } = await createBlockAndRoom(prisma, 'A', '101');
    const { room: empty } = await createBlockAndRoom(prisma, 'A', '102');
    await createStudent(prisma, { email: 'owner2026@vitstudent.ac.in', roomId: taken.id });
    const intruder = await createStudent(prisma, { email: 'intruder2026@vitstudent.ac.in' });
    const auth = (await authHeadersForUser(prisma, intruder.id)).authorization;

    const put = (roomId: string) => app.inject({ method: 'PUT', url: '/me/profile', headers: { authorization: auth }, payload: { roomId } });

    const intoTaken = await put(taken.id);
    expect(intoTaken.statusCode).toBe(200);
    expect(intoTaken.json().status).toBe('PENDING_APPROVAL');

    // A supervisor says no: resubmitting must not slip through automatically.
    await prisma.studentProfile.update({ where: { userId: intruder.id }, data: { status: 'REJECTED' } });
    expect((await put(empty.id)).json().status).toBe('PENDING_APPROVAL');

    // A brand-new student choosing an empty room is still approved straight away.
    const fresh = await createStudent(prisma, { email: 'fresh2026@vitstudent.ac.in' });
    const freshAuth = (await authHeadersForUser(prisma, fresh.id)).authorization;
    const { room: other } = await createBlockAndRoom(prisma, 'A', '103');
    const ok = await app.inject({ method: 'PUT', url: '/me/profile', headers: { authorization: freshAuth }, payload: { roomId: other.id } });
    expect(ok.json().status).toBe('VERIFIED');
  });

  it('only books real slots, sent together, from today up to a week ahead', async () => {
    const { room } = await createBlockAndRoom(prisma, 'A', '418');
    await prisma.room.update({ where: { id: room.id }, data: { floor: 4 } });
    const student = await createStudent(prisma, { email: 'slots2026@vitstudent.ac.in', roomId: room.id });
    const auth = (await authHeadersForUser(prisma, student.id)).authorization;
    const book = (payload: Record<string, unknown>) =>
      app.inject({ method: 'POST', url: '/requests', headers: { authorization: auth }, payload: { serviceType: 'ROOM_CLEANING', note: 'Cleaning: test', ...payload } });

    const startOnly = await book({ slotStart: '10:00' });
    expect(startOnly.statusCode).toBe(400);
    expect(startOnly.json().error.code).toBe('INVALID_SLOT');
    expect((await book({ slotDate: istDay(1), slotStart: '10:01', slotEnd: '10:31' })).json().error.code).toBe('INVALID_SLOT');
    expect((await book({ slotDate: istDay(-1), slotStart: '10:00', slotEnd: '10:30' })).json().error.code).toBe('INVALID_SLOT');
    expect((await book({ slotDate: istDay(30), slotStart: '10:00', slotEnd: '10:30' })).json().error.code).toBe('INVALID_SLOT');

    const good = await book({ slotDate: istDay(1), slotStart: '10:00', slotEnd: '10:30', floor: 9 });
    expect(good.statusCode).toBe(201);
    // The floor the app sent is ignored for room cleaning: the room's own floor (4) is used.
    expect(good.json().floor).toBe(4);
  });

  it('only saves real browser push services, and at most 5 phones per account', async () => {
    const { room } = await createBlockAndRoom(prisma, 'A', '201');
    const student = await createStudent(prisma, { email: 'push2026@vitstudent.ac.in', roomId: room.id });
    const auth = (await authHeadersForUser(prisma, student.id)).authorization;
    const sub = (endpoint: string) =>
      app.inject({ method: 'POST', url: '/push/subscriptions', headers: { authorization: auth }, payload: { endpoint, keys: { p256dh: 'k', auth: 'a' } } });

    expect((await sub('https://10.0.0.5/internal')).statusCode).toBe(400);
    expect((await sub('http://fcm.googleapis.com/fcm/send/x')).statusCode).toBe(400);
    expect((await sub('https://fcm.googleapis.com.evil.com/x')).statusCode).toBe(400);
    for (let i = 0; i < 7; i++) expect((await sub(`https://fcm.googleapis.com/fcm/send/phone${i}`)).statusCode).toBe(204);
    expect(await prisma.pushSubscription.count({ where: { userId: student.id } })).toBe(5);
  });

  it('counts every wrong password even when they arrive at the same moment', async () => {
    await createStaff(prisma, { role: 'SUPERVISOR', username: 'locktest', password: 'RightPassword123!' });
    await Promise.all(
      Array.from({ length: 10 }, () =>
        app.inject({ method: 'POST', url: '/auth/staff/login', payload: { username: 'locktest', password: 'wrong-password' } }),
      ),
    );
    const user = await prisma.user.findUnique({ where: { username: 'locktest' } });
    expect(user?.lockedUntil).not.toBeNull();
  });

  it('a Director cannot switch off their own account', async () => {
    const director = await createStaff(prisma, { role: 'SUPERADMIN', username: 'mhd' });
    const auth = (await authHeadersForUser(prisma, director.id)).authorization;
    const res = await app.inject({ method: 'PATCH', url: `/admin/users/${director.id}/active`, headers: { authorization: auth }, payload: { isActive: false } });
    expect(res.statusCode).toBe(400);
    expect(res.json().error.code).toBe('CANNOT_CHANGE_SELF');
  });

  it('supervisor list: waiting requests first (oldest first), then the rest (newest first), paged in the database', async () => {
    const { block } = await createBlockAndRoom(prisma, 'A', '301');
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id });
    const auth = (await authHeadersForUser(prisma, sup.id)).authorization;
    const maker = await createStudent(prisma, { email: 'maker2026@vitstudent.ac.in' });
    const t0 = Date.now() - 10 * 3_600_000;
    const rows = [
      { status: 'ASSIGNED', h: 1 },
      { status: 'PENDING', h: 2 },
      { status: 'CLEANING_DONE', h: 3 },
      { status: 'PENDING', h: 4 },
      { status: 'ASSIGNED', h: 5 },
    ] as const;
    const ids: Record<number, string> = {};
    for (const r of rows) {
      const created = await prisma.request.create({
        data: { blockId: block.id, createdById: maker.id, serviceType: 'CORRIDOR_CLEANING', floor: 3, status: r.status, createdAt: new Date(t0 + r.h * 3_600_000) },
      });
      ids[r.h] = created.id;
    }
    const page = async (n: number) =>
      (await app.inject({ method: 'GET', url: `/supervisor/requests?page=${n}&pageSize=2`, headers: { authorization: auth } })).json();

    const p1 = await page(1);
    expect(p1.total).toBe(5);
    expect(p1.items.map((i: { id: string }) => i.id)).toEqual([ids[2], ids[4]]);
    expect((await page(2)).items.map((i: { id: string }) => i.id)).toEqual([ids[5], ids[3]]);
    expect((await page(3)).items.map((i: { id: string }) => i.id)).toEqual([ids[1]]);
  });
  it('too many calls from one address get 429 (not a 500); signed-in students sharing that address are counted separately', async () => {
    const hit = (ip: string, authorization?: string) =>
      app.inject({ method: 'GET', url: '/me', headers: { 'x-forwarded-for': ip, ...(authorization ? { authorization } : {}) } });
    const codes: number[] = [];
    for (let i = 0; i < 103; i++) codes.push((await hit('198.51.100.1')).statusCode);
    expect(codes.filter((c) => c === 429).length).toBe(3);
    expect(codes).not.toContain(500);
    expect((await hit('198.51.100.1')).json().error.code).toBe('RATE_LIMITED');

    // Two students on the same hostel Wi-Fi address: each has their own allowance.
    const { room } = await createBlockAndRoom(prisma, 'A', '501');
    const a = await createStudent(prisma, { email: 'wifi.a2026@vitstudent.ac.in', roomId: room.id });
    const b = await createStudent(prisma, { email: 'wifi.b2026@vitstudent.ac.in' });
    const authA = (await authHeadersForUser(prisma, a.id)).authorization;
    const authB = (await authHeadersForUser(prisma, b.id)).authorization;
    for (let i = 0; i < 60; i++) {
      expect((await hit('198.51.100.9', authA)).statusCode).toBe(200);
      expect((await hit('198.51.100.9', authB)).statusCode).toBe(200);
    }
  });
});
