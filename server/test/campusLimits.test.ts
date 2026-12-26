import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { roomChecker } from '../src/modules/blocks/campus.js';
import { extractFloorFromRoom } from '../src/modules/requests/allocation.js';
import { importRooms, importStudents } from '../src/modules/admin/importService.js';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';

describe('which rooms a block can have', () => {
  const saved = (numbers: string[]) => numbers.map((number) => ({ number, floor: extractFloorFromRoom(number) }));
  const floors = (rows: Record<string, number>) =>
    saved(Object.entries(rows).flatMap(([floor, n]) => Array.from({ length: n }, (_, i) => `${floor}${String(i + 1).padStart(2, '0')}`)));

  it('uses each floor of the block itself, so blocks can differ', () => {
    const t = roomChecker('T', floors({ G: 10, 5: 45, 17: 40 }).filter((r) => r.number !== '513'));
    for (const ok of ['513', '545', 'G10', '1740', '501']) expect(t(ok), ok).toBeNull();
    for (const bad of ['546', '1741', '5010', '601', '1801', 'G11', '99999', 'ABCDE', '0513', '513A', 'G5', '500']) expect(t(bad), bad).toContain(`no room ${bad}`);
    expect(t('546')).toBe('Block T has no room 546: that floor has 501 to 545');
    expect(t('5010')).toBe('Block T has no room 5010: its floors are ground to 17');
    expect(roomChecker('N', floors({ 5: 46 }))('546')).toBeNull();
  });

  it('keeps to the way a block writes its rooms', () => {
    const wings = roomChecker('W', saved(['A-101', 'A-120', '201A', '209A']));
    expect(wings('A-115')).toBeNull();
    expect(wings('205A')).toBeNull();
    for (const bad of ['B-115', '115', '205', '205B']) expect(wings(bad), bad).not.toBeNull();
  });

  it('takes the first list of an empty block, but not nonsense', () => {
    const empty = roomChecker('Z', []);
    for (const ok of ['101', '1745', 'G04', '5010']) expect(empty(ok), ok).toBeNull();
    for (const bad of ['99999', 'ABCDE', '100']) expect(empty(bad), bad).not.toBeNull();
  });
});

