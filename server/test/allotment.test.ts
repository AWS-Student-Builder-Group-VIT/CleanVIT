import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import type { Notifier } from '../src/modules/notifications/notifier.js';
import { makeAllotmentCode, readAllotmentCode } from '../src/lib/allotmentCode.js';
import { decrypt } from '../src/lib/crypto.js';

describe('Allotment QR codes', () => {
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

  const row = { regNo: '22bce1234', email: 'Rahul.Kumar2022@vitstudent.ac.in', name: 'Rahul Kumar', block: 'a', room: '418' };

  it('seals the details: they round-trip, and an edited code is refused', () => {
    setupTestEnv();
    const code = makeAllotmentCode({ ...row, block: 'A' });
    expect(code).not.toContain('418');
    expect(code).not.toContain('Rahul');
    const a = readAllotmentCode(code)!;
    expect(a).toMatchObject({ regNo: '22BCE1234', email: 'rahul.kumar2022@vitstudent.ac.in', block: 'A', room: '418' });
    const i = code.length - 5;
    const flipped = code.slice(0, i) + (code[i] === 'A' ? 'B' : 'A') + code.slice(i + 1);
    expect(readAllotmentCode(flipped)).toBeNull();
    expect(readAllotmentCode('hello')).toBeNull();
  });

  it('lets only the Director make codes, and reports rows it cannot use', async () => {
    await createBlockAndRoom(prisma, 'A', '418');
    const dir = await createStaff(prisma, { role: 'SUPERADMIN', username: 'mhdirector' });
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA' });
    const payload = { rows: [row, { ...row, room: '999' }, { ...row, email: 'nope' }, { ...row, name: '' }] };

    const denied = await app.inject({ method: 'POST', url: '/director/allotment-codes', headers: await authHeadersForUser(prisma, sup.id), payload });
    expect(denied.statusCode).toBeGreaterThanOrEqual(403);

    const res = await app.inject({ method: 'POST', url: '/director/allotment-codes', headers: await authHeadersForUser(prisma, dir.id), payload });
    expect(res.statusCode).toBe(200);
    const items = res.json().items as { code: string | null; problem: string | null }[];
    expect(items.map((x) => x.problem)).toEqual([null, 'ROOM_NOT_FOUND', 'BAD_EMAIL', 'MISSING_FIELDS']);
    // Block typed as "a" is stored with the database's spelling.
    expect(readAllotmentCode(items[0]!.code!)!.block).toBe('A');
  });

  it("sets the student's room, verified, when they scan their own code", async () => {
    const { room } = await createBlockAndRoom(prisma, 'A', '418');
    const other = await createBlockAndRoom(prisma, 'B', '101');
    const stu = await createStudent(prisma, { email: 'rahul.kumar2022@vitstudent.ac.in', roomId: other.room.id, profileStatus: 'PENDING_APPROVAL' });
    const h = await authHeadersForUser(prisma, stu.id);
    const code = makeAllotmentCode({ ...row, block: 'A' });

    const preview = await app.inject({ method: 'POST', url: '/me/allotment/preview', headers: h, payload: { code } });
    expect(preview.statusCode).toBe(200);
    expect(preview.json()).toMatchObject({ isYours: true, roomExists: true, regNo: '22BCE1234', blockName: 'A', roomNumber: '418' });

    const claim = await app.inject({ method: 'POST', url: '/me/allotment', headers: h, payload: { code } });
    expect(claim.statusCode).toBe(200);
    expect(claim.json()).toMatchObject({ roomId: room.id, status: 'VERIFIED', source: 'CSV' });
    const p = await prisma.studentProfile.findUniqueOrThrow({ where: { userId: stu.id } });
    expect(decrypt(p.regNoEnc!)).toBe('22BCE1234');
    expect((await prisma.user.findUniqueOrThrow({ where: { id: stu.id } })).name).toBe('Rahul Kumar');

    // Scanning again is fine.
    expect((await app.inject({ method: 'POST', url: '/me/allotment', headers: h, payload: { code } })).statusCode).toBe(200);
  });

  it("refuses someone else's code, a garbage code, and a reg no already in use", async () => {
    await createBlockAndRoom(prisma, 'A', '418');
    const thief = await createStudent(prisma, { email: 'someone.else@vitstudent.ac.in' });
    const h = await authHeadersForUser(prisma, thief.id);
    const code = makeAllotmentCode({ ...row, block: 'A' });

    const preview = await app.inject({ method: 'POST', url: '/me/allotment/preview', headers: h, payload: { code } });
    expect(preview.json()).toMatchObject({ isYours: false, regNo: '', name: '' });
    const stolen = await app.inject({ method: 'POST', url: '/me/allotment', headers: h, payload: { code } });
    expect(stolen.statusCode).toBe(403);
    expect(stolen.json().error.code).toBe('ALLOTMENT_NOT_YOURS');

    const bad = await app.inject({ method: 'POST', url: '/me/allotment', headers: h, payload: { code: 'A1.abc' } });
    expect(bad.statusCode).toBe(400);
    expect(bad.json().error.code).toBe('BAD_ALLOTMENT_CODE');

    // The real owner's reg no is already on another account.
    const owner = await createStudent(prisma, { email: 'rahul.kumar2022@vitstudent.ac.in' });
    const first = makeAllotmentCode({ ...row, email: 'someone.else@vitstudent.ac.in', block: 'A' });
    expect((await app.inject({ method: 'POST', url: '/me/allotment', headers: h, payload: { code: first } })).statusCode).toBe(200);
    const dup = await app.inject({ method: 'POST', url: '/me/allotment', headers: await authHeadersForUser(prisma, owner.id), payload: { code } });
    expect(dup.statusCode).toBe(409);
    expect(dup.json().error.code).toBe('REG_NO_IN_USE');
  });
});
