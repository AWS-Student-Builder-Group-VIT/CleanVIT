import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { remindSlots } from '../src/modules/jobs/autoClose.js';
import type { NotificationEvent, NotificationPayload, Notifier } from '../src/modules/notifications/notifier.js';

const DAY = 86_400_000;

describe("Student's Alerts tab", () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const sent: { event: NotificationEvent; payload: NotificationPayload }[] = [];
  const notifier: Notifier = {
    async notify(event, payload) {
      sent.push({ event, payload });
    },
  };
  let blockId: string;
  let roomId: string;
  let studentId: string;
  let otherId: string;
  let supervisorId: string;
  let studentAuth: string;
  let otherAuth: string;
  let supervisorAuth: string;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    sent.length = 0;
    const { block, room } = await createBlockAndRoom(prisma, 'A', '418');
    const { room: otherRoom } = await createBlockAndRoom(prisma, 'A', '419');
    blockId = block.id;
    roomId = room.id;
    studentId = (await createStudent(prisma, { email: 'alerts.one2026@vitstudent.ac.in', roomId })).id;
    otherId = (await createStudent(prisma, { email: 'alerts.two2026@vitstudent.ac.in', roomId: otherRoom.id })).id;
    supervisorId = (await createStaff(prisma, { role: 'SUPERVISOR', username: 'supalerts', blockId })).id;
    studentAuth = (await authHeadersForUser(prisma, studentId)).authorization;
    otherAuth = (await authHeadersForUser(prisma, otherId)).authorization;
    supervisorAuth = (await authHeadersForUser(prisma, supervisorId)).authorization;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const alerts = async (authorization: string) => {
    const res = await app.inject({ method: 'GET', url: '/me/alerts', headers: { authorization } });
    expect(res.statusCode).toBe(200);
    return res.json().items as { id: string; kind: string; requestId: string | null; text: string | null; slotDate: string | null; slotStart: string | null }[];
  };
  const makeRequest = (data: Record<string, unknown> = {}) =>
    prisma.request.create({ data: { createdById: studentId, roomId, blockId, floor: 4, ...data } });
  const event = (requestId: string, data: Record<string, unknown>) =>
    prisma.requestEvent.create({ data: { requestId, toStatus: 'PENDING', ...data } as never });

  it('shows assigned and cancelled with the reason, but not what the student did', async () => {
    const req = await makeRequest();
    await event(req.id, { actorId: studentId, toStatus: 'PENDING' });
    const headers = { authorization: supervisorAuth };
    expect((await app.inject({ method: 'POST', url: `/supervisor/requests/${req.id}/assign`, headers, payload: {} })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/supervisor/requests/${req.id}/cancel`, headers, payload: { reason: 'Water is off today' } })).statusCode).toBe(200);

    const items = await alerts(studentAuth);
    expect(items.map((a) => a.kind)).toEqual(['cancelled', 'assigned']);
    expect(items[0]).toMatchObject({ requestId: req.id, text: 'Water is off today' });
  });

  it('shows a move by the timer with the new slot, and a missed slot with the reason', async () => {
    const req = await makeRequest({ status: 'CANCELLED', closeReason: 'Nobody was assigned.' });
    await event(req.id, { fromStatus: 'PENDING', at: new Date(Date.now() - 2000), meta: { movedToBackup: '2026-12-30 16:00', by: 'SYSTEM' } });
    await event(req.id, { fromStatus: 'PENDING', toStatus: 'CANCELLED', at: new Date(Date.now() - 1000) });
    const byStudent = await makeRequest();
    await event(byStudent.id, { actorId: studentId, meta: { movedToBackup: '2026-12-31 10:00', by: 'STUDENT' } });

    const items = await alerts(studentAuth);
    expect(items.map((a) => a.kind)).toEqual(['missed', 'moved']);
    expect(items[0].text).toBe('Nobody was assigned.');
    expect(items[1]).toMatchObject({ slotDate: '2026-12-30', slotStart: '16:00' });
  });

  it("shows supervisor messages and room changes, never the student's own message", async () => {
    const req = await makeRequest();
    await prisma.feedback.create({ data: { requestId: req.id, authorId: supervisorId, authorRole: 'SUPERVISOR', body: 'Ravi comes at 11' } });
    await prisma.feedback.create({ data: { requestId: req.id, authorId: studentId, authorRole: 'STUDENT', body: 'Thanks' } });
    await prisma.auditLog.create({ data: { actorId: supervisorId, action: 'STUDENT_MOVE', target: studentId, at: new Date(Date.now() - 5000) } });

    const items = await alerts(studentAuth);
    expect(items.map((a) => [a.kind, a.text])).toEqual([['message', 'Ravi comes at 11'], ['room-changed', null]]);
  });

  it("never shows another student's alerts, and staff can't open it", async () => {
    const req = await makeRequest();
    await event(req.id, { actorId: supervisorId, fromStatus: 'PENDING', toStatus: 'ASSIGNED' });
    await prisma.feedback.create({ data: { requestId: req.id, authorId: supervisorId, authorRole: 'SUPERVISOR', body: 'Private' } });
    await prisma.auditLog.create({ data: { actorId: supervisorId, action: 'STUDENT_MOVE', target: studentId } });
    expect(await alerts(studentAuth)).toHaveLength(3);
    expect(await alerts(otherAuth)).toEqual([]);
    const staff = await app.inject({ method: 'GET', url: '/me/alerts', headers: { authorization: supervisorAuth } });
    expect(staff.statusCode).toBe(404);
  });

  it('drops alerts older than 30 days', async () => {
    const req = await makeRequest();
    await event(req.id, { actorId: supervisorId, fromStatus: 'PENDING', toStatus: 'ASSIGNED', at: new Date(Date.now() - 31 * DAY) });
    expect(await alerts(studentAuth)).toEqual([]);
  });

  it('reminds once in the hour before an assigned slot, and only then', async () => {
    // India time, `minutes` from now, split into the slot's day and clock time.
    const slot = (minutes: number) => {
      const iso = new Date(Date.now() + 5.5 * 3_600_000 + minutes * 60_000).toISOString();
      return { slotDate: new Date(`${iso.slice(0, 10)}T00:00:00Z`), slotStart: iso.slice(11, 16), slotEnd: '23:59' };
    };
    const assignedAt = new Date(Date.now() - 5 * 3_600_000);
    const due = await makeRequest({ status: 'ASSIGNED', assignedAt, ...slot(30) });
    // Too early, already started, only just assigned, and not assigned: none of these. (A room has one open request.)
    const others = [{ assignedAt, ...slot(180) }, { assignedAt, ...slot(-30) }, { assignedAt: new Date(), ...slot(30) }, { status: 'PENDING', ...slot(30) }];
    for (const [i, data] of others.entries()) {
      const { room } = await createBlockAndRoom(prisma, 'A', `50${i}`);
      await makeRequest({ status: 'ASSIGNED', roomId: room.id, ...data });
    }

    const counts = await Promise.all([remindSlots(prisma, notifier), remindSlots(prisma, notifier)]);
    expect(counts[0] + counts[1]).toBe(1);
    expect(await remindSlots(prisma, notifier)).toBe(0);
    expect(sent.map((s) => [s.event, s.payload.requestId])).toEqual([['slot-reminder', due.id]]);
  });
});
