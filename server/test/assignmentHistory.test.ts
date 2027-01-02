import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

const day = (n: number) => new Date(Date.now() + 5.5 * 3_600_000 + n * 86_400_000).toISOString().slice(0, 10);

describe('Assignment history: every assignment recorded, one active at a time', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let studentAuth: string;
  let supervisorAuth: string;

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
    await prisma.room.update({ where: { id: room.id }, data: { floor: 4 } });
    const student = await createStudent(prisma, { email: 'history.test2026@vitstudent.ac.in', roomId: room.id });
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'suphist', blockId: block.id });
    studentAuth = (await authHeadersForUser(prisma, student.id)).authorization;
    supervisorAuth = (await authHeadersForUser(prisma, sup.id)).authorization;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const book = (withBackup = false) =>
    app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: studentAuth },
      payload: {
        serviceType: 'ROOM_CLEANING',
        floor: 4,
        slotDate: day(1),
        slotStart: '10:00',
        slotEnd: '10:15',
        ...(withBackup ? { backupSlotDate: day(2), backupSlotStart: '14:00', backupSlotEnd: '14:15' } : {}),
        note: 'Cleaning: Full room',
      },
    });
  const sup = (id: string, action: string, payload: object = {}) =>
    app.inject({ method: 'POST', url: `/supervisor/requests/${id}/${action}`, headers: { authorization: supervisorAuth }, payload });
  const student = (id: string, action: string, payload: object = {}) =>
    app.inject({ method: 'POST', url: `/requests/${id}/${action}`, headers: { authorization: studentAuth }, payload });
  const history = (requestId: string) =>
    prisma.assignmentHistory.findMany({ where: { requestId }, orderBy: { assignedAt: 'asc' } });
  // Puts the booked slot on another day: it can only be marked done, or reported, once it has started.
  const moveSlot = (id: string, offset: number) =>
    prisma.request.update({ where: { id }, data: { slotDate: new Date(`${day(offset)}T00:00:00.000Z`) } });
  const ramesh = { workerName: 'Ramesh Kumar', workerEmpId: 'HK-0421' };
  const suresh = { workerName: 'Suresh Patil', workerEmpId: 'HK-0533' };

  it('assign, reassign, supervisor complete: the first worker is kept as REASSIGNED', async () => {
    const id = (await book()).json().id;
    expect((await sup(id, 'assign', ramesh)).statusCode).toBe(200);
    let h = await history(id);
    expect(h).toHaveLength(1);
    expect(h[0]).toMatchObject({ workerKey: 'HK-0421', workerName: 'Ramesh Kumar', status: 'ACTIVE', endedAt: null });

    expect((await sup(id, 'reassign', suresh)).statusCode).toBe(200);
    h = await history(id);
    expect(h.map((x) => [x.workerName, x.status])).toEqual([['Ramesh Kumar', 'REASSIGNED'], ['Suresh Patil', 'ACTIVE']]);
    expect(h[0].endedAt).not.toBeNull();

    await moveSlot(id, -1);
    expect((await sup(id, 'complete')).statusCode).toBe(200);
    h = await history(id);
    expect(h.map((x) => x.status)).toEqual(['REASSIGNED', 'COMPLETED']);
    expect(h[1].endedAt).not.toBeNull();
  });

  it('student confirms: the active assignment is COMPLETED', async () => {
    const id = (await book()).json().id;
    await sup(id, 'assign', ramesh);
    await moveSlot(id, -1);
    expect((await student(id, 'confirm', {})).statusCode).toBe(200);
    expect((await history(id)).map((x) => x.status)).toEqual(['COMPLETED']);
  });

  it('cancel by the supervisor marks it CANCELLED; the student can cancel only before anyone is assigned', async () => {
    const a = (await book()).json().id;
    await sup(a, 'assign', ramesh);
    expect((await student(a, 'cancel', { reason: 'Going home' })).statusCode).toBe(409);
    expect((await history(a)).map((x) => x.status)).toEqual(['ACTIVE']);
    expect((await sup(a, 'cancel', { reason: 'Water off' })).statusCode).toBe(200);
    expect((await history(a)).map((x) => x.status)).toEqual(['CANCELLED']);

    const b = (await book()).json().id;
    expect((await student(b, 'cancel', { reason: 'Going home' })).statusCode).toBe(200);
    expect(await history(b)).toEqual([]);
  });

  it("couldn't clean marks it FAILED", async () => {
    const id = (await book()).json().id;
    await sup(id, 'assign', ramesh);
    expect((await sup(id, 'could-not-complete', { reason: 'Room locked' })).statusCode).toBe(200);
    expect((await history(id)).map((x) => x.status)).toEqual(['FAILED']);
  });

  it('report not cleaned, reopen, assign again: one new ACTIVE row, the old one FAILED', async () => {
    const id = (await book()).json().id;
    await sup(id, 'assign', ramesh);
    await moveSlot(id, -1);
    expect((await student(id, 'report-uncleaned', { reason: 'Washroom skipped', createFollowUp: false })).statusCode).toBe(200);
    expect((await student(id, 'reopen', {})).statusCode).toBe(200);
    await moveSlot(id, 1);
    expect((await sup(id, 'assign', suresh)).statusCode).toBe(200);
    const h = await history(id);
    expect(h.map((x) => [x.workerName, x.status])).toEqual([['Ramesh Kumar', 'FAILED'], ['Suresh Patil', 'ACTIVE']]);
  });

  it("can't make today: the assignment is CANCELLED and assigning again leaves one ACTIVE", async () => {
    const id = (await book(true)).json().id;
    await sup(id, 'assign', ramesh);
    await prisma.request.update({ where: { id }, data: { slotDate: new Date(`${day(0)}T00:00:00.000Z`) } });
    expect((await student(id, 'skip-today', { reason: 'Lab till 5' })).statusCode).toBe(200);
    expect((await history(id)).map((x) => x.status)).toEqual(['CANCELLED']);
    expect((await sup(id, 'assign', suresh)).statusCode).toBe(200);
    const h = await history(id);
    expect(h.map((x) => [x.workerName, x.status])).toEqual([['Ramesh Kumar', 'CANCELLED'], ['Suresh Patil', 'ACTIVE']]);
  });

  it('marked done but the student says not cleaned: that assignment becomes FAILED, not COMPLETED', async () => {
    const id = (await book(true)).json().id;
    await sup(id, 'assign', ramesh);
    await moveSlot(id, -1);
    expect((await sup(id, 'complete')).statusCode).toBe(200);
    expect((await history(id)).map((x) => x.status)).toEqual(['COMPLETED']);
    const no = await student(id, 'day-check', { done: false, reason: 'Nobody came' });
    expect(no.statusCode).toBe(200);
    expect(no.json()).toMatchObject({ status: 'PENDING' });
    expect((await history(id)).map((x) => x.status)).toEqual(['FAILED']);
  });

  it('the database refuses a second ACTIVE assignment for the same request', async () => {
    const id = (await book()).json().id;
    await sup(id, 'assign', ramesh);
    await expect(
      prisma.assignmentHistory.create({ data: { requestId: id, workerKey: 'X', workerName: 'X', status: 'ACTIVE' } }),
    ).rejects.toThrow();
    expect((await history(id)).filter((x) => x.status === 'ACTIVE')).toHaveLength(1);
  });
});