describe('Campus limits', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let admin: string;

  const send = (method: Method, url: string, payload?: object, authorization = admin) =>
    app.inject({ method, url, headers: { authorization }, ...(payload ? { payload } : {}) });
  const auth = async (userId: string) => (await authHeadersForUser(prisma, userId)).authorization;
  const code = (res: { json(): { error: { code: string } } }) => res.json().error.code;
  const block = async (name: string, rooms: string[], beds: number | null = null) => {
    const b = await prisma.block.create({ data: { name } });
    await prisma.room.createMany({ data: rooms.map((number) => ({ blockId: b.id, number, beds, floor: extractFloorFromRoom(number) })) });
    return b;
  };
  const roomId = async (number: string) => (await prisma.room.findFirstOrThrow({ where: { number } })).id;
  const student = async (who: string, number: string, isActive = true) =>
    createStudent(prisma, { email: `${who}@vitstudent.ac.in`, name: who, roomId: await roomId(number), isActive });
  const livesIn = async (userId: string) =>
    (await prisma.studentProfile.findUniqueOrThrow({ where: { userId }, include: { room: true } })).room.number;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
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
  });

  it('adds a missing room but refuses the whole list if any room does not exist', async () => {
    const t = await block('T', ['101', '110', '201', '210']);
    const add = (numbers: string[], addRooms = false) => send('PUT', `/superadmin/blocks/${t.id}/layout`, { numbers, beds: 3, addRooms });
    const bad = await add(['105', '111', '5010']);
    expect(bad.statusCode).toBe(400);
    expect(code(bad)).toBe('ROOM_OUT_OF_RANGE');
    expect(bad.json().error.message).toBe('Block T has no room 111: that floor has 101 to 110 (and 2 more that do not exist)');
    expect(await prisma.room.count()).toBe(4);
    // Even one that would fit has to be added on purpose.
    expect((await add(['105'])).json().error.message).toBe('Block T has no room 105');
    expect((await prisma.room.findMany()).every((r) => r.beds === null)).toBe(true);
    expect((await add(['105', '101'], true)).json()).toEqual({ created: 1, updated: 1 });
    expect((await prisma.room.findFirstOrThrow({ where: { number: '105' } })).beds).toBe(3);
  });

  it('holds imported files to the same rooms, and reads beds from them', async () => {
    await block('T', ['101', '110'], 2);
    const res = await send('POST', '/superadmin/rooms/import', {
      addBlocks: true,
      rows: [
        { block: 'T', number: '105', beds: '4' },
        { block: 'T', number: '101', beds: '6' },
        { block: 'T', number: '110' },
        { block: 'T', number: '5010' },
        { block: 'T', number: '106', beds: 'many' },
        { block: 'MH N', number: '101', beds: '8' },
        { block: 'MH N', number: '1745' },
        { block: 'MH N', number: '99999' },
      ],
    });
    expect(res.json()).toMatchObject({ created: 3, updated: 1, skipped: 1 });
    expect(res.json().failed).toEqual([
      { row: 4, reason: 'Block T has no room 5010: its only floor is 1' },
      { row: 5, reason: 'Beds must be a number from 1 to 20' },
      { row: 8, reason: '99999 is not a room number. They look like 418 or G04' },
    ]);
    const rooms = await prisma.room.findMany({ include: { block: true }, orderBy: [{ block: { name: 'asc' } }, { number: 'asc' }] });
    expect(rooms.map((r) => [r.block.name, r.number, r.beds])).toEqual([
      ['MH N', '101', 8], ['MH N', '1745', null], ['T', '101', 6], ['T', '105', 4], ['T', '110', 2],
    ]);
    // The older import (also used by the command-line script) obeys the same limit.
    expect(await importRooms(prisma, [{ block: 'T', number: '5010' }, { block: 'T', number: '107' }], null)).toMatchObject({ created: 1, skipped: 1 });
  });

  it('sets beds for many rooms, and flags rooms that are unfilled or over', async () => {
    const t = await block('T', ['101', '102', '103']);
    await student('asha', '101');
    await student('bala', '101');
    const res = await send('PUT', `/superadmin/blocks/${t.id}/layout`, { numbers: ['101', '102'], beds: 1 });
    expect(res.json()).toEqual({ created: 0, updated: 2 });
    expect(code(await send('PUT', `/superadmin/blocks/${t.id}/layout`, { numbers: ['101', '150'], beds: 4 }))).toBe('ROOM_OUT_OF_RANGE');
    expect((await send('GET', '/superadmin/campus')).json().blocks[0]).toMatchObject({ roomsWithoutBeds: 1, overfullRooms: 1, students: 2 });
    expect((await send('PUT', `/superadmin/blocks/${t.id}/layout`, { numbers: ['101'], beds: 0 })).statusCode).toBe(400);
    const { rooms } = (await send('GET', `/superadmin/blocks/${t.id}/rooms`)).json();
    expect(rooms.map((r: { beds: number | null }) => r.beds)).toEqual([1, 1, null]);
  });

  it('refuses a student when every bed is taken, by any route in', async () => {
    await block('T', ['101', '102'], 1);
    const asha = await student('asha', '101');
    const bala = await student('bala', '102');
    const off = await student('chetan', '101', false);
    const add = await send('POST', '/superadmin/students', { name: 'Dev', email: 'dev@vitstudent.ac.in', regNo: '24BCE1000', block: 'T', room: '101' });
    expect(add.statusCode).toBe(409);
    expect(add.json().error).toMatchObject({ code: 'ROOM_FULL', message: 'Room 101 is full (1 of 1 beds taken)' });
    expect(await prisma.user.count({ where: { role: 'STUDENT' } })).toBe(3);
    expect(code(await send('PATCH', `/superadmin/students/${bala.id}`, { block: 'T', room: '101' }))).toBe('ROOM_FULL');
    expect(code(await send('PATCH', `/superadmin/students/${off.id}`, { isActive: true }))).toBe('ROOM_FULL');
    expect(code(await send('PATCH', `/superadmin/users/${off.id}/status`, { isActive: true }))).toBe('ROOM_FULL');
    expect(code(await send('PATCH', `/admin/users/${off.id}/active`, { isActive: true }))).toBe('ROOM_FULL');
    // Living there already is never a problem.
    expect((await send('PATCH', `/superadmin/students/${asha.id}`, { name: 'Asha Rao', block: 'T', room: '101' })).statusCode).toBe(200);
    // A bed freed is a bed free.
    await send('PATCH', `/superadmin/students/${asha.id}`, { isActive: false });
    expect((await send('PATCH', `/superadmin/students/${off.id}`, { isActive: true })).statusCode).toBe(200);
  });

  it('gives the last bed to only one of two people added at once', async () => {
    await block('T', ['101'], 1);
    const add = (who: string, n: number) =>
      send('POST', '/superadmin/students', { name: who, email: `${who}@vitstudent.ac.in`, regNo: `24BCE100${n}`, block: 'T', room: '101' });
    const codes = (await Promise.all([add('asha', 1), add('bala', 2), add('dev', 3)])).map((r) => r.statusCode);
    expect(codes.sort()).toEqual([201, 409, 409]);
  });

  it('lets a file swap rooms, and turns away only who does not fit', async () => {
    await block('T', ['101', '102', '103'], 1);
    const asha = await student('asha', '101');
    const bala = await student('bala', '102');
    const row = (who: string, room: string, regNo = '') => ({ email: `${who}@vitstudent.ac.in`, name: who, regNo, block: 'T', room });
    const swap = await send('POST', '/superadmin/students/import', { rows: [row('asha', '102'), row('bala', '101')] });
    expect(swap.json()).toMatchObject({ succeeded: 2, failed: [] });
    expect([await livesIn(asha.id), await livesIn(bala.id)]).toEqual(['102', '101']);

    // Dev takes 103 first, so Asha can't move there and keeps 102, which then has no bed for Esha.
    const chain = await send('POST', '/superadmin/students/import', { rows: [row('dev', '103'), row('asha', '103'), row('esha', '102')] });
    expect(chain.json().failed).toEqual([
      { row: 2, email: 'asha@vitstudent.ac.in', reason: 'Room 103 in block T is full (1 beds)' },
      { row: 3, email: 'esha@vitstudent.ac.in', reason: 'Room 102 in block T is full (1 beds)' },
    ]);
    expect(await livesIn(asha.id)).toBe('102');
    expect(await importStudents(prisma, [{ email: 'farid@vitstudent.ac.in', name: 'farid', regNo: '24BCE1009', block: 'T', room: '103' }], null)).toMatchObject({ created: 0, skipped: 1 });
  });

  it('checks names, emails and registration numbers, but leaves old ones alone', async () => {
    await block('T', ['101']);
    const add = (over: object) =>
      send('POST', '/superadmin/students', { name: 'Asha', email: 'asha@vitstudent.ac.in', regNo: '24BCE1000', block: 'T', room: '101', ...over });
    for (const bad of [{ name: 'A' }, { name: 'Asha 24' }, { name: 'x'.repeat(61) }, { email: 'asha@gmail.com' }, { regNo: 'ABC' }, { regNo: '24BCE10000' }]) {
      const res = await add(bad);
      expect(code(res), JSON.stringify(bad)).toBe('INVALID_VALUE');
    }
    expect((await add({ regNo: '24bce1000' })).statusCode).toBe(201);

    const old = await student('Room 7 Guy', '101');
    const edit = (body: object) => send('PATCH', `/superadmin/students/${old.id}`, body);
    expect((await edit({ name: 'Room 7 Guy', email: 'Room 7 Guy@vitstudent.ac.in'.replace(/ /g, '') })).statusCode).toBe(200);
    expect(code(await edit({ name: 'Room 8 Guy' }))).toBe('INVALID_VALUE');

    const file = await send('POST', '/superadmin/students/import', {
      rows: [
        { email: 'one@vitstudent.ac.in', name: 'One 1', regNo: '', block: 'T', room: '101' },
        { email: 'two@vitstudent.ac.in', name: 'Two', regNo: '12', block: 'T', room: '101' },
        { email: 'three@vitstudent.ac.in', name: 'Three', regNo: '', block: 'T', room: '101' },
      ],
    });
    expect(file.json().failed.map((f: { row: number }) => f.row)).toEqual([1, 2]);
  });

  it('says so instead of losing a registration number when the student has no room', async () => {
    await block('T', ['101']);
    const s = await createStudent(prisma, { email: 's@vitstudent.ac.in', name: 'Asha' });
    expect(code(await send('PATCH', `/superadmin/students/${s.id}`, { regNo: '24BCE1000' }))).toBe('ROOM_REQUIRED');
    expect((await send('PATCH', `/superadmin/students/${s.id}`, { regNo: '24BCE1000', block: 'T', room: '101' })).statusCode).toBe(200);
    expect((await send('GET', '/superadmin/students?q=24BCE1000')).json().items).toHaveLength(1);
  });

  it('keeps a staff list that supervisors pick from', async () => {
    const { block: a, room } = await createBlockAndRoom(prisma, 'A', '101');
    const { block: b } = await createBlockAndRoom(prisma, 'B', '101');
    const make = (name: string, empId: string, blockId: string | null) => send('POST', '/superadmin/staff', { name, empId, blockId });
    const ramesh = (await make('Ramesh Kumar', 'hk-0421', a.id)).json();
    expect(ramesh).toMatchObject({ name: 'Ramesh Kumar', empId: 'HK-0421', blockName: 'A', isActive: true });
    const anywhere = (await make('Suresh Patil', 'HK-0533', null)).json();
    const other = (await make('Manoj Yadav', 'HK-0600', b.id)).json();
    expect(code(await make('Twin', 'HK-0421', null))).toBe('EMP_ID_EXISTS');
    expect(code(await make('Twin', 'BOSS', null))).toBe('EMP_ID_EXISTS');
    expect(code(await make('R2D2', 'HK-0700', null))).toBe('INVALID_VALUE');
    expect(code(await make('Twin', 'H!', null))).toBe('INVALID_VALUE');

    const sup = await auth((await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: a.id })).id);
    const list = async () => (await send('GET', '/supervisor/cleaners', undefined, sup)).json().items.map((c: { name: string }) => c.name);
    expect(await list()).toEqual(['Ramesh Kumar', 'Suresh Patil']);

    const asha = await createStudent(prisma, { email: 'asha@vitstudent.ac.in', roomId: room.id });
    const request = await prisma.request.create({ data: { roomId: room.id, blockId: a.id, createdById: asha.id, status: 'PENDING' } });
    const assign = (body: object) => send('POST', `/supervisor/requests/${request.id}/assign`, body, sup);
    expect(code(await assign({ cleanerId: other.id }))).toBe('INVALID_CLEANER');
    const done = await assign({ cleanerId: ramesh.id });
    expect(done.json()).toMatchObject({ status: 'ASSIGNED', workerName: 'Ramesh Kumar', workerEmpId: 'HK-0421', assignedCleanerId: ramesh.id });

    // Moved to someone else on the list: the new person's details replace the old ones.
    const moved = await send('POST', `/supervisor/requests/${request.id}/reassign`, { cleanerId: anywhere.id }, sup);
    expect(moved.json()).toMatchObject({ workerName: 'Suresh Patil', workerEmpId: 'HK-0533' });
    const byHand = await send('POST', `/supervisor/requests/${request.id}/reassign`, { workerName: 'New Person', workerEmpId: 'TEMP-1' }, sup);
    expect(byHand.json()).toMatchObject({ workerName: 'New Person', workerEmpId: 'TEMP-1', assignedCleanerId: null });
    const badName = await send('POST', `/supervisor/requests/${request.id}/reassign`, { workerName: '12345', workerEmpId: 'TEMP-1' }, sup);
    expect(badName.statusCode).toBe(400);

    const history = await prisma.assignmentHistory.findMany({ orderBy: { assignedAt: 'asc' } });
    expect(history.map((h) => h.workerKey)).toEqual(['HK-0421', 'HK-0533', 'TEMP-1']);
    const report = (await send('GET', '/superadmin/operations-analytics?days=7')).json();
    expect(report.byWorker.filter((w: { workerName: string }) => w.workerName === 'Ramesh Kumar')).toHaveLength(1);

    const off = await send('PATCH', `/superadmin/staff/${ramesh.id}`, { isActive: false });
    expect(off.json().isActive).toBe(false);
    expect(await list()).toEqual(['Suresh Patil']);
    const edited = await send('PATCH', `/superadmin/staff/${anywhere.id}`, { name: 'Suresh P', empId: 'hk-0534', blockId: b.id });
    expect(edited.json()).toMatchObject({ name: 'Suresh P', empId: 'HK-0534', blockName: 'B' });
    expect(code(await send('PATCH', `/superadmin/staff/${anywhere.id}`, { empId: 'HK-0421' }))).toBe('EMP_ID_EXISTS');
  });

  it('keeps block names and booking limits short', async () => {
    expect((await send('POST', '/superadmin/blocks', { name: 'MH ABCDEFGHIJ' })).statusCode).toBe(201);
    expect((await send('POST', '/superadmin/blocks', { name: 'MH ABCDEFGHIJK' })).statusCode).toBe(400);
    const { block: a } = await createBlockAndRoom(prisma, 'A', '101');
    const limit = (maxCapacity: number) =>
      send('PUT', `/superadmin/blocks/${a.id}/floor-groups`, { groups: [{ minFloor: 0, maxFloor: 1, maxCapacity }] });
    expect((await limit(100)).statusCode).toBe(200);
    expect((await limit(101)).statusCode).toBe(400);
  });
});
