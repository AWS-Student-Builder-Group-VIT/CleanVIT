import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import type { Notifier } from '../src/modules/notifications/notifier.js';

describe('Superadmin and block warden controls', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const notifier: Notifier = { async notify() {} };

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  /** Two blocks, one supervisor and one student each, one request in each block, and a Director. */
  async function campus() {
    const a = await createBlockAndRoom(prisma, 'A', '301');
    const b = await createBlockAndRoom(prisma, 'B', '702');
    const stuA = await createStudent(prisma, { email: 'a@vitstudent.ac.in', roomId: a.room.id });
    const stuB = await createStudent(prisma, { email: 'b@vitstudent.ac.in', roomId: b.room.id });
    const supA = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: a.block.id });
    const supB = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supB', blockId: b.block.id });
    const director = await createStaff(prisma, { role: 'SUPERADMIN', username: 'mhdirector', name: 'Superadmin' });
    const h = {
      stuA: await authHeadersForUser(prisma, stuA.id),
      stuB: await authHeadersForUser(prisma, stuB.id),
      supA: await authHeadersForUser(prisma, supA.id),
      supB: await authHeadersForUser(prisma, supB.id),
      dir: await authHeadersForUser(prisma, director.id),
    };
    const reqA = (await app.inject({ method: 'POST', url: '/requests', headers: h.stuA, payload: {} })).json().id as string;
    const reqB = (await app.inject({ method: 'POST', url: '/requests', headers: h.stuB, payload: {} })).json().id as string;
    return { a, b, h, reqA, reqB, stuA, stuB };
  }

  it('signs the Director in only on the Director page, and supervisors only on theirs', async () => {
    await createStaff(prisma, { role: 'SUPERADMIN', username: 'mhdirector' });
    await createStaff(prisma, { role: 'SUPERVISOR', username: 'supX' });
    const login = (username: string, portal?: string) =>
      app.inject({ method: 'POST', url: '/auth/staff/login', payload: { username, password: 'ValidStaffPass123!', ...(portal ? { portal } : {}) } });

    expect((await login('mhdirector', 'director')).statusCode).toBe(200);
    expect((await login('supX', 'staff')).statusCode).toBe(200);
    const wrong1 = await login('supX', 'director');
    expect(wrong1.statusCode).toBe(403);
    expect(wrong1.json().error.code).toBe('USE_STAFF_LOGIN');
    const wrong2 = await login('mhdirector', 'staff');
    expect(wrong2.statusCode).toBe(403);
    expect(wrong2.json().error.code).toBe('USE_DIRECTOR_LOGIN');
    // Older app versions send no portal: any staff account still works.
    expect((await login('supX')).statusCode).toBe(200);
  });

  it('lets the Superadmin see requests in every block but not act on them', async () => {
    const { a, h, reqA, reqB } = await campus();

    const all = await app.inject({ method: 'GET', url: '/supervisor/requests', headers: h.dir });
    expect(all.statusCode).toBe(200);
    expect(all.json().items.map((r: { id: string }) => r.id).sort()).toEqual([reqA, reqB].sort());

    const onlyA = await app.inject({ method: 'GET', url: `/supervisor/requests?blockId=${a.block.id}`, headers: h.dir });
    expect(onlyA.json().items.map((r: { id: string }) => r.id)).toEqual([reqA]);

    expect((await app.inject({ method: 'GET', url: `/supervisor/requests/${reqB}`, headers: h.dir })).statusCode).toBe(200);
    // The Superadmin only monitors: every request action is refused and nothing changes.
    for (const action of ['assign', 'reassign', 'complete', 'could-not-complete', 'cancel']) {
      const res = await app.inject({ method: 'POST', url: `/supervisor/requests/${reqB}/${action}`, headers: h.dir, payload: { reason: 'x', note: 'x' } });
      expect(res.statusCode, action).toBeGreaterThanOrEqual(400);
      expect(res.statusCode, action).toBeLessThan(500);
    }
    expect((await prisma.request.findUniqueOrThrow({ where: { id: reqB } })).status).toBe('PENDING');
    // The block supervisor still can.
    expect((await app.inject({ method: 'POST', url: `/supervisor/requests/${reqB}/assign`, headers: h.supB, payload: {} })).json().status).toBe('ASSIGNED');

    // A supervisor still only sees and acts on their own block, whatever blockId they send.
    const supList = await app.inject({ method: 'GET', url: `/supervisor/requests?blockId=${a.block.id}`, headers: h.supB });
    expect(supList.json().items.map((r: { id: string }) => r.id)).toEqual([reqB]);
    expect((await app.inject({ method: 'POST', url: `/supervisor/requests/${reqA}/assign`, headers: h.supB, payload: {} })).statusCode).toBe(404);
  });

  it('gives the Director an all-blocks overview, hidden from everyone else', async () => {
    const { h, reqA } = await campus();
    await app.inject({ method: 'POST', url: `/supervisor/requests/${reqA}/assign`, headers: h.supA, payload: {} });
    await app.inject({ method: 'POST', url: `/requests/${reqA}/confirm`, headers: h.stuA, payload: { rating: 2 } });
    // Fixed times: requested 6 min ago, assigned 4 min ago (2 min wait), confirmed 1 min ago (3 min to reply).
    const t = (minAgo: number) => new Date(Date.now() - minAgo * 60_000);
    await prisma.request.update({ where: { id: reqA }, data: { createdAt: t(6), assignedAt: t(4), completedAt: t(1) } });

    const res = await app.inject({ method: 'GET', url: '/director/overview?days=1', headers: h.dir });
    expect(res.statusCode).toBe(200);
    const body = res.json();
    expect(body.totals).toMatchObject({ requests: 2, done: 1, open: 1, supervisors: 2, lowRatings: 1 });
    const blockA = body.blocks.find((b: { blockName: string }) => b.blockName === 'A');
    expect(blockA).toMatchObject({ requests: 1, done: 1, doneRate: 100, avgRating: 2, supervisors: 1 });
    expect(blockA).toMatchObject({ avgAssignMinutes: 2, medianAssignMinutes: 2, slowestAssignMinutes: 2, avgStudentResponseMinutes: 3, studentConfirmed: 1, noStudentReply: 0 });

    expect((await app.inject({ method: 'GET', url: '/director/overview', headers: h.supA })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/director/overview', headers: h.stuA })).statusCode).toBe(404);
  });

  it("gives the daily Excel rows per block, with today's window and the block name", async () => {
    const { h, reqA, reqB } = await campus();
    const sup = await app.inject({ method: 'GET', url: '/supervisor/report?days=1', headers: h.supA });
    expect(sup.statusCode).toBe(200);
    expect(sup.json().items.map((r: { id: string }) => r.id)).toEqual([reqA]);
    expect(sup.json().items[0]).toMatchObject({ roomNumber: '301', blockName: 'A', floor: expect.any(Number) });

    const dir = await app.inject({ method: 'GET', url: '/supervisor/report?days=1', headers: h.dir });
    expect(dir.json().items.map((r: { id: string }) => r.id).sort()).toEqual([reqA, reqB].sort());
    expect((await app.inject({ method: 'GET', url: '/supervisor/report?days=0', headers: h.supA })).statusCode).toBe(400);
    expect((await app.inject({ method: 'GET', url: '/supervisor/report?days=400', headers: h.supA })).statusCode).toBe(400);
  });

  it("lets a supervisor approve students only in their own block; the Director in any", async () => {
    const { a, b, h } = await campus();
    const newA = await createStudent(prisma, { email: 'na@vitstudent.ac.in', roomId: a.room.id, profileStatus: 'PENDING_APPROVAL' });
    const newB = await createStudent(prisma, { email: 'nb@vitstudent.ac.in', roomId: b.room.id, profileStatus: 'PENDING_APPROVAL' });

    const listA = await app.inject({ method: 'GET', url: '/admin/profiles', headers: h.supA });
    expect(listA.statusCode).toBe(200);
    expect(listA.json().items.map((p: { userId: string }) => p.userId)).toEqual([newA.id]);

    expect((await app.inject({ method: 'POST', url: `/admin/profiles/${newB.id}/approve`, headers: h.supA })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/admin/profiles/${newA.id}/approve`, headers: h.supA })).statusCode).toBe(200);
    expect((await app.inject({ method: 'POST', url: `/admin/profiles/${newB.id}/reject`, headers: h.dir })).statusCode).toBe(200);

    // Managing supervisors and imports stays with the Director.
    expect((await app.inject({ method: 'GET', url: '/admin/supervisors', headers: h.supA })).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/admin/supervisors', headers: h.dir })).statusCode).toBe(200);
  });

  it('lets a supervisor decide room moves into or out of their block only', async () => {
    const { a, b, h, stuA } = await campus();
    const c = await createBlockAndRoom(prisma, 'C', '110');
    const intoB = await prisma.roomChangeRequest.create({ data: { userId: stuA.id, requestedRoomId: b.room.id } });
    const other = await createStudent(prisma, { email: 'o@vitstudent.ac.in', roomId: c.room.id });
    const elsewhere = await prisma.roomChangeRequest.create({ data: { userId: other.id, requestedRoomId: (await createBlockAndRoom(prisma, 'C', '111')).room.id } });

    const forA = await app.inject({ method: 'GET', url: '/admin/room-changes', headers: h.supA });
    expect(forA.json().items.map((r: { id: string }) => r.id)).toEqual([intoB.id]); // moving out of A
    const forB = await app.inject({ method: 'GET', url: '/admin/room-changes', headers: h.supB });
    expect(forB.json().items.map((r: { id: string }) => r.id)).toEqual([intoB.id]); // moving into B

    expect((await app.inject({ method: 'POST', url: `/admin/room-changes/${elsewhere.id}/approve`, headers: h.supA })).statusCode).toBe(404);
    expect((await app.inject({ method: 'POST', url: `/admin/room-changes/${intoB.id}/approve`, headers: h.supB })).statusCode).toBe(200);
    const moved = await prisma.studentProfile.findUnique({ where: { userId: stuA.id } });
    expect(moved?.roomId).toBe(b.room.id);
    expect((await app.inject({ method: 'POST', url: `/admin/room-changes/${elsewhere.id}/reject`, headers: h.dir })).statusCode).toBe(200);
    void a;
  });
});
