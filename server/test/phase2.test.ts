import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import {
  authHeadersForUser,
  createBlockAndRoom,
  createStaff,
  createStudent,
  resetDb,
} from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import type { GoogleTokenVerifier } from '../src/lib/google.js';
import type { Notifier, NotificationEvent, NotificationPayload } from '../src/modules/notifications/notifier.js';
import { autoCloseDeadline, isReminderHour, runAutoClose, startOfIstDay } from '../src/modules/jobs/autoClose.js';

describe('Phase 2: Feedback, Full Lifecycle, Admin, Imports, and Auto-Close', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const dispatched: Array<{ event: NotificationEvent; payload: NotificationPayload }> = [];

  const mockNotifier: Notifier = {
    async notify(event, payload) {
      dispatched.push({ event, payload });
    },
  };

  const mockVerifier: GoogleTokenVerifier = async (idToken) => {
    if (idToken === 'imported-student-token') {
      return {
        email: 'imported.2024@vitstudent.ac.in',
        name: 'Imported Student',
        emailVerified: true,
      };
    }
    throw new Error('Unexpected token');
  };

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({
      prisma,
      googleVerifier: mockVerifier,
      notifier: mockNotifier,
      logger: false,
    });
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

  it('supports cancel, could-not-complete, reopen window, and feedback with block/room isolation', async () => {
    const { block: blockA, room: roomA1 } = await createBlockAndRoom(prisma, 'A', '101');
    const { room: roomA2 } = await createBlockAndRoom(prisma, 'A', '102');
    const { block: blockB } = await createBlockAndRoom(prisma, 'B', '101');

    const s1 = await createStudent(prisma, { email: 's1@vitstudent.ac.in', roomId: roomA1.id });
    const s2 = await createStudent(prisma, { email: 's2@vitstudent.ac.in', roomId: roomA2.id });
    const supA = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA2', blockId: blockA.id });
    const supB = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supB2', blockId: blockB.id });

    const s1Auth = await authHeadersForUser(prisma, s1.id);
    const s2Auth = await authHeadersForUser(prisma, s2.id);
    const supAAuth = await authHeadersForUser(prisma, supA.id);
    const supBAuth = await authHeadersForUser(prisma, supB.id);

    // Create and cancel
    const c1 = await app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: s1Auth.authorization },
      payload: {},
    });
    expect(c1.statusCode).toBe(201);
    const cancelRes = await app.inject({
      method: 'POST',
      url: `/requests/${c1.json().id}/cancel`,
      headers: { authorization: s1Auth.authorization },
    });
    expect(cancelRes.statusCode).toBe(200);
    expect(cancelRes.json().status).toBe('CANCELLED');

    // Create -> assign -> could-not-complete
    const c2 = await app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: s1Auth.authorization },
      payload: {},
    });
    const req2Id = c2.json().id;

    await app.inject({
      method: 'POST',
      url: `/supervisor/requests/${req2Id}/assign`,
      headers: { authorization: supAAuth.authorization },
      payload: {},
    });

    const cncRes = await app.inject({
      method: 'POST',
      url: `/supervisor/requests/${req2Id}/could-not-complete`,
      headers: { authorization: supAAuth.authorization },
      payload: { reason: 'Room was locked' },
    });
    expect(cncRes.statusCode).toBe(200);
    expect(cncRes.json().status).toBe('COULD_NOT_COMPLETE');
    expect(cncRes.json().closeReason).toBe('Room was locked');

    // The supervisor can message, the student can't until it is cleaned; s2 and supB are blocked
    const fb1 = await app.inject({
      method: 'POST',
      url: `/requests/${req2Id}/feedback`,
      headers: { authorization: s1Auth.authorization },
      payload: { body: 'Sorry, we were in class' },
    });
    expect(fb1.json().error.code).toBe('FEEDBACK_NOT_ALLOWED'); // not cleaned

    const fbLink = await app.inject({
      method: 'POST',
      url: `/requests/${req2Id}/feedback`,
      headers: { authorization: s1Auth.authorization },
      payload: { body: 'Please see https://example.com/details' },
    });
    expect(fbLink.statusCode).toBe(400);

    const fb2 = await app.inject({
      method: 'POST',
      url: `/requests/${req2Id}/feedback`,
      headers: { authorization: supAAuth.authorization },
      payload: { body: 'Please submit again when available' },
    });
    expect(fb2.statusCode).toBe(201);

    const fbList = await app.inject({
      method: 'GET',
      url: `/requests/${req2Id}/feedback`,
      headers: { authorization: s1Auth.authorization },
    });
    expect(fbList.statusCode).toBe(200);
    expect(fbList.json().items).toHaveLength(1);
    expect(fbList.json().items[0].authorRole).toBe('SUPERVISOR');

    const fbOtherStudent = await app.inject({
      method: 'GET',
      url: `/requests/${req2Id}/feedback`,
      headers: { authorization: s2Auth.authorization },
    });
    expect(fbOtherStudent.statusCode).toBe(404);

    const fbOtherSup = await app.inject({
      method: 'POST',
      url: `/requests/${req2Id}/feedback`,
      headers: { authorization: supBAuth.authorization },
      payload: { body: 'Cross block' },
    });
    expect(fbOtherSup.statusCode).toBe(404);

    // Supervisor detail & stats
    const detail = await app.inject({
      method: 'GET',
      url: `/supervisor/requests/${req2Id}`,
      headers: { authorization: supAAuth.authorization },
    });
    expect(detail.statusCode).toBe(200);
    expect(detail.json().feedbackCount).toBe(1);

    const stats = await app.inject({
      method: 'GET',
      url: '/supervisor/stats',
      headers: { authorization: supAAuth.authorization },
    });
    expect(stats.statusCode).toBe(200);
    expect(stats.json().pendingCount).toBe(0);

    // Reopen within window and expired window
    const c3 = await app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: s1Auth.authorization },
      payload: {},
    });
    const req3Id = c3.json().id;
    await app.inject({
      method: 'POST',
      url: `/supervisor/requests/${req3Id}/assign`,
      headers: { authorization: supAAuth.authorization },
      payload: {},
    });
    await app.inject({
      method: 'POST',
      url: `/requests/${req3Id}/confirm`,
      headers: { authorization: s1Auth.authorization },
    });

    const reopenOk = await app.inject({
      method: 'POST',
      url: `/requests/${req3Id}/reopen`,
      headers: { authorization: s1Auth.authorization },
    });
    expect(reopenOk.statusCode).toBe(200);
    expect(reopenOk.json().status).toBe('PENDING');

    // Move to CLEANING_DONE with old closedAt -> reopen fails 409
    await prisma.request.update({
      where: { id: req3Id },
      data: {
        status: 'CLEANING_DONE',
        closedAt: new Date(Date.now() - 48 * 3600 * 1000),
      },
    });
    const reopenExpired = await app.inject({
      method: 'POST',
      url: `/requests/${req3Id}/reopen`,
      headers: { authorization: s1Auth.authorization },
    });
    expect(reopenExpired.statusCode).toBe(409);
  });

  it('auto-close deadline is midnight IST at the end of the day after assignment', () => {
    // 09:00 IST on 12 Dec = 03:30 UTC. Deadline: midnight IST starting 14 Dec = 18:30 UTC on 13 Dec.
    expect(autoCloseDeadline(new Date('2026-12-12T03:30:00Z'), 2).toISOString()).toBe('2026-12-13T18:30:00.000Z');
    // 23:50 IST on 12 Dec (18:20 UTC) is still 12 Dec in India: same deadline.
    expect(autoCloseDeadline(new Date('2026-12-12T18:20:00Z'), 2).toISOString()).toBe('2026-12-13T18:30:00.000Z');
    // 00:10 IST on 13 Dec (18:40 UTC on 12 Dec) is the next India day: one day later.
    expect(autoCloseDeadline(new Date('2026-12-12T18:40:00Z'), 2).toISOString()).toBe('2026-12-14T18:30:00.000Z');
    expect(startOfIstDay(new Date('2026-12-12T18:40:00Z')).toISOString()).toBe('2026-12-12T18:30:00.000Z');
  });

  it('sends reminders only between 8 AM and 8 PM India time', () => {
    expect(isReminderHour(new Date('2026-12-12T02:29:00Z'))).toBe(false); // 7:59 AM IST
    expect(isReminderHour(new Date('2026-12-12T02:30:00Z'))).toBe(true); // 8:00 AM IST
    expect(isReminderHour(new Date('2026-12-12T14:29:00Z'))).toBe(true); // 7:59 PM IST
    expect(isReminderHour(new Date('2026-12-12T14:30:00Z'))).toBe(false); // 8:00 PM IST
  });

  it('expires PENDING requests nobody assigned within the window', async () => {
    const { room } = await createBlockAndRoom(prisma, 'A', '201');
    const { room: room2 } = await createBlockAndRoom(prisma, 'A', '202');
    const s1 = await createStudent(prisma, { email: 'ex1@vitstudent.ac.in', roomId: room.id });
    const s2 = await createStudent(prisma, { email: 'ex2@vitstudent.ac.in', roomId: room2.id });
    const old = await prisma.request.create({
      data: { roomId: room.id, createdById: s1.id, status: 'PENDING', createdAt: new Date(Date.now() - 72 * 3600 * 1000) },
    });
    const recent = await prisma.request.create({
      data: { roomId: room2.id, createdById: s2.id, status: 'PENDING', createdAt: new Date(Date.now() - 60 * 1000) },
    });

    const result = await runAutoClose(prisma, mockNotifier);
    expect(result.expiredCount).toBe(1);

    const updatedOld = await prisma.request.findUniqueOrThrow({ where: { id: old.id } });
    expect(updatedOld.status).toBe('COULD_NOT_COMPLETE');
    expect(updatedOld.closeReason).toMatch(/No housekeeper was assigned in time/);
    expect(updatedOld.closedAt).not.toBeNull();
    const updatedRecent = await prisma.request.findUniqueOrThrow({ where: { id: recent.id } });
    expect(updatedRecent.status).toBe('PENDING');
  });

  it('auto-closes only stale ASSIGNED requests and records system event', async () => {
    const { room } = await createBlockAndRoom(prisma, 'A', '101');
    const { room: room2 } = await createBlockAndRoom(prisma, 'A', '102');
    const s1 = await createStudent(prisma, { email: 'ac1@vitstudent.ac.in', roomId: room.id });
    const s2 = await createStudent(prisma, { email: 'ac2@vitstudent.ac.in', roomId: room2.id });

    const stale = await prisma.request.create({
      data: {
        roomId: room.id,
        createdById: s1.id,
        status: 'ASSIGNED',
        assignedAt: new Date(Date.now() - 72 * 3600 * 1000),
      },
    });
    const fresh = await prisma.request.create({
      data: {
        roomId: room2.id,
        createdById: s2.id,
        status: 'ASSIGNED',
        assignedAt: new Date(Date.now() - 1 * 3600 * 1000),
      },
    });

    const result = await runAutoClose(prisma, mockNotifier);
    expect(result.closedCount).toBe(1);

    const updatedStale = await prisma.request.findUniqueOrThrow({ where: { id: stale.id } });
    expect(updatedStale.status).toBe('UNCONFIRMED');

    const updatedFresh = await prisma.request.findUniqueOrThrow({ where: { id: fresh.id } });
    expect(updatedFresh.status).toBe('ASSIGNED');

    const sysEvent = await prisma.requestEvent.findFirst({
      where: { requestId: stale.id, toStatus: 'UNCONFIRMED' },
    });
    expect(sysEvent).not.toBeNull();
    expect(sysEvent?.actorId).toBeNull();
  });

  it('handles admin imports idempotently, supervisor lifecycle, room changes, and audit log', async () => {
    const admin = await createStaff(prisma, { role: 'ADMIN', username: 'admin1' });
    const { block: bA, room: r101 } = await createBlockAndRoom(prisma, 'A', '101');
    const student = await createStudent(prisma, {
      email: 'rc@vitstudent.ac.in',
      roomId: r101.id,
    });
    const sup = await createStaff(prisma, {
      role: 'SUPERVISOR',
      username: 'sup_nonadmin',
      blockId: bA.id,
    });

    const adminAuth = await authHeadersForUser(prisma, admin.id);
    const studAuth = await authHeadersForUser(prisma, student.id);
    const supAuth = await authHeadersForUser(prisma, sup.id);

    // Non-admins get 404 on /admin/*
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/admin/blocks',
          headers: { authorization: studAuth.authorization },
        })
      ).statusCode,
    ).toBe(404);
    expect(
      (
        await app.inject({
          method: 'GET',
          url: '/admin/blocks',
          headers: { authorization: supAuth.authorization },
        })
      ).statusCode,
    ).toBe(404);

    // Idempotent room import
    const roomRows = [
      { block: 'MH C', number: '301' },
      { block: 'MH C', number: '302' },
    ];
    const impR1 = await app.inject({
      method: 'POST',
      url: '/admin/rooms/import',
      headers: { authorization: adminAuth.authorization },
      payload: { rows: roomRows },
    });
    expect(impR1.statusCode).toBe(200);
    expect(impR1.json()).toEqual({ created: 2, updated: 0, skipped: 0 });

    const impR2 = await app.inject({
      method: 'POST',
      url: '/admin/rooms/import',
      headers: { authorization: adminAuth.authorization },
      payload: { rows: roomRows },
    });
    expect(impR2.json()).toEqual({ created: 0, updated: 0, skipped: 2 });

    // Idempotent student import + later Google login
    const studRows = [
      {
        regNo: '24BCE9999',
        email: 'imported.2024@vitstudent.ac.in',
        name: 'Imported Student',
        block: 'MH C',
        room: '301',
      },
    ];
    const impS1 = await app.inject({
      method: 'POST',
      url: '/admin/students/import',
      headers: { authorization: adminAuth.authorization },
      payload: { rows: studRows },
    });
    expect(impS1.statusCode).toBe(200);
    expect(impS1.json()).toEqual({ created: 1, updated: 0, skipped: 0 });

    const impS2 = await app.inject({
      method: 'POST',
      url: '/admin/students/import',
      headers: { authorization: adminAuth.authorization },
      payload: { rows: studRows },
    });
    expect(impS2.json()).toEqual({ created: 0, updated: 0, skipped: 1 });

    const gLogin = await app.inject({
      method: 'POST',
      url: '/auth/google',
      payload: { idToken: 'imported-student-token', client: 'android' },
    });
    expect(gLogin.statusCode).toBe(200);
    expect(gLogin.json().profileStatus).toBe('VERIFIED');

    // Room change request -> approve
    const room302 = await prisma.room.findFirstOrThrow({
      where: { number: '302', block: { name: 'MH C' } },
    });
    const rcRes = await app.inject({
      method: 'POST',
      url: '/me/room-change',
      headers: { authorization: studAuth.authorization },
      payload: { requestedRoomId: room302.id },
    });
    expect(rcRes.statusCode).toBe(201);
    const rcId = rcRes.json().id;

    const rcApprove = await app.inject({
      method: 'POST',
      url: `/admin/room-changes/${rcId}/approve`,
      headers: { authorization: adminAuth.authorization },
    });
    expect(rcApprove.statusCode).toBe(200);

    const updatedProfile = await prisma.studentProfile.findUniqueOrThrow({
      where: { userId: student.id },
    });
    expect(updatedProfile.roomId).toBe(room302.id);

    // Create supervisor -> reset password -> deactivate
    const supCreate = await app.inject({
      method: 'POST',
      url: '/admin/supervisors',
      headers: { authorization: adminAuth.authorization },
      payload: { username: 'supC_new', name: 'Sup C', blockId: bA.id },
    });
    expect(supCreate.statusCode).toBe(201);
    expect(supCreate.json().temporaryPassword).toBeTypeOf('string');
    const newSupId = supCreate.json().supervisor.id;

    const resetRes = await app.inject({
      method: 'POST',
      url: `/admin/supervisors/${newSupId}/reset-password`,
      headers: { authorization: adminAuth.authorization },
    });
    expect(resetRes.statusCode).toBe(200);

    const deactRes = await app.inject({
      method: 'PATCH',
      url: `/admin/users/${newSupId}/active`,
      headers: { authorization: adminAuth.authorization },
      payload: { isActive: false },
    });
    expect(deactRes.statusCode).toBe(200);

    const auditRes = await app.inject({
      method: 'GET',
      url: '/admin/audit',
      headers: { authorization: adminAuth.authorization },
    });
    expect(auditRes.statusCode).toBe(200);
    expect(auditRes.json().total).toBeGreaterThanOrEqual(5);
  });
});
