import { Writable } from 'node:stream';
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
import { buildApp, REDACT_PATHS } from '../src/app.js';
import { AppError } from '../src/lib/errors.js';
import type { GoogleTokenVerifier } from '../src/lib/google.js';

describe('Phase 1: Auth, Permissions, and Core State Machine', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;

  const mockVerifier: GoogleTokenVerifier = async (idToken) => {
    if (idToken === 'valid-student-token') {
      return { email: 'new.student@vitstudent.ac.in', name: 'New Student', emailVerified: true };
    }
    if (idToken === 'unverified-email') {
      throw new AppError(401, 'EMAIL_NOT_VERIFIED', 'Google email must be verified');
    }
    if (idToken === 'wrong-domain') {
      throw new AppError(403, 'DOMAIN_NOT_ALLOWED', 'Email domain is not allowed');
    }
    throw new AppError(401, 'INVALID_GOOGLE_TOKEN', 'Invalid or expired Google ID token');
  };

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, googleVerifier: mockVerifier, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  describe('Auth & Security', () => {
    it('supports Google login for web (cookie) and android (token), storing only hashed token', async () => {
      const webRes = await app.inject({
        method: 'POST',
        url: '/auth/google',
        payload: { idToken: 'valid-student-token', client: 'web' },
      });
      expect(webRes.statusCode).toBe(200);
      const webJson = webRes.json();
      expect(webJson.user.role).toBe('STUDENT');
      expect(webJson.profileStatus).toBe('NONE');
      expect(webJson.token).toBeUndefined();
      expect(webRes.headers['set-cookie']).toBeDefined();

      const androidRes = await app.inject({
        method: 'POST',
        url: '/auth/google',
        payload: { idToken: 'valid-student-token', client: 'android' },
      });
      expect(androidRes.statusCode).toBe(200);
      const androidJson = androidRes.json();
      expect(androidJson.token).toBeTypeOf('string');

      const sessions = await prisma.session.findMany();
      expect(sessions).toHaveLength(2);
      for (const s of sessions) {
        expect(s.tokenHash).not.toBe(androidJson.token);
        expect(s.tokenHash).toHaveLength(64);
      }

      // Email must not be stored in plaintext
      const user = await prisma.user.findUniqueOrThrow({ where: { id: webJson.user.id } });
      expect(user.emailEnc?.startsWith('v1:')).toBe(true);
      expect(user.emailEnc).not.toContain('new.student@vitstudent.ac.in');
    });

    it('rejects unverified, wrong-domain, and invalid Google tokens', async () => {
      const r1 = await app.inject({
        method: 'POST',
        url: '/auth/google',
        payload: { idToken: 'unverified-email', client: 'android' },
      });
      expect(r1.statusCode).toBe(401);

      const r2 = await app.inject({
        method: 'POST',
        url: '/auth/google',
        payload: { idToken: 'wrong-domain', client: 'android' },
      });
      expect(r2.statusCode).toBe(403);

      const r3 = await app.inject({
        method: 'POST',
        url: '/auth/google',
        payload: { idToken: 'expired-or-wrong-aud', client: 'android' },
      });
      expect(r3.statusCode).toBe(401);
    });

    it('handles staff login, generic errors, lockout after 10 failures, and password change session revocation', async () => {
      const { block } = await createBlockAndRoom(prisma, 'A', '101');
      const sup = await createStaff(prisma, {
        role: 'SUPERVISOR',
        username: 'supA',
        password: 'InitialPassword123!',
        blockId: block.id,
      });

      const unknownRes = await app.inject({
        method: 'POST',
        url: '/auth/staff/login',
        payload: { username: 'nonexistent', password: 'SomePassword123!' },
      });
      expect(unknownRes.statusCode).toBe(401);
      expect(unknownRes.json().error.message).toBe('Invalid username or password');

      // 10 failed attempts -> lockout
      for (let i = 0; i < 10; i++) {
        const failRes = await app.inject({
          method: 'POST',
          url: '/auth/staff/login',
          payload: { username: 'supA', password: 'WrongPassword123!' },
        });
        expect(failRes.statusCode).toBe(401);
        expect(failRes.json().error.message).toBe('Invalid username or password');
      }

      const lockedUser = await prisma.user.findUniqueOrThrow({ where: { id: sup.id } });
      expect(lockedUser.lockedUntil).not.toBeNull();

      const auditLock = await prisma.auditLog.findFirst({
        where: { action: 'LOGIN_LOCKOUT', target: sup.id },
      });
      expect(auditLock).not.toBeNull();

      // Even with correct password, locked user is rejected
      const lockedAttempt = await app.inject({
        method: 'POST',
        url: '/auth/staff/login',
        payload: { username: 'supA', password: 'InitialPassword123!' },
      });
      expect(lockedAttempt.statusCode).toBe(401);

      // Unlock and test password change revoking other sessions
      await prisma.user.update({
        where: { id: sup.id },
        data: { failedLogins: 0, lockedUntil: null },
      });

      const sess1 = await authHeadersForUser(prisma, sup.id);
      const sess2 = await authHeadersForUser(prisma, sup.id);

      const changeRes = await app.inject({
        method: 'POST',
        url: '/auth/change-password',
        headers: { authorization: sess1.authorization },
        payload: {
          currentPassword: 'InitialPassword123!',
          newPassword: 'BrandNewPassword456!',
        },
      });
      expect(changeRes.statusCode).toBe(200);

      // sess1 still works, sess2 is revoked
      const me1 = await app.inject({
        method: 'GET',
        url: '/me',
        headers: { authorization: sess1.authorization },
      });
      expect(me1.statusCode).toBe(200);

      const me2 = await app.inject({
        method: 'GET',
        url: '/me',
        headers: { authorization: sess2.authorization },
      });
      expect(me2.statusCode).toBe(401);
    });

    it('restricts mustChangePassword users to change-password and logout only', async () => {
      const { block } = await createBlockAndRoom(prisma, 'A', '101');
      const sup = await createStaff(prisma, {
        role: 'SUPERVISOR',
        username: 'supTemp',
        password: 'TempPassword123!',
        blockId: block.id,
        mustChangePassword: true,
      });
      const auth = await authHeadersForUser(prisma, sup.id);

      const blockedMe = await app.inject({
        method: 'GET',
        url: '/me',
        headers: { authorization: auth.authorization },
      });
      expect(blockedMe.statusCode).toBe(403);

      const blockedSup = await app.inject({
        method: 'GET',
        url: '/supervisor/requests',
        headers: { authorization: auth.authorization },
      });
      expect(blockedSup.statusCode).toBe(403);

      const changeOk = await app.inject({
        method: 'POST',
        url: '/auth/change-password',
        headers: { authorization: auth.authorization },
        payload: {
          currentPassword: 'TempPassword123!',
          newPassword: 'UpdatedStaffPass123!',
        },
      });
      expect(changeOk.statusCode).toBe(200);

      const nowAllowed = await app.inject({
        method: 'GET',
        url: '/me',
        headers: { authorization: auth.authorization },
      });
      expect(nowAllowed.statusCode).toBe(200);
    });

    it('rejects deactivated users on existing sessions', async () => {
      const { room } = await createBlockAndRoom(prisma, 'A', '101');
      const student = await createStudent(prisma, {
        email: 'deact@vitstudent.ac.in',
        roomId: room.id,
      });
      const auth = await authHeadersForUser(prisma, student.id);

      await prisma.user.update({
        where: { id: student.id },
        data: { isActive: false },
      });

      const res = await app.inject({
        method: 'GET',
        url: '/me',
        headers: { authorization: auth.authorization },
      });
      expect(res.statusCode).toBe(401);
    });

    it('enforces CSRF Origin check for cookie-authenticated mutations', async () => {
      const { room } = await createBlockAndRoom(prisma, 'A', '101');
      const student = await createStudent(prisma, {
        email: 'csrf@vitstudent.ac.in',
        roomId: room.id,
      });
      const auth = await authHeadersForUser(prisma, student.id);

      const noOrigin = await app.inject({
        method: 'POST',
        url: '/requests',
        cookies: { cleanvit_session: auth.token },
        payload: { note: 'No origin header' },
      });
      expect(noOrigin.statusCode).toBe(403);

      const badOrigin = await app.inject({
        method: 'POST',
        url: '/requests',
        headers: { origin: 'https://evil.example.com' },
        cookies: { cleanvit_session: auth.token },
        payload: { note: 'Bad origin' },
      });
      expect(badOrigin.statusCode).toBe(403);

      const goodOrigin = await app.inject({
        method: 'POST',
        url: '/requests',
        headers: { origin: 'http://localhost:5173' },
        cookies: { cleanvit_session: auth.token },
        payload: { note: 'Good origin' },
      });
      expect(goodOrigin.statusCode).toBe(201);
    });

    it('redacts passwords, tokens, and cookies from logs', async () => {
      const logs: string[] = [];
      const stream = new Writable({
        write(chunk, _encoding, callback) {
          logs.push(chunk.toString());
          callback();
        },
      });

      const loggedApp = await buildApp({
        prisma,
        googleVerifier: mockVerifier,
        logger: {
          level: 'info',
          redact: { paths: REDACT_PATHS, censor: '[REDACTED]' },
          stream,
        },
      });
      await loggedApp.ready();

      const { block } = await createBlockAndRoom(prisma, 'A', '101');
      await createStaff(prisma, {
        role: 'SUPERVISOR',
        username: 'logsup',
        password: 'SuperSecretLoginPass99!',
        blockId: block.id,
      });

      const loginRes = await loggedApp.inject({
        method: 'POST',
        url: '/auth/staff/login',
        payload: { username: 'logsup', password: 'SuperSecretLoginPass99!' },
      });
      expect(loginRes.statusCode).toBe(200);

      const allLogs = logs.join('\n');
      expect(allLogs).not.toContain('SuperSecretLoginPass99!');
      await loggedApp.close();
    });
  });

  describe('Permissions & Authorization', () => {
    it('returns 401 for unauthenticated calls to protected routes', async () => {
      const protectedRoutes: Array<{
        method: 'GET' | 'POST' | 'PUT';
        url: string;
        payload?: Record<string, unknown>;
      }> = [
        { method: 'GET', url: '/me' },
        {
          method: 'PUT',
          url: '/me/profile',
          payload: { roomId: '00000000-0000-0000-0000-000000000000' },
        },
        { method: 'GET', url: '/blocks' },
        { method: 'POST', url: '/requests', payload: {} },
        { method: 'GET', url: '/requests' },
        { method: 'GET', url: '/supervisor/requests' },
      ];

      for (const route of protectedRoutes) {
        const res = await app.inject({
          method: route.method,
          url: route.url,
          ...(route.payload ? { payload: route.payload } : {}),
        });
        expect(res.statusCode).toBe(401);
      }
    });

    it('isolates supervisors to their own block and rejects blockId overrides', async () => {
      const { block: blockA, room: roomA } = await createBlockAndRoom(prisma, 'A', '101');
      const { block: blockB, room: roomB } = await createBlockAndRoom(prisma, 'B', '101');

      const studentB = await createStudent(prisma, {
        email: 'studb@vitstudent.ac.in',
        roomId: roomB.id,
      });
      const supA = await createStaff(prisma, {
        role: 'SUPERVISOR',
        username: 'supA_iso',
        blockId: blockA.id,
      });

      const studBAuth = await authHeadersForUser(prisma, studentB.id);
      const supAAuth = await authHeadersForUser(prisma, supA.id);

      const reqB = await app.inject({
        method: 'POST',
        url: '/requests',
        headers: { authorization: studBAuth.authorization },
        payload: { note: 'Block B request' },
      });
      expect(reqB.statusCode).toBe(201);
      const reqBId = reqB.json().id;

      // Supervisor A listing with ?blockId=blockB still only sees Block A (empty)
      const listRes = await app.inject({
        method: 'GET',
        url: `/supervisor/requests?blockId=${blockB.id}`,
        headers: { authorization: supAAuth.authorization },
      });
      expect(listRes.statusCode).toBe(200);
      expect(listRes.json().items).toHaveLength(0);

      // Supervisor A cannot assign Block B request -> 404
      const assignRes = await app.inject({
        method: 'POST',
        url: `/supervisor/requests/${reqBId}/assign`,
        headers: { authorization: supAAuth.authorization },
        payload: {},
      });
      expect(assignRes.statusCode).toBe(404);

      // Student cannot call /supervisor/* -> 404
      const studCallSup = await app.inject({
        method: 'GET',
        url: '/supervisor/requests',
        headers: { authorization: studBAuth.authorization },
      });
      expect(studCallSup.statusCode).toBe(404);

      void roomA;
    });

    it('isolates students to their own room and blocks unverified students', async () => {
      const { room: room1 } = await createBlockAndRoom(prisma, 'A', '101');
      const { room: room2 } = await createBlockAndRoom(prisma, 'A', '102');

      const s1 = await createStudent(prisma, {
        email: 's1@vitstudent.ac.in',
        roomId: room1.id,
      });
      const s2 = await createStudent(prisma, {
        email: 's2@vitstudent.ac.in',
        roomId: room2.id,
      });
      const unverified = await createStudent(prisma, {
        email: 'unv@vitstudent.ac.in',
        roomId: room1.id,
        profileStatus: 'PENDING_APPROVAL',
      });

      const s1Auth = await authHeadersForUser(prisma, s1.id);
      const s2Auth = await authHeadersForUser(prisma, s2.id);
      const unvAuth = await authHeadersForUser(prisma, unverified.id);

      const unvCreate = await app.inject({
        method: 'POST',
        url: '/requests',
        headers: { authorization: unvAuth.authorization },
        payload: {},
      });
      expect(unvCreate.statusCode).toBe(403);

      const created = await app.inject({
        method: 'POST',
        url: '/requests',
        headers: { authorization: s1Auth.authorization },
        payload: {},
      });
      expect(created.statusCode).toBe(201);
      const reqId = created.json().id;

      // s2 cannot read or confirm s1's room request
      const s2Read = await app.inject({
        method: 'GET',
        url: `/requests/${reqId}`,
        headers: { authorization: s2Auth.authorization },
      });
      expect(s2Read.statusCode).toBe(404);

      const s2Confirm = await app.inject({
        method: 'POST',
        url: `/requests/${reqId}/confirm`,
        headers: { authorization: s2Auth.authorization },
      });
      expect(s2Confirm.statusCode).toBe(404);
    });
  });

  describe('State Machine & Concurrency', () => {
    it('runs create -> assign -> roommate confirm and records RequestEvents', async () => {
      const { block, room } = await createBlockAndRoom(prisma, 'A', '101');
      const roommate1 = await createStudent(prisma, {
        email: 'rm1@vitstudent.ac.in',
        roomId: room.id,
      });
      const roommate2 = await createStudent(prisma, {
        email: 'rm2@vitstudent.ac.in',
        roomId: room.id,
      });
      const sup = await createStaff(prisma, {
        role: 'SUPERVISOR',
        username: 'supA_sm',
        blockId: block.id,
      });

      const rm1Auth = await authHeadersForUser(prisma, roommate1.id);
      const rm2Auth = await authHeadersForUser(prisma, roommate2.id);
      const supAuth = await authHeadersForUser(prisma, sup.id);

      // Cannot confirm before assigned
      const createRes = await app.inject({
        method: 'POST',
        url: '/requests',
        headers: { authorization: rm1Auth.authorization },
        payload: { note: 'Sweep and mop' },
      });
      expect(createRes.statusCode).toBe(201);
      const reqId = createRes.json().id;

      const earlyConfirm = await app.inject({
        method: 'POST',
        url: `/requests/${reqId}/confirm`,
        headers: { authorization: rm2Auth.authorization },
      });
      expect(earlyConfirm.statusCode).toBe(409);

      const assignRes = await app.inject({
        method: 'POST',
        url: `/supervisor/requests/${reqId}/assign`,
        headers: { authorization: supAuth.authorization },
        payload: { note: 'Assigned to Ramu' },
      });
      expect(assignRes.statusCode).toBe(200);
      expect(assignRes.json().status).toBe('ASSIGNED');

      // Roommate 2 confirms
      const confirmRes = await app.inject({
        method: 'POST',
        url: `/requests/${reqId}/confirm`,
        headers: { authorization: rm2Auth.authorization },
      });
      expect(confirmRes.statusCode).toBe(200);
      expect(confirmRes.json().status).toBe('CLEANING_DONE');

      const detailRes = await app.inject({
        method: 'GET',
        url: `/requests/${reqId}`,
        headers: { authorization: rm1Auth.authorization },
      });
      expect(detailRes.statusCode).toBe(200);
      expect(detailRes.json().events).toHaveLength(3);
    });

    it('handles concurrent POST /requests and concurrent assign cleanly', async () => {
      const { block, room } = await createBlockAndRoom(prisma, 'A', '101');
      const rm1 = await createStudent(prisma, {
        email: 'c1@vitstudent.ac.in',
        roomId: room.id,
      });
      const rm2 = await createStudent(prisma, {
        email: 'c2@vitstudent.ac.in',
        roomId: room.id,
      });
      const sup = await createStaff(prisma, {
        role: 'SUPERVISOR',
        username: 'sup_conc',
        blockId: block.id,
      });

      const a1 = await authHeadersForUser(prisma, rm1.id);
      const a2 = await authHeadersForUser(prisma, rm2.id);
      const supAuth = await authHeadersForUser(prisma, sup.id);

      const [r1, r2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: '/requests',
          headers: { authorization: a1.authorization },
          payload: {},
        }),
        app.inject({
          method: 'POST',
          url: '/requests',
          headers: { authorization: a2.authorization },
          payload: {},
        }),
      ]);

      const statuses = [r1.statusCode, r2.statusCode].sort();
      expect(statuses).toEqual([201, 409]);

      const createdId = r1.statusCode === 201 ? r1.json().id : r2.json().id;
      const conflictBody = r1.statusCode === 409 ? r1.json() : r2.json();
      expect(conflictBody.error.details.existingRequestId).toBe(createdId);

      const [as1, as2] = await Promise.all([
        app.inject({
          method: 'POST',
          url: `/supervisor/requests/${createdId}/assign`,
          headers: { authorization: supAuth.authorization },
          payload: {},
        }),
        app.inject({
          method: 'POST',
          url: `/supervisor/requests/${createdId}/assign`,
          headers: { authorization: supAuth.authorization },
          payload: {},
        }),
      ]);

      expect([as1.statusCode, as2.statusCode].sort()).toEqual([200, 409]);
    });
  });
});
