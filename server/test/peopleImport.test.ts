import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

describe('Import of people, and checking a file before saving it', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let admin: string;

  const auth = async (id: string) => (await authHeadersForUser(prisma, id)).authorization;
  const send = (what: string, rows: object[], more: object = {}, authorization = admin) =>
    app.inject({ method: 'POST', url: `/superadmin/${what}`, headers: { authorization }, payload: { rows, ...more } });
  const ok = async (what: string, rows: object[], more?: object) => {
    const res = await send(what, rows, more);
    expect(res.statusCode, res.body).toBe(200);
    return res.json();
  };
  const staff = (name: string, empId: string, block = '') => ({ name, empId, block });
  const sup = (name: string, username: string, blocks: string, email = '') => ({ name, username, blocks, email });
  const student = (regNo: string, block: string, room: string) => ({ regNo, email: `${regNo.toLowerCase()}@vitstudent.ac.in`, name: 'Some Student', block, room });
  const everything = async () =>
    JSON.stringify([
      await prisma.user.findMany({ orderBy: { id: 'asc' }, omit: { lastLoginAt: true } }),
      await prisma.block.findMany({ orderBy: { id: 'asc' } }),
      await prisma.room.findMany({ orderBy: { id: 'asc' } }),
      await prisma.studentProfile.findMany({ orderBy: { userId: 'asc' } }),
      await prisma.supervisorBlock.findMany({ orderBy: [{ userId: 'asc' }, { blockId: 'asc' }] }),
      await prisma.auditLog.count(),
    ]);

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
    admin = await auth((await createStaff(prisma, { role: 'SUPERADMIN', username: 'boss' })).id);
    await createBlockAndRoom(prisma, 'MH A', '101');
    await createBlockAndRoom(prisma, 'LH S', '101');
  });

  it('adds cleaning staff, updates them by employee ID and changes nothing the second time', async () => {
    const rows = [staff('Suresh Kumar', 'hk-1', 'MHA'), staff('Mala Devi', 'HK-2')];
    expect(await ok('staff/import', rows)).toEqual({ created: 2, updated: 0, unchanged: 0, failed: [] });
    expect(await ok('staff/import', rows)).toMatchObject({ created: 0, updated: 0, unchanged: 2 });
    // An empty block keeps what is saved; "All" is how to say every block.
    expect(await ok('staff/import', [staff('Suresh Kumar', 'HK-1'), staff('Mala Devi', 'HK-2', 'LH S')])).toMatchObject({ updated: 1, unchanged: 1 });
    expect(await ok('staff/import', [staff('Suresh K', 'HK-1', 'All')])).toMatchObject({ updated: 1 });
    const list = await prisma.user.findMany({ where: { role: 'CLEANER' }, select: { name: true, username: true, passwordHash: true, block: { select: { name: true } } }, orderBy: { username: 'asc' } });
    expect(list).toEqual([
      { name: 'Suresh K', username: 'HK-1', passwordHash: null, block: null },
      { name: 'Mala Devi', username: 'HK-2', passwordHash: null, block: { name: 'LH S' } },
    ]);
  });

  it('says what is wrong with each staff row and still adds the rest', async () => {
    await createStaff(prisma, { role: 'SUPERVISOR', username: 'supX' });
    const res = await ok('staff/import', [
      staff('Good Person', 'HK-1', 'MH A'),
      staff('R2D2', 'HK-2'),
      staff('Bad Id', '!'),
      staff('Same Id', 'hk-1'),
      staff('Is A Supervisor', 'supx'),
      staff('No Block', 'HK-3', 'MH Z'),
      staff('Plain Letter', 'HK-4', 'A'),
    ]);
    expect(res.created).toBe(1);
    expect(res.failed.map((f: { row: number; reason: string }) => [f.row, f.reason])).toEqual([
      [2, 'A name cannot have numbers in it'],
      [3, 'Employee ID: 3 to 15 letters, numbers or dashes'],
      [4, 'This employee ID is in the file twice'],
      [5, 'Someone who is not cleaning staff already has this employee ID'],
      [6, 'There is no open block MH Z'],
      [7, 'Write MH A or LH A'],
    ]);
  });

  it('gives each new supervisor a password that works once, and never shows it again', async () => {
    const rows = [sup('Ravi Shankar', 'supMHA', 'MH A, LHS', 'ravi@vit.ac.in'), sup('Anita Rao', 'supLHS', 'LH S')];
    const first = await ok('supervisors/import', rows);
    expect(first).toMatchObject({ created: 2, updated: 0, unchanged: 0, failed: [] });
    expect(first.passwords.map((p: { username: string }) => p.username)).toEqual(['supMHA', 'supLHS']);
    const login = (password: string) => app.inject({ method: 'POST', url: '/auth/staff/login', payload: { username: 'supMHA', password } });
    const signedIn = await login(first.passwords[0].password);
    expect(signedIn.statusCode, signedIn.body).toBe(200);
    expect(signedIn.json().user.mustChangePassword).toBe(true);
    expect((await login(first.passwords[1].password)).statusCode).toBe(401);
    expect(await ok('supervisors/import', rows)).toEqual({ created: 0, updated: 0, unchanged: 2, failed: [], passwords: [] });
    // The log says who did it and how many, never a password.
    expect(JSON.stringify(await prisma.auditLog.findMany())).not.toContain(first.passwords[0].password);
  });

  it('changes the blocks of a supervisor it knows, but not their password or whether they are on', async () => {
    await ok('supervisors/import', [sup('Ravi Shankar', 'supMHA', 'MH A', 'ravi@vit.ac.in')]);
    const before = await prisma.user.update({ where: { username: 'supMHA' }, data: { isActive: false } });
    expect(await ok('supervisors/import', [sup('Ravi Shankar', 'SUPMHA', 'LH S')])).toMatchObject({ created: 0, updated: 1, passwords: [] });
    const after = await prisma.user.findUniqueOrThrow({ where: { username: 'supMHA' }, include: { block: true, supervisorBlocks: { include: { block: true } } } });
    expect(after).toMatchObject({ isActive: false, passwordHash: before.passwordHash, emailHash: before.emailHash, block: { name: 'LH S' } });
    expect(after.supervisorBlocks.map((b) => b.block.name)).toEqual(['LH S']);
  });

  it('never turns someone else into a supervisor, and refuses a taken email', async () => {
    const room = await prisma.room.findFirstOrThrow();
    await createStudent(prisma, { email: 'kid@vitstudent.ac.in', name: 'Kid', roomId: room.id });
    const res = await ok('supervisors/import', [
      sup('The Boss', 'BOSS', 'MH A'),
      sup('Taken Email', 'supA', 'MH A', 'kid@vitstudent.ac.in'),
      sup('No Block', 'supB', ' , '),
      sup('One Bad Block', 'supC', 'MH A, MH Q'),
      sup('Bad Name', 'has space', 'MH A'),
    ]);
    expect(res.created).toBe(0);
    expect(res.failed.map((f: { reason: string }) => f.reason)).toEqual([
      'Someone who is not a supervisor already has this username',
      'Someone already has this email',
      'Missing block',
      'There is no open block MH Q',
      'Username: 3 to 30 letters or numbers, no spaces',
    ]);
    expect((await prisma.user.findUniqueOrThrow({ where: { username: 'boss' } })).role).toBe('SUPERADMIN');
  });

  it('checks a whole file without saving any of it, and then saving does just what the check said', async () => {
    const rooms = [{ block: 'MH A', number: '101', beds: '1' }, { block: 'MH N', number: '101', floor: 'G', beds: '1' }, { block: 'MH N', number: '102', beds: 'x' }, { block: 'MH A', number: '901' }];
    const students = [student('23BCE1001', 'MH N', '101'), student('23BCE1002', 'MH N', '101'), student('23BCE1003', 'MH A', '101'), student('23BCE1004', 'MH N', '102')];
    const people = { staff: [staff('Mala Devi', 'HK-2', 'MH N')], supervisors: [sup('Ravi Shankar', 'supMHN', 'MH N')] };
    const before = await everything();

    const seen = {
      rooms: await ok('rooms/import/check', rooms, { addBlocks: true }),
      staff: await ok('staff/import/check', people.staff, { blocks: ['MH N'] }),
      supervisors: await ok('supervisors/import/check', people.supervisors, { blocks: ['MH N'] }),
      students: await ok('students/import/check', students, { rooms: rooms.slice(0, 2) }),
    };
    expect(await everything()).toBe(before);
    expect(seen.rooms).toMatchObject({ created: 1, updated: 1 });
    expect(seen.rooms.failed.map((f: { row: number }) => f.row)).toEqual([3, 4]);
    expect(seen.students).toMatchObject({ created: 2 });
    expect(seen.students.failed.map((f: { row: number; reason: string }) => [f.row, f.reason])).toEqual([
      [2, 'Room 101 in block MH N is full (1 beds)'],
      [4, 'There is no room 102 in block MH N'],
    ]);
    expect(seen.supervisors.passwords).toEqual([]);
    // Without the tick, the new block and everything in it can't be used.
    expect(await ok('rooms/import/check', rooms)).toMatchObject({ created: 0, updated: 1 });
    expect(await ok('staff/import/check', people.staff)).toMatchObject({ created: 0 });

    expect(await ok('rooms/import', rooms, { addBlocks: true })).toEqual(seen.rooms);
    expect(await ok('staff/import', people.staff)).toEqual(seen.staff);
    expect(await ok('supervisors/import', people.supervisors)).toMatchObject({ created: 1, failed: [] });
    expect(await ok('students/import', students)).toEqual(seen.students);
  });

  it('is for the Superadmin only', async () => {
    const other = await auth((await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA' })).id);
    const rows = { staff: [staff('Mala Devi', 'HK-2')], supervisors: [sup('Ravi Shankar', 'supZ', 'MH A')], rooms: [{ block: 'MH A', number: '102' }], students: [student('23BCE1001', 'MH A', '101')] };
    for (const [what, list] of Object.entries(rows)) {
      for (const end of ['import', 'import/check']) expect((await send(`${what}/${end}`, list, {}, other)).statusCode, `${what}/${end}`).toBe(404);
    }
  });
});
