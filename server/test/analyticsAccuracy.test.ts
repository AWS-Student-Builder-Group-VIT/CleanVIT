import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

const day = (n: number) => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

/**
 * Builds a known set of real records through the API, then checks the numbers
 * /supervisor/analytics reports against values worked out by hand.
 */
describe('Supervisor analytics match the database records', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let s1: string; // room A-418
  let s2: string; // room A-419
  let supA: string;
  let supB: string;
  let director: string;
  let blockA: string;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier: { notify: async () => {} }, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    const { block, room } = await createBlockAndRoom(prisma, 'A', '418');
    blockA = block.id;
    await prisma.room.update({ where: { id: room.id }, data: { floor: 4 } });
    const room419 = await prisma.room.create({ data: { blockId: block.id, number: '419', floor: 4 } });
    const other = await createBlockAndRoom(prisma, 'B', '101');
    const u1 = await createStudent(prisma, { email: 'acc.one2026@vitstudent.ac.in', roomId: room.id });
    const u2 = await createStudent(prisma, { email: 'acc.two2026@vitstudent.ac.in', roomId: room419.id });
    s1 = (await authHeadersForUser(prisma, u1.id)).authorization;
    s2 = (await authHeadersForUser(prisma, u2.id)).authorization;
    supA = (await authHeadersForUser(prisma, (await createStaff(prisma, { role: 'SUPERVISOR', username: 'accsupa', blockId: block.id })).id)).authorization;
    supB = (await authHeadersForUser(prisma, (await createStaff(prisma, { role: 'SUPERVISOR', username: 'accsupb', blockId: other.block.id })).id)).authorization;
    director = (await authHeadersForUser(prisma, (await createStaff(prisma, { role: 'SUPERADMIN', username: 'accdir' })).id)).authorization;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const book = async (auth: string, backup = false) => {
    const res = await app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: auth },
      payload: {
        serviceType: 'ROOM_CLEANING',
        floor: 4,
        slotDate: day(1),
        slotStart: '10:00',
        slotEnd: '10:15',
        ...(backup ? { backupSlotDate: day(2), backupSlotStart: '14:00', backupSlotEnd: '14:15' } : {}),
        note: 'Cleaning: Full room',
      },
    });
    expect(res.statusCode).toBe(201);
    return res.json().id as string;
  };
  const sup = (id: string, action: string, payload: object = {}) =>
    app.inject({ method: 'POST', url: `/supervisor/requests/${id}/${action}`, headers: { authorization: supA }, payload });
  const stu = (auth: string, id: string, action: string, payload: object = {}) =>
    app.inject({ method: 'POST', url: `/requests/${id}/${action}`, headers: { authorization: auth }, payload });
  const ramesh = { workerName: 'Ramesh Kumar', workerEmpId: 'HK-0421' };
  const suresh = { workerName: 'Suresh Patil', workerEmpId: 'HK-0533' };

  async function seed() {
    // r1 (418): Ramesh, handed over to Suresh, supervisor marks it done.
    const r1 = await book(s1);
    await sup(r1, 'assign', ramesh);
    await sup(r1, 'reassign', suresh);
    expect((await sup(r1, 'complete')).statusCode).toBe(200);
    // r2 (418): Ramesh couldn't clean it.
    const r2 = await book(s1);
    await sup(r2, 'assign', ramesh);
    expect((await sup(r2, 'could-not-complete', { reason: 'Room locked' })).statusCode).toBe(200);
    // r4 (418): Suresh assigned, the student cancels.
    const r4 = await book(s1);
    await sup(r4, 'assign', suresh);
    expect((await stu(s1, r4, 'cancel', { reason: 'Going home' })).statusCode).toBe(200);
    // r6 (418): Ramesh assigned, the student can't make today: back to Pending, nobody on it.
    const r6 = await book(s1, true);
    await sup(r6, 'assign', ramesh);
    await prisma.request.update({ where: { id: r6 }, data: { slotDate: new Date(`${day(0)}T00:00:00.000Z`) } });
    expect((await stu(s1, r6, 'skip-today', { reason: 'Lab' })).statusCode).toBe(200);
    // r3 (419): never assigned.
    await book(s2);
  }

  const analytics = async (auth: string, query = 'days=1') =>
    app.inject({ method: 'GET', url: `/supervisor/analytics?${query}`, headers: { authorization: auth } });

  it('overview, rooms and workers add up', async () => {
    await seed();
    const res = await analytics(supA);
    expect(res.statusCode).toBe(200);
    const a = res.json();

    expect(a.overview).toMatchObject({
      totalRequests: 5,
      completed: 1,
      failed: 1,
      cancelled: 1,
      pending: 2,
      inProgress: 0,
      unassigned: 2, // r3, and r6 which went back to Pending
      eligible: 4,
      completionRate: 25, // 1 of 4 not cancelled
      assignmentRate: 75, // r1, r2, r6 had someone sent
      reassignmentRate: 33.33, // only r1 was handed over
    });

    const room = (n: string) => a.byRoom.find((r: { roomNumber: string }) => r.roomNumber === n);
    expect(room('418')).toMatchObject({ total: 4, completed: 1, failed: 1, cancelled: 1, pending: 1, completionRate: 33.33 });
    expect(room('419')).toMatchObject({ total: 1, pending: 1, completed: 0 });

    const worker = (k: string) => a.byWorker.find((w: { workerKey: string }) => w.workerKey === k);
    expect(worker('HK-0421')).toMatchObject({
      workerName: 'Ramesh Kumar', assigned: 3, reassignedOut: 1, reassignedIn: 0, completed: 0, failed: 1, cancelled: 1, pending: 0, workloadPct: 50,
    });
    expect(worker('HK-0533')).toMatchObject({
      workerName: 'Suresh Patil', assigned: 2, reassignedOut: 0, reassignedIn: 1, completed: 1, cancelled: 1, failed: 0, completionRate: 100, workloadPct: 50,
    });

    // Every history row is listed, and the previous worker on r1 is kept.
    expect(a.assignmentHistory).toHaveLength(5);
    expect(a.assignmentHistory.filter((h: { status: string }) => h.status === 'ACTIVE')).toHaveLength(0);
  });

  it('a supervisor sees only their block; the Superadmin sees all or one block', async () => {
    await seed();
    expect((await analytics(supB)).json().overview.totalRequests).toBe(0);
    expect((await analytics(director)).json().overview.totalRequests).toBe(5);
    expect((await analytics(director, `days=1&blockId=${blockA}`)).json().overview.totalRequests).toBe(5);
    // A supervisor can't widen the scope by passing another block.
    const other = await prisma.block.findFirstOrThrow({ where: { name: 'B' } });
    expect((await analytics(supA, `days=1&blockId=${other.id}`)).json().overview.totalRequests).toBe(5);
    expect([403, 404]).toContain((await analytics(s1)).statusCode); // students are refused
  });

  it('a custom date range uses India days', async () => {
    await seed();
    expect((await analytics(supA, `from=${day(0)}&to=${day(0)}`)).json().overview.totalRequests).toBe(5);
    expect((await analytics(supA, `from=${day(-3)}&to=${day(-1)}`)).json().overview.totalRequests).toBe(0);
  });

  it('the Excel request list covers the same range as the dashboard', async () => {
    await seed();
    // One request from 10 days ago: inside a custom 2-week range, outside "last 7 days".
    const old = await prisma.request.findFirstOrThrow({ where: { status: 'CANCELLED' } });
    await prisma.request.update({ where: { id: old.id }, data: { createdAt: new Date(Date.now() - 10 * 86_400_000) } });
    const report = (q: string) =>
      app.inject({ method: 'GET', url: `/supervisor/report?${q}`, headers: { authorization: supA } }).then((r) => r.json());
    for (const q of [`from=${day(-13)}&to=${day(0)}`, 'days=7', 'days=30']) {
      const dash = (await analytics(supA, q)).json().overview.totalRequests;
      expect((await report(q)).items).toHaveLength(dash);
    }
    expect((await report(`from=${day(-13)}&to=${day(0)}`)).items).toHaveLength(5);
    expect((await report('days=7')).items).toHaveLength(4);
  });
});
