import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, type Prisma } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

const DAY = '2026-12-30';

describe('What the supervisor pages rely on', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let sup: string;
  let studentAuth: string;
  let a: Awaited<ReturnType<typeof createBlockAndRoom>>;
  let student: Awaited<ReturnType<typeof createStudent>>;

  const auth = async (id: string) => (await authHeadersForUser(prisma, id)).authorization;
  const send = (method: 'GET' | 'POST', url: string, payload?: object, authorization = sup) =>
    app.inject({ method, url, headers: { authorization }, ...(payload ? { payload } : {}) });
  const make = (data: Partial<Prisma.RequestUncheckedCreateInput> = {}) =>
    prisma.request.create({ data: { roomId: a.room.id, blockId: a.block.id, createdById: student.id, status: 'CLEANING_DONE', ...data } });
  const list = async (query = '') => (await send('GET', `/supervisor/requests?pageSize=100${query}`)).json();

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    app = await buildApp({ prisma, notifier: { async notify() {} }, logger: false });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    a = await createBlockAndRoom(prisma, 'MH A', '201');
    student = await createStudent(prisma, { email: 'one@vitstudent.ac.in', roomId: a.room.id });
    studentAuth = await auth(student.id);
    sup = await auth((await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: a.block.id })).id);
  });

  it('marks requests with an unhappy message, and counts messages', async () => {
    const [bad, good, quiet] = [await make(), await make(), await make()];
    const say = (requestId: string, body: string, sentiment: 'GOOD' | 'BAD' | null) =>
      prisma.feedback.create({ data: { requestId, authorId: student.id, authorRole: 'STUDENT', body, sentiment } });
    await say(bad.id, 'Still dirty', 'BAD');
    await say(bad.id, 'Thanks for coming back', 'GOOD');
    await say(good.id, 'Great', 'GOOD');
    const { items } = await list();
    const of = (id: string) => items.find((r: { id: string }) => r.id === id);
    expect(of(bad.id)).toMatchObject({ badFeedback: true, feedbackCount: 2 });
    expect(of(good.id)).toMatchObject({ badFeedback: false, feedbackCount: 1 });
    expect(of(quiet.id)).toMatchObject({ badFeedback: false, feedbackCount: 0 });
    expect(of(bad.id)).not.toHaveProperty('feedback');
    expect((await send('GET', `/supervisor/requests/${bad.id}`)).json()).toMatchObject({ badFeedback: true, feedbackCount: 2 });
  });

  it('never tells the student how their message was marked', async () => {
    const r = await make();
    await prisma.feedback.create({ data: { requestId: r.id, authorId: student.id, authorRole: 'STUDENT', body: 'Still dirty', sentiment: 'BAD' } });
    for (const url of ['/requests', `/requests/${r.id}`]) {
      const res = await send('GET', url, undefined, studentAuth);
      expect(res.statusCode, url).toBe(200);
      expect(res.body).not.toContain('badFeedback');
      expect(res.body).not.toContain('BAD');
    }
  });

  it('says which requests repeat an earlier one', async () => {
    const first = await make({ status: 'REPORTED_UNCLEANED' });
    const again = await make({ status: 'PENDING', parentRequestId: first.id });
    const { items } = await list();
    expect(items.map((r: { id: string; parentRequestId: string | null }) => [r.id, r.parentRequestId])).toEqual([[again.id, first.id], [first.id, null]]);
  });

  it('finds one day, one room and older pages, only in the supervisor’s own block', async () => {
    const other = await createBlockAndRoom(prisma, 'MH B', '201');
    const theirs = await createStudent(prisma, { email: 'two@vitstudent.ac.in', roomId: other.room.id });
    const slot = { slotDate: new Date(`${DAY}T00:00:00.000Z`), slotStart: '10:00', slotEnd: '10:15' };
    const mine = await make(slot);
    await make();
    await prisma.request.create({ data: { roomId: other.room.id, blockId: other.block.id, createdById: theirs.id, status: 'CLEANING_DONE', ...slot } });
    expect((await list(`&slotDate=${DAY}`)).items.map((r: { id: string }) => r.id)).toEqual([mine.id]);
    expect(await list('&q=201')).toMatchObject({ total: 2 });
    expect(await list('&q=999')).toMatchObject({ total: 0 });
    const second = (await send('GET', '/supervisor/requests?pageSize=1&page=2')).json();
    expect(second).toMatchObject({ total: 2, page: 2 });
    expect(second.items).toHaveLength(1);
  });

  it('changes the housekeeper even after the slot started, but not once it is closed', async () => {
    const past = { slotDate: new Date(Date.now() - 86_400_000), slotStart: '10:00', slotEnd: '10:15' };
    const open = await make({ status: 'ASSIGNED', workerName: 'Ramesh Kumar', workerEmpId: 'HK-1', ...past });
    const changed = await send('POST', `/supervisor/requests/${open.id}/reassign`, { workerName: 'Suresh Babu', workerEmpId: 'HK-2' });
    expect(changed.statusCode, changed.body).toBe(200);
    expect(changed.json()).toMatchObject({ status: 'ASSIGNED', workerName: 'Suresh Babu', workerEmpId: 'HK-2' });
    const alerts = await send('GET', '/me/alerts', undefined, studentAuth);
    expect(alerts.statusCode, alerts.body).toBe(200);
    expect(alerts.body).toContain('reassigned');
    const closed = await make();
    expect((await send('POST', `/supervisor/requests/${closed.id}/reassign`, { workerName: 'Suresh Babu', workerEmpId: 'HK-2' })).statusCode).toBe(409);
  });
});
