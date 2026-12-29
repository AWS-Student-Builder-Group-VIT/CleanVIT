import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { blindIndex } from '../src/lib/crypto.js';
import { EXPIRED_REASON } from '../src/modules/requests/stateMachine.js';

describe('Year end', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let admin: string;
  let adminId: string;
  let supId: string;
  let block: string;
  let room: string;
  let asha: string;
  let ravi: string;

  const auth = async (id: string) => (await authHeadersForUser(prisma, id)).authorization;
  const call = (method: 'GET' | 'POST' | 'PUT', url: string, authorization = admin, payload?: object) =>
    app.inject({ method, url, headers: { authorization }, ...(payload ? { payload } : {}) });
  const end = (students: number, authorization = admin) => call('POST', '/superadmin/year-end', authorization, { students });
  /** Every table, as text, to look for anything left behind or changed. */
  const everything = async () => {
    const tables = await prisma.$queryRaw<{ name: string }[]>`SELECT table_name AS name FROM information_schema.tables WHERE table_schema = 'public' AND table_type = 'BASE TABLE' AND table_name <> '_prisma_migrations' ORDER BY 1`;
    const out: Record<string, string> = {};
    for (const { name } of tables) {
      const rows = await prisma.$queryRawUnsafe<{ row: string }[]>(`SELECT t::text AS row FROM "${name}" t ORDER BY 1`);
      out[name] = rows.map((r) => r.row).join('\n');
    }
    return out;
  };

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
    adminId = (await createStaff(prisma, { role: 'SUPERADMIN', username: 'boss', name: 'The Boss' })).id;
    admin = await auth(adminId);
    const made = await createBlockAndRoom(prisma, 'MH A', '101');
    [block, room] = [made.block.id, made.room.id];
    await prisma.room.update({ where: { id: room }, data: { beds: 3, type: 'AC' } });
    supId = (await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', name: 'Sup Person', blockId: block })).id;
    await prisma.supervisorBlock.create({ data: { userId: supId, blockId: block } });
    await createStaff(prisma, { role: 'CLEANER', username: 'HK-1', name: 'Mala Devi', blockId: block });

    asha = (await createStudent(prisma, { name: 'Asha Findme', email: 'asha2023@vitstudent.ac.in', roomId: room })).id;
    ravi = (await createStudent(prisma, { name: 'Ravi Findme', email: 'ravi2023@vitstudent.ac.in', roomId: room, isActive: false })).id;
    await createStudent(prisma, { name: 'Noroom Findme', email: 'noroom2023@vitstudent.ac.in' });
    await prisma.studentProfile.update({ where: { userId: asha }, data: { regNoEnc: 'secret-regno', regNoHash: 'secret-hash' } });
    await prisma.pushSubscription.create({ data: { userId: asha, endpoint: 'https://push/secret', p256dh: 'x', auth: 'x' } });
    await prisma.studentTimetable.create({
      data: { userId: asha, entries: { create: { courseCode: 'SECRET101', courseTitle: 'x', slotCode: 'A1', dayOfWeek: 1, startMinute: 480, endMinute: 530 } } },
    });
    await prisma.roomChangeRequest.create({ data: { userId: ravi, requestedRoomId: room } });

    const request = (data: object) =>
      prisma.request.create({ data: { blockId: block, roomId: room, createdById: asha, ...data } as never });
    const done = await request({
      status: 'CLEANING_DONE', note: 'Cleaning: Full room, Washroom (Wing A) | free until 16:00\nCall Asha Findme on 98765', assignedNote: 'Ask for Asha Findme',
      workerName: 'Mala Devi', workerEmpId: 'HK-1', assignedById: supId, assignedAt: new Date(), closedAt: new Date(), completedAt: new Date(),
      completedById: asha, completedByRole: 'STUDENT', rating: 5, ratingIssues: ['LATE'], preferredTime: new Date(), createdAt: new Date('2026-08-01T05:00:00Z'),
    });
    await request({ status: 'REPORTED_UNCLEANED', note: 'Findme typed only this', closeReason: 'Findme says dirty', closedAt: new Date(), createdById: ravi });
    await request({ status: 'COULD_NOT_COMPLETE', closeReason: EXPIRED_REASON, closedAt: new Date() });
    const open = await request({ status: 'ASSIGNED', workerName: 'Mala Devi', assignedAt: new Date(), assignedById: supId, backupSlotDate: new Date(), backupSlotStart: '10:00' });
    await prisma.assignmentHistory.create({ data: { requestId: open.id, workerKey: 'HK-1', workerName: 'Mala Devi', assignedById: supId } });
    await prisma.requestEvent.create({ data: { requestId: done.id, actorId: asha, toStatus: 'CLEANING_DONE', meta: { completedByRole: 'STUDENT', reason: 'Findme', note: 'Findme' } } });
    await prisma.requestEvent.create({ data: { requestId: done.id, actorId: supId, toStatus: 'ASSIGNED' } });
    await prisma.feedback.create({ data: { requestId: done.id, authorId: asha, authorRole: 'STUDENT', body: 'Findme says thanks' } });
    await prisma.feedback.create({ data: { requestId: done.id, authorId: supId, authorRole: 'SUPERVISOR', body: 'Welcome, Findme' } });
    for (const email of ['asha2023@vitstudent.ac.in', 'old.address2023@vitstudent.ac.in']) {
      await prisma.notificationLog.create({ data: { event: 'assign', channel: 'EMAIL', recipientHash: blindIndex(email), dedupeKey: email.length + 'x', status: 'SENT' } });
    }
    await prisma.auditLog.createMany({
      data: [
        { actorId: adminId, action: 'STUDENT_CREATE', target: asha, meta: { block: 'MH A', room: '101' } },
        { actorId: adminId, action: 'USER_DEACTIVATE', target: ravi },
        { actorId: adminId, action: 'STUDENT_DELETE', target: '00000000-0000-4000-8000-0000000gone0' },
        { actorId: adminId, action: 'STUDENTS_BULK_IMPORT', meta: { created: 3 } },
        { actorId: adminId, action: 'STAFF_CREATE', target: supId, meta: { name: 'Mala Devi' } },
      ],
    });
  });

  it('says what would go, and changes nothing', async () => {
    const before = await everything();
    const res = await call('GET', '/superadmin/year-end');
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toEqual({ students: 3, openRequests: 1, requests: 4, since: '2026-08-01T05:00:00.000Z' });
    expect(await everything()).toEqual(before);
  });

  it('leaves nothing about any student in any table', async () => {
    const studentAuth = await auth(asha);
    const res = await end(3);
    expect(res.statusCode, res.body).toBe(200);
    expect(res.json()).toMatchObject({ students: 3, openRequests: 1, requests: 4 });

    const left = JSON.stringify(await everything());
    for (const trace of ['Findme', asha, ravi, 'secret', 'SECRET101', '98765', blindIndex('asha2023@vitstudent.ac.in'), blindIndex('old.address2023@vitstudent.ac.in'), '0000gone0']) {
      expect(left.includes(trace), `still there: ${trace}`).toBe(false);
    }
    expect(await prisma.user.count({ where: { role: 'STUDENT' } })).toBe(0);
    // Signed out at once.
    expect((await call('GET', '/me', studentAuth)).statusCode).toBe(401);
  });

  it('keeps the hostel, the staff and the figures of past requests', async () => {
    const before = await everything();
    const staffBefore = await prisma.user.findMany({ where: { role: { not: 'STUDENT' } }, orderBy: { id: 'asc' } });
    await end(3);
    const after = await everything();
    for (const table of ['Block', 'Room', 'FloorGroup', 'SupervisorBlock', 'TimeSlotConfig']) expect(after[table], table).toBe(before[table]);
    expect(await prisma.user.findMany({ orderBy: { id: 'asc' } })).toEqual(staffBefore);

    const rows = (await prisma.request.findMany()).sort((a, b) => a.status.localeCompare(b.status));
    expect(rows.map((r) => [r.status, r.note, r.closeReason, r.workerName, r.rating])).toEqual([
      ['CANCELLED', null, 'The hostel year ended.', 'Mala Devi', null],
      ['CLEANING_DONE', 'Cleaning: Full room, Washroom (Wing A)', null, 'Mala Devi', 5],
      ['COULD_NOT_COMPLETE', null, EXPIRED_REASON, null, null],
      ['REPORTED_UNCLEANED', null, null, null, null],
    ]);
    expect(rows.every((r) => r.createdById === null && r.backupSlotDate === null && r.closedAt)).toBe(true);
    expect(await prisma.assignmentHistory.findMany({ select: { status: true, workerName: true } })).toEqual([{ status: 'CANCELLED', workerName: 'Mala Devi' }]);
    // The staff member's own steps keep their name.
    expect(await prisma.requestEvent.count({ where: { actorId: supId } })).toBe(1);

    const report = await call('GET', '/superadmin/report?days=366');
    expect(report.statusCode, report.body).toBe(200);
    expect(report.json().items).toHaveLength(4);
    expect(report.json().items[0].studentName).toBeNull();
    for (const url of ['/superadmin/insights?days=366', '/superadmin/operations-analytics?days=366', '/director/overview?days=366', '/supervisor/requests?pageSize=100', '/superadmin/students']) {
      expect((await call('GET', url)).statusCode, url).toBe(200);
    }

    const log = (await call('GET', '/superadmin/audit-logs')).json().items as { action: string; targetName: string | null; count: number | null; actorName: string }[];
    expect(log[0]).toMatchObject({ action: 'YEAR_END', count: 3, actorName: 'The Boss' });
    expect(log.find((l) => l.action === 'STUDENTS_BULK_IMPORT')!.count).toBe(3);
    expect(log.find((l) => l.action === 'STAFF_CREATE')!.targetName).toBe('Mala Devi');
  });

  it("gives next year's student in the same room a clean start", async () => {
    await end(3);
    const imported = await call('POST', '/superadmin/students/import', admin, {
      rows: [{ regNo: '26BCE1001', email: 'asha2023@vitstudent.ac.in', name: 'New Person', block: 'MH A', room: '101' }],
    });
    expect(imported.json()).toMatchObject({ created: 1, failed: [] });
    const fresh = await prisma.user.findFirstOrThrow({ where: { role: 'STUDENT' } });
    const me = await auth(fresh.id);

    expect((await call('GET', '/requests', me)).json()).toMatchObject({ items: [], total: 0 });
    expect((await call('GET', '/requests/room-usage', me)).json().used).toBe(0);
    // Last year's requests of this very room cannot be opened or acted on, even with their id.
    const old = await prisma.request.findFirstOrThrow({ where: { status: 'CLEANING_DONE' } });
    const tries: [string, 'GET' | 'POST' | 'PUT', object?][] = [
      ['', 'GET'], ['/feedback', 'GET'], ['/feedback', 'POST', { body: 'hello' }], ['/reopen', 'POST'], ['/rating', 'PUT', { rating: 1 }],
      ['/report-uncleaned', 'POST', { reason: 'x' }], ['/cancel', 'POST', { reason: 'x' }], ['/skip-today', 'POST', { reason: 'x' }], ['/day-check', 'POST', { done: true }],
    ];
    for (const [path, method, body] of tries) {
      expect((await call(method, `/requests/${old.id}${path}`, me, body)).statusCode, `${method} ${path}`).toBe(404);
    }
    const made = await call('POST', '/requests', me, { serviceType: 'ROOM_CLEANING' });
    expect(made.statusCode, made.body).toBe(201);
    expect((await call('GET', '/requests', me)).json().total).toBe(1);
    // It counts once the room is cleaned, not while it is only booked.
    expect((await call('GET', '/requests/room-usage', me)).json().used).toBe(0);
    await prisma.request.update({ where: { id: made.json().id }, data: { status: 'CLEANING_DONE' } });
    expect((await call('GET', '/requests/room-usage', me)).json().used).toBe(1);
  });

  it('removes nothing when the number is wrong, there is nobody, or it is not the Superadmin', async () => {
    const before = await everything();
    const wrong = await end(2);
    expect(wrong.statusCode).toBe(409);
    expect(wrong.json().error.code).toBe('STUDENTS_CHANGED');
    expect((await end(0)).statusCode).toBe(400);
    expect(await everything()).toEqual(before);

    for (const id of [supId, asha]) {
      const other = await auth(id);
      expect((await end(3, other)).statusCode).toBe(404);
      expect((await call('GET', '/superadmin/year-end', other)).statusCode).toBe(404);
      expect((await call('GET', '/superadmin/students/export', other)).statusCode).toBe(404);
    }
    expect((await app.inject({ method: 'POST', url: '/superadmin/year-end', payload: { students: 3 } })).statusCode).toBe(401);
    expect(await prisma.user.count({ where: { role: 'STUDENT' } })).toBe(3);
  });

  it('changes nothing at all if any step fails', async () => {
    const before = await everything();
    // The very last step fails: the account that is doing it no longer fits the log.
    await prisma.$executeRawUnsafe(`ALTER TABLE "AuditLog" ADD CONSTRAINT stop_here CHECK (action <> 'YEAR_END')`);
    try {
      expect((await end(3)).statusCode).toBe(500);
    } finally {
      await prisma.$executeRawUnsafe(`ALTER TABLE "AuditLog" DROP CONSTRAINT stop_here`);
    }
    expect(await everything()).toEqual(before);
  });

  it('pressed twice at the same moment, it runs once', async () => {
    const codes = (await Promise.all([end(3), end(3)])).map((r) => r.statusCode).sort();
    expect(codes).toEqual([200, 409]);
    expect(await prisma.auditLog.count({ where: { action: 'YEAR_END' } })).toBe(1);
  });

  it('can be done again the year after, leaving the first year as it was', async () => {
    await end(3);
    const first = (await everything()).Request;
    const next = await createStudent(prisma, { name: 'Second Findme', email: 'second2023@vitstudent.ac.in', roomId: room });
    await prisma.request.create({ data: { blockId: block, roomId: room, createdById: next.id, status: 'CLEANING_DONE', closedAt: new Date() } });
    expect((await call('GET', '/superadmin/year-end')).json()).toMatchObject({ students: 1, requests: 1, openRequests: 0 });
    expect((await end(1)).statusCode).toBe(200);
    const rows = (await everything()).Request!.split('\n');
    expect(rows).toHaveLength(5);
    for (const row of first!.split('\n')) expect(rows).toContain(row);
  });

  it('gives every student for the Excel file, turned off and roomless ones too', async () => {
    const { items } = (await call('GET', '/superadmin/students/export')).json();
    expect(items).toHaveLength(3);
    expect(items).toContainEqual({ name: 'Ravi Findme', email: 'ravi2023@vitstudent.ac.in', regNo: null, blockName: 'MH A', roomNumber: '101', isActive: false });
    expect(items).toContainEqual({ name: 'Noroom Findme', email: 'noroom2023@vitstudent.ac.in', regNo: null, blockName: null, roomNumber: null, isActive: true });
  });
});
