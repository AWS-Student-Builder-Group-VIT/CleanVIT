import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import type { Notifier, NotificationEvent, NotificationPayload } from '../src/modules/notifications/notifier.js';
import { renderMessage } from '../src/modules/notifications/push.js';
import { EXPIRED_REASON } from '../src/modules/requests/stateMachine.js';

describe('Phase 4: ratings, insights, notification language', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const dispatched: Array<{ event: NotificationEvent; payload: NotificationPayload }> = [];
  const notifier: Notifier = {
    async notify(event, payload) {
      dispatched.push({ event, payload });
    },
  };

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    dispatched.length = 0;
    await resetDb(prisma);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  async function assignedRequest() {
    const { block, room } = await createBlockAndRoom(prisma, 'A', '301');
    const student = await createStudent(prisma, { email: 'rate@vitstudent.ac.in', roomId: room.id });
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supRate', blockId: block.id });
    const stu = await authHeadersForUser(prisma, student.id);
    const supAuth = await authHeadersForUser(prisma, sup.id);
    const created = await app.inject({ method: 'POST', url: '/requests', headers: stu, payload: {} });
    const id = created.json().id as string;
    await app.inject({ method: 'POST', url: `/supervisor/requests/${id}/assign`, headers: supAuth, payload: {} });
    return { id, stu, supAuth, student, room };
  }

  it('confirms with a rating and alerts the supervisor on a low one', async () => {
    const { id, stu } = await assignedRequest();
    const res = await app.inject({ method: 'POST', url: `/requests/${id}/confirm`, headers: stu, payload: { rating: 2, issues: ['WASHROOM', 'WASHROOM', 'LATE'] } });
    expect(res.statusCode).toBe(200);
    expect(res.json().status).toBe('CLEANING_DONE');
    expect(res.json().rating).toBe(2);
    expect(res.json().ratingIssues.sort()).toEqual(['LATE', 'WASHROOM']);
    expect(dispatched.some((d) => d.event === 'low-rating' && d.payload.requestId === id)).toBe(true);
  });

  it('confirms without a rating, and can rate later within 7 days', async () => {
    const { id, stu } = await assignedRequest();
    const res = await app.inject({ method: 'POST', url: `/requests/${id}/confirm`, headers: stu });
    expect(res.statusCode).toBe(200);
    expect(res.json().rating).toBeNull();

    const bad = await app.inject({ method: 'PUT', url: `/requests/${id}/rating`, headers: stu, payload: { rating: 6 } });
    expect(bad.statusCode).toBe(400);
    const later = await app.inject({ method: 'PUT', url: `/requests/${id}/rating`, headers: stu, payload: { rating: 5 } });
    expect(later.statusCode).toBe(200);
    expect(later.json().rating).toBe(5);
    expect(dispatched.some((d) => d.event === 'low-rating')).toBe(false);

    await prisma.request.update({ where: { id }, data: { closedAt: new Date(Date.now() - 8 * 86_400_000) } });
    const tooOld = await app.inject({ method: 'PUT', url: `/requests/${id}/rating`, headers: stu, payload: { rating: 4 } });
    expect(tooOld.statusCode).toBe(409);
  });

  it('only rates confirmed cleanings in your own room', async () => {
    const { id, stu } = await assignedRequest();
    const early = await app.inject({ method: 'PUT', url: `/requests/${id}/rating`, headers: stu, payload: { rating: 4 } });
    expect(early.statusCode).toBe(409);
    const { room: other } = await createBlockAndRoom(prisma, 'A', '302');
    const stranger = await createStudent(prisma, { email: 'other@vitstudent.ac.in', roomId: other.id });
    const res = await app.inject({ method: 'PUT', url: `/requests/${id}/rating`, headers: await authHeadersForUser(prisma, stranger.id), payload: { rating: 1 } });
    expect(res.statusCode).toBe(404);
  });

  it('saves the app language', async () => {
    const { student, stu } = await assignedRequest();
    expect((await app.inject({ method: 'PUT', url: '/me/language', headers: stu, payload: { language: 'ta' } })).statusCode).toBe(204);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: student.id } })).language).toBe('ta');
    expect((await app.inject({ method: 'PUT', url: '/me/language', headers: stu, payload: { language: 'fr' } })).statusCode).toBe(400);
  });

  it('writes notifications in the reader language', () => {
    const where = { id: 'abc', audience: 'supervisors' as const };
    expect(renderMessage('newRequest', 'en', { room: '418' }, where).body).toBe('Room 418 needs cleaning.');
    expect(renderMessage('newRequest', 'hi', { room: '418' }, where).body).toContain('418');
    expect(renderMessage('newRequest', 'hi', { room: '418' }, where).title).not.toBe('New cleaning request');
    expect(renderMessage('lowRating', 'ta', { room: '418', stars: 2 }, where).body).toContain('2');
    expect(renderMessage('newRequest', 'en', { room: '418' }, where).url).toBe('/supervisor/requests/abc');
  });

  it('reports block insights for the last 7 days', async () => {
    const { id, stu, supAuth, room, student } = await assignedRequest();
    await app.inject({ method: 'POST', url: `/requests/${id}/confirm`, headers: stu, payload: { rating: 4, issues: ['LATE'] } });
    // One expired request and one from another block (must not count).
    await prisma.request.create({ data: { roomId: room.id, createdById: student.id, status: 'COULD_NOT_COMPLETE', closeReason: EXPIRED_REASON } });
    const { room: bRoom } = await createBlockAndRoom(prisma, 'B', '101');
    const bStudent = await createStudent(prisma, { email: 'b@vitstudent.ac.in', roomId: bRoom.id });
    await prisma.request.create({ data: { roomId: bRoom.id, createdById: bStudent.id, status: 'PENDING' } });

    const res = await app.inject({ method: 'GET', url: '/supervisor/insights?days=7', headers: supAuth });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totals).toMatchObject({ requests: 2, done: 1, expired: 1, couldNotComplete: 0 });
    expect(body.rating).toMatchObject({ count: 1, average: 4, distribution: [0, 0, 0, 1, 0] });
    expect(body.rating.issues).toEqual([{ issue: 'LATE', count: 1 }]);
    expect(body.perDay).toHaveLength(7);
    expect(body.perDay.at(-1).requests).toBe(2);
    expect(body.byHour.reduce((a: number, b: number) => a + b, 0)).toBe(2);
    expect(body.minutesToAssign.average).not.toBeNull();

    expect((await app.inject({ method: 'GET', url: '/supervisor/insights?days=9', headers: supAuth })).statusCode).toBe(400);
    // Like other supervisor routes, students get a plain 404.
    expect((await app.inject({ method: 'GET', url: '/supervisor/insights', headers: stu })).statusCode).toBe(404);
  });

  it('lists the block requests for the Excel report, oldest first', async () => {
    const { id, stu, supAuth, room, student } = await assignedRequest();
    await app.inject({ method: 'POST', url: `/requests/${id}/confirm`, headers: stu, payload: { rating: 5 } });
    const older = await prisma.request.create({
      data: { roomId: room.id, createdById: student.id, status: 'CANCELLED', createdAt: new Date(Date.now() - 2 * 86_400_000) },
    });
    // Too old for 7 days, and another block's request: both left out.
    await prisma.request.create({ data: { roomId: room.id, createdById: student.id, status: 'CANCELLED', createdAt: new Date(Date.now() - 10 * 86_400_000) } });
    const { room: bRoom } = await createBlockAndRoom(prisma, 'B', '101');
    const bStudent = await createStudent(prisma, { email: 'b2@vitstudent.ac.in', roomId: bRoom.id });
    await prisma.request.create({ data: { roomId: bRoom.id, createdById: bStudent.id, status: 'PENDING' } });

    const res = await app.inject({ method: 'GET', url: '/supervisor/report?days=7', headers: supAuth });
    expect(res.statusCode).toBe(200);
    const { items } = res.json();
    expect(items.map((i: { id: string }) => i.id)).toEqual([older.id, id]);
    expect(items[1]).toMatchObject({ roomNumber: '301', studentName: student.name, status: 'CLEANING_DONE', rating: 5, feedbackCount: 0 });
    expect((await app.inject({ method: 'GET', url: '/supervisor/report?days=30', headers: supAuth })).json().items).toHaveLength(3);
    expect((await app.inject({ method: 'GET', url: '/supervisor/report', headers: stu })).statusCode).toBe(404);
  });
});
