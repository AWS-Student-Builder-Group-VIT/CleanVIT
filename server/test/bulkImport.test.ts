import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

/** 1 -> A, 27 -> AA: names can't have numbers in them. */
const letters = (n: number): string => (n ? letters(Math.floor((n - 1) / 26)) + String.fromCharCode(65 + ((n - 1) % 26)) : '');

const row = (n: number, extra: object = {}) => ({
  regNo: `99BCE${String(n).padStart(4, '0')}`,
  email: `bulk${n}@vitstudent.ac.in`,
  name: `Student ${letters(n)}`,
  block: 'MH T',
  room: String(1701 + (n % 40)),
  ...extra,
});

describe('Superadmin bulk student import', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let headers: { authorization: string };

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    app = await buildApp({
      prisma,
      notifier: { notify: async () => {} },
      logger: false,
      googleVerifier: async (idToken: string) => ({ email: idToken, name: 'GOOGLE NAME' }) as never,
    });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });
  beforeEach(async () => {
    await resetDb(prisma);
    headers = await authHeadersForUser(prisma, (await createStaff(prisma, { role: 'SUPERADMIN', username: 'bulkdir' })).id);
    const rooms = Array.from({ length: 40 }, (_, i) => ({ block: 'MH T', number: String(1701 + i) }));
    const res = await sendRooms([...rooms, { block: 'MH-T-block', number: '1801' }], true);
    expect(res).toEqual({ created: 41, updated: 0, skipped: 0, failed: [] });
  });

  const sendRooms = async (rows: object[], addBlocks?: boolean) =>
    (await app.inject({ method: 'POST', url: '/superadmin/rooms/import', headers, payload: { rows, addBlocks } })).json();

  it('adds new blocks from a rooms file only when asked, and never reopens a closed one', async () => {
    const rows = [{ block: 'lh u', number: '101' }, { block: 'MH V-block', number: '101' }];
    expect((await sendRooms(rows)).failed).toHaveLength(2);
    expect(await prisma.block.count()).toBe(1);
    await prisma.block.create({ data: { name: 'MH V', closedAt: new Date() } });
    expect(await sendRooms(rows, true)).toEqual({ created: 1, updated: 0, skipped: 0, failed: [{ row: 2, reason: 'There is no open block MH V' }] });
    const res = await send([row(1, { block: 'MH V', room: '101' }), row(2, { room: '1999' }), row(3, { block: 'LH U block', room: '101' })]);
    expect(res.succeeded).toBe(1);
    expect(res.failed.map((f: { reason: string }) => f.reason)).toEqual(['There is no open block MH V', 'There is no room 1999 in block MH T']);
  });

  const send = async (rows: object[]) => {
    const res = await app.inject({ method: 'POST', url: '/superadmin/students/import', headers, payload: { rows } });
    expect(res.statusCode, res.body.slice(0, 200)).toBe(200);
    return res.json();
  };
  const students = async (query: string) => (await app.inject({ method: 'GET', url: `/superadmin/students?${query}`, headers })).json();

  it('takes 1,000 rows at once, sets the floor, and changes nothing the second time', async () => {
    const rows = Array.from({ length: 1000 }, (_, i) => row(i + 1));
    expect(await send(rows)).toEqual({ succeeded: 1000, created: 1000, updated: 0, unchanged: 0, failed: [] });
    expect(await send(rows)).toEqual({ succeeded: 1000, created: 0, updated: 0, unchanged: 1000, failed: [] });
    expect(await prisma.studentProfile.count()).toBe(1000);
    expect(await prisma.room.findFirstOrThrow({ where: { number: '1740' } })).toMatchObject({ floor: 17 });
  });

  it('fills in the hostel details when the student signs in with Google', async () => {
    await send([row(1, { email: 'Asha.2026@vitstudent.ac.in', name: 'Asha Nair', block: 'mh t', room: '1705' })]);
    const login = await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: 'asha.2026@vitstudent.ac.in', client: 'android' } });
    expect(login.json().profileStatus).toBe('VERIFIED');
    const me = await app.inject({ method: 'GET', url: '/me', headers: { authorization: `Bearer ${login.json().token}` } });
    expect(me.json()).toMatchObject({ name: 'Asha Nair', profile: { blockName: 'MH T', roomNumber: '1705', status: 'VERIFIED' } });

    const other = await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: 'notlisted@vitstudent.ac.in', client: 'android' } });
    expect(other.json().profileStatus).toBe('NONE');
    // Added to the list afterwards: the same account now has its room.
    expect(await send([row(2, { email: 'notlisted@vitstudent.ac.in' })])).toMatchObject({ created: 0, updated: 1 });
  });

  it('asks the student to confirm the details once, and again after a room change', async () => {
    await send([row(1)]);
    const login = await app.inject({ method: 'POST', url: '/auth/google', payload: { idToken: 'bulk1@vitstudent.ac.in', client: 'android' } });
    const auth = { authorization: `Bearer ${login.json().token}` };
    const profile = async () => (await app.inject({ method: 'GET', url: '/me', headers: auth })).json().profile;
    const confirm = async (roomId: string) =>
      (await app.inject({ method: 'POST', url: '/me/profile/confirm', headers: auth, payload: { roomId } })).statusCode;

    const first = await profile();
    expect(first).toMatchObject({ confirmed: false, regNo: '99BCE0001' });
    expect(first).not.toHaveProperty('regNoEnc');
    expect(await confirm(first.roomId)).toBe(204);
    expect(await profile()).toMatchObject({ confirmed: true });

    await send([row(1, { room: '1801' })]);
    const moved = await profile();
    expect(moved).toMatchObject({ confirmed: false, roomNumber: '1801' });
    // The old room was on screen when the office moved them.
    expect(await confirm(first.roomId)).toBe(409);
    expect(await confirm(moved.roomId)).toBe(204);
    expect((await app.inject({ method: 'POST', url: '/me/profile/confirm', headers, payload: { roomId: moved.roomId } })).statusCode).toBe(404);
  });

  it('moves students to new rooms and keeps a reg no the file leaves out', async () => {
    await send([row(1), row(2)]);
    expect(await send([row(1, { room: '1801', regNo: '' }), row(2)])).toMatchObject({ updated: 1, unchanged: 1 });
    const { items } = await students('q=bulk1@vitstudent.ac.in');
    expect(items).toHaveLength(1);
    expect(items[0]).toMatchObject({ regNo: '99BCE0001', roomNumber: '1801' });
    expect((await students('q=99bce0002')).items[0]).toMatchObject({ email: 'bulk2@vitstudent.ac.in' });
  });

  it('reports bad rows by number and still imports the rest', async () => {
    const { room } = await createBlockAndRoom(prisma, 'A', '101');
    await createStudent(prisma, { email: 'old2026@vitstudent.ac.in', roomId: room.id });
    const res = await send([
      row(1),
      row(2, { email: 'nope' }),
      row(3, { email: 'x@gmail.com' }),
      row(4, { name: ' ' }),
      row(5, { room: '' }),
      row(6, { email: 'bulk1@vitstudent.ac.in' }),
      row(7, { regNo: '99BCE0001' }),
      row(8),
    ]);
    expect(res).toMatchObject({ succeeded: 2, created: 2 });
    expect(res.failed.map((f: { row: number }) => f.row)).toEqual([2, 3, 4, 5, 6, 7]);
    expect((await send([row(9, { regNo: '99BCE0001' })])).failed[0].reason).toMatch(/Another student/);
    expect(await prisma.user.count({ where: { role: 'STUDENT' } })).toBe(3);
  });

  it('is for the Superadmin only', async () => {
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'bulksup' });
    const res = await app.inject({ method: 'POST', url: '/superadmin/students/import', headers: await authHeadersForUser(prisma, sup.id), payload: { rows: [row(1)] } });
    expect(res.statusCode).toBe(404);
  });
});
