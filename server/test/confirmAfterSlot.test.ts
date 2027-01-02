import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, type RequestStatus } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

/** A slot starting `minutes` from now, as the India day and time it is saved with. */
function slotIn(minutes: number) {
  const at = new Date(Date.now() + minutes * 60_000 + 5.5 * 3_600_000).toISOString();
  return { slotDate: new Date(`${at.slice(0, 10)}T00:00:00.000Z`), slotStart: at.slice(11, 16) };
}

describe('A cleaning can be marked done, or reported, only once its slot starts', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let home: Awaited<ReturnType<typeof createBlockAndRoom>>;
  let studentId: string;
  let cleanerId: string;
  const auth: Record<'student' | 'supervisor' | 'cleaner', string> = { student: '', supervisor: '', cleaner: '' };
  const events: string[] = [];

  const saved = (status: RequestStatus, slot: object = {}) =>
    prisma.request.create({
      data: { roomId: home.room.id, blockId: home.block.id, floor: 4, createdById: studentId, assignedCleanerId: cleanerId, status, ...slot },
    });
  const post = (who: keyof typeof auth, url: string, payload: object) =>
    app.inject({ method: 'POST', url, headers: { authorization: auth[who] }, payload });

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    app = await buildApp({ prisma, notifier: { async notify(event: string) { events.push(event); } }, logger: false });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    events.length = 0;
    home = await createBlockAndRoom(prisma, 'MH A', '418');
    const student = await createStudent(prisma, { email: 'after.slot2026@vitstudent.ac.in', roomId: home.room.id });
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supa', blockId: home.block.id });
    const cleaner = await createStaff(prisma, { role: 'CLEANER', username: 'hk1', blockId: home.block.id });
    studentId = student.id;
    cleanerId = cleaner.id;
    auth.student = (await authHeadersForUser(prisma, student.id)).authorization;
    auth.supervisor = (await authHeadersForUser(prisma, sup.id)).authorization;
    auth.cleaner = (await authHeadersForUser(prisma, cleaner.id)).authorization;
  });

  const actions = [
    ['student', 'marks it done', (id: string) => `/requests/${id}/confirm`, {}, 'CLEANING_DONE'],
    ['student', 'answers "yes, cleaned"', (id: string) => `/requests/${id}/day-check`, { done: true }, 'CLEANING_DONE'],
    ['student', 'reports it not cleaned', (id: string) => `/requests/${id}/report-uncleaned`, { reason: 'Nobody came' }, 'REPORTED_UNCLEANED'],
    ['supervisor', 'marks it completed', (id: string) => `/supervisor/requests/${id}/complete`, {}, 'CLEANING_DONE'],
    ['cleaner', 'marks it completed', (id: string) => `/cleaner/requests/${id}/complete`, {}, 'CLEANING_DONE'],
  ] as const;

  it.each(actions)('%s %s: refused before the slot, allowed once it starts', async (who, _what, url, body, result) => {
    const r = await saved('ASSIGNED', slotIn(5));
    const early = await post(who, url(r.id), body);
    expect(early.statusCode, early.body).toBe(409);
    expect(early.json().error.code).toBe('SLOT_NOT_STARTED');
    expect((await prisma.request.findUniqueOrThrow({ where: { id: r.id } })).status).toBe('ASSIGNED');
    expect(events).toEqual([]);

    await prisma.request.update({ where: { id: r.id }, data: slotIn(-1) });
    const onTime = await post(who, url(r.id), body);
    expect(onTime.statusCode, onTime.body).toBe(200);
    expect((await prisma.request.findUniqueOrThrow({ where: { id: r.id } })).status).toBe(result);
  });

  it('a supervisor cannot complete one that is still Pending before its slot either', async () => {
    const r = await saved('PENDING', slotIn(24 * 60));
    expect((await post('supervisor', `/supervisor/requests/${r.id}/complete`, {})).json().error.code).toBe('SLOT_NOT_STARTED');
  });

  it('a request without a slot can be marked done any time', async () => {
    const r = await saved('ASSIGNED');
    expect((await post('student', `/requests/${r.id}/confirm`, {})).statusCode).toBe(200);
  });

  it('one already marked done can be reported, whatever its slot says', async () => {
    const r = await saved('CLEANING_DONE', { ...slotIn(60), closedAt: new Date(), completedAt: new Date() });
    const res = await post('student', `/requests/${r.id}/report-uncleaned`, { reason: 'Dustbin missed' });
    expect(res.statusCode, res.body).toBe(200);
  });
});
