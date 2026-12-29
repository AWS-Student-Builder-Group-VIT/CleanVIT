import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, type RequestStatus } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

/** A moment `minutes` from now, as the India day and time a slot is saved with. */
function slotIn(minutes: number) {
  const at = new Date(Date.now() + minutes * 60_000 + 5.5 * 3_600_000).toISOString();
  return { slotDate: at.slice(0, 10), slotStart: at.slice(11, 16) };
}

describe('Reporting a room as not cleaned, and when a request can be cancelled', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let auth: string;
  let studentId: string;
  let home: Awaited<ReturnType<typeof createBlockAndRoom>>;
  const events: string[] = [];

  const post = (url: string, payload: object) => app.inject({ method: 'POST', url, headers: { authorization: auth }, payload });
  const saved = (status: RequestStatus, slot?: { slotDate: string; slotStart: string }) =>
    prisma.request.create({
      data: { roomId: home.room.id, blockId: home.block.id, floor: 4, createdById: studentId, status, ...(slot ? { ...slot, slotDate: new Date(`${slot.slotDate}T00:00:00.000Z`) } : {}) },
    });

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
    const student = await createStudent(prisma, { email: 'follow.up2026@vitstudent.ac.in', roomId: home.room.id });
    studentId = student.id;
    auth = (await authHeadersForUser(prisma, student.id)).authorization;
  });

  it('never makes a follow-up without a time slot', async () => {
    const r = await saved('ASSIGNED');
    const res = await post(`/requests/${r.id}/report-uncleaned`, { reason: 'Nobody came', createFollowUp: true });
    expect(res.json()).toMatchObject({ reported: { status: 'REPORTED_UNCLEANED' }, followUp: null });
    expect(await prisma.request.count()).toBe(1);
  });

  it('links a booked follow-up to the report, and tells the supervisor it is one', async () => {
    const r = await saved('REPORTED_UNCLEANED');
    const res = await post('/requests', { serviceType: 'ROOM_CLEANING', ...slotIn(24 * 60), slotStart: '10:00', slotEnd: '10:15', parentRequestId: r.id });
    expect(res.statusCode, res.body).toBe(201);
    expect(res.json()).toMatchObject({ parentRequestId: r.id, slotStart: '10:00' });
    expect(events).toEqual(['follow-up-request']);
  });

  it('refuses a follow-up to someone else’s request', async () => {
    const other = await createBlockAndRoom(prisma, 'MH B', '101');
    const stranger = await createStudent(prisma, { email: 'stranger2026@vitstudent.ac.in', roomId: other.room.id });
    const theirs = await prisma.request.create({ data: { roomId: other.room.id, blockId: other.block.id, createdById: stranger.id, status: 'REPORTED_UNCLEANED' } });
    const res = await post('/requests', { ...slotIn(24 * 60), slotStart: '10:00', slotEnd: '10:15', parentRequestId: theirs.id });
    expect(res.statusCode).toBe(404);
  });

  it.each([
    ['PENDING', 5, 409],
    ['ASSIGNED', 5, 409],
    ['ASSIGNED', 118, 409],
    ['PENDING', 180, 200],
    ['ASSIGNED', 180, 200],
  ] as const)('%s, %i minutes before the slot: cancelling answers %i', async (status, minutes, answer) => {
    const r = await saved(status, slotIn(minutes));
    const res = await post(`/requests/${r.id}/cancel`, { reason: 'Going home' });
    expect(res.statusCode, res.body).toBe(answer);
    if (answer === 409) expect(res.json().error.code).toBe('CANCEL_WINDOW_CLOSED');
  });
});
