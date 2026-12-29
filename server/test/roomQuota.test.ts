import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient, type RequestStatus } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { istYear, YEARLY_ROOM_CLEANING_LIMIT } from '../src/modules/requests/roomQuota.js';

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

describe('Room cleaning: 3 a week, so 156 a year per room', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let auth: string;
  let studentId: string;
  let roomId: string;
  let blockId: string;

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
    const student = await createStudent(prisma, { email: 'quota.room2026@vitstudent.ac.in', roomId: room.id });
    auth = (await authHeadersForUser(prisma, student.id)).authorization;
    studentId = student.id;
    roomId = room.id;
    blockId = block.id;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  /** Past requests for the room, closed, created this year (or `at`). */
  const past = (n: number, data: { status?: RequestStatus; serviceType?: 'ROOM_CLEANING' | 'DUSTBIN_CLEANING'; at?: Date } = {}) =>
    prisma.request.createMany({
      data: Array.from({ length: n }, () => ({
        createdById: studentId,
        roomId,
        blockId,
        floor: 4,
        serviceType: data.serviceType ?? 'ROOM_CLEANING',
        status: data.status ?? 'CLEANING_DONE',
        createdAt: data.at ?? new Date(),
      })),
    });

  const book = (serviceType = 'ROOM_CLEANING') =>
    app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: auth },
      payload: { serviceType, floor: 4, slotDate: tomorrow(), slotStart: '10:00', slotEnd: '10:15', note: 'Cleaning: test' },
    });

  const usage = async () => (await app.inject({ method: 'GET', url: '/requests/room-usage', headers: { authorization: auth } })).json();

  it('the limit is 3 x 52 = 156', () => {
    expect(YEARLY_ROOM_CLEANING_LIMIT).toBe(156);
  });

  it('counts this year’s completed room cleanings, not ones that did not happen, dustbins, or last year', async () => {
    await past(10);
    for (const status of ['CANCELLED', 'COULD_NOT_COMPLETE', 'REPORTED_UNCLEANED', 'UNCONFIRMED', 'PENDING'] as const) await past(1, { status });
    await past(3, { serviceType: 'DUSTBIN_CLEANING' });
    await past(5, { at: new Date(istYear().start.getTime() - 86_400_000) });
    expect(await usage()).toEqual({ year: istYear().year, used: 10, limit: 156 });
    // Only one request can be open at a time, so check the other open status on the same row.
    await prisma.request.updateMany({ where: { roomId, status: 'PENDING' }, data: { status: 'ASSIGNED' } });
    expect((await usage()).used).toBe(10);
  });

  it('allows the 156th, then refuses the 157th; dustbin cleaning is still allowed', async () => {
    await past(155);
    const last = await book();
    expect(last.statusCode).toBe(201);
    await prisma.request.update({ where: { id: last.json().id }, data: { status: 'CLEANING_DONE' } });
    expect((await usage()).used).toBe(156);

    const over = await book();
    expect(over.statusCode).toBe(409);
    expect(over.json().error.code).toBe('YEARLY_LIMIT_REACHED');
    expect((await book('DUSTBIN_CLEANING')).statusCode).toBe(201);
  });

  it('an open request does not count until the room is cleaned, and roommates share one count', async () => {
    await past(7);
    expect((await book()).statusCode).toBe(201);
    expect((await usage()).used).toBe(7);
    const roommate = await createStudent(prisma, { email: 'mate.room2026@vitstudent.ac.in', roomId });
    const mate = (await authHeadersForUser(prisma, roommate.id)).authorization;
    const seen = await app.inject({ method: 'GET', url: '/requests/room-usage', headers: { authorization: mate } });
    expect(seen.json().used).toBe(7);
    await prisma.request.updateMany({ where: { status: 'PENDING' }, data: { status: 'CLEANING_DONE' } });
    expect((await usage()).used).toBe(8);
  });

  it('the supervisor sees the room’s count on the request', async () => {
    await past(7);
    const created = await book();
    const supervisor = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supquota', blockId });
    const supAuth = (await authHeadersForUser(prisma, supervisor.id)).authorization;
    const detail = await app.inject({ method: 'GET', url: `/supervisor/requests/${created.json().id}`, headers: { authorization: supAuth } });
    expect(detail.json().roomUsage).toEqual({ year: istYear().year, used: 7, limit: 156 }); // the open one is not counted
  });
});
