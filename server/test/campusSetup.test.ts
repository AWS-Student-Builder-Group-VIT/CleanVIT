import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import type { Notifier } from '../src/modules/notifications/notifier.js';

type Method = 'GET' | 'POST' | 'PATCH' | 'DELETE' | 'PUT';

describe('Campus setup', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let admin: string;
  const notifier: Notifier = { async notify() {} };

  const send = (method: Method, url: string, payload?: object, authorization = admin) =>
    app.inject({ method, url, headers: { authorization }, ...(payload ? { payload } : {}) });
  const campus = async () => (await send('GET', '/superadmin/campus')).json();
  const auth = async (userId: string) => (await authHeadersForUser(prisma, userId)).authorization;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier, logger: false });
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

  it('adds a block with floors of rooms and a supervisor in one step', async () => {
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supK' });
    const res = await send('POST', '/superadmin/blocks', {
      name: ' mh k-block ',
      floors: { first: 0, last: 2, roomsPerFloor: 3 },
      supervisorId: sup.id,
    });
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ name: 'MH K', rooms: 9 });

    const rooms = await prisma.room.findMany({ orderBy: { number: 'asc' } });
    expect(rooms.map((r) => r.number)).toEqual(['101', '102', '103', '201', '202', '203', 'G01', 'G02', 'G03']);
    expect(rooms.find((r) => r.number === '203')!.floor).toBe(2);
    expect(rooms.find((r) => r.number === 'G01')!.floor).toBe(0);

    expect((await campus()).blocks[0]).toMatchObject({ name: 'MH K', rooms: 9, students: 0, supervisors: 1, neverUsed: true, supervisorUsername: 'supMHK' });
  });

  it('refuses a second block with the same name, however it is typed', async () => {
    await createBlockAndRoom(prisma, 'MH A', '101');
    for (const name of ['MH A', 'mh a', 'MH-A-block', 'MH  A block']) {
      const res = await send('POST', '/superadmin/blocks', { name });
      expect(res.statusCode).toBe(409);
      expect(res.json().error.code).toBe('BLOCK_EXISTS');
    }
    expect((await send('POST', '/superadmin/blocks', { name: '  ' })).statusCode).toBe(400);
  });

  it('renames a block without touching what is in it', async () => {
    const { block, room } = await createBlockAndRoom(prisma, 'A', '101');
    await createBlockAndRoom(prisma, 'MH B', '101');
    await createStudent(prisma, { email: 's@vitstudent.ac.in', roomId: room.id });
    expect((await send('PATCH', `/superadmin/blocks/${block.id}`, { name: 'MH B' })).statusCode).toBe(409);
    expect((await send('PATCH', `/superadmin/blocks/${block.id}`, { name: 'LH Annex' })).json().name).toBe('LH ANNEX');
    expect((await campus()).blocks.find((b: { id: string }) => b.id === block.id)).toMatchObject({ name: 'LH ANNEX', students: 1 });
  });

  it('deletes a never-used block for good and keeps its supervisor', async () => {
    const { block } = await createBlockAndRoom(prisma, 'K', '101');
    const { block: other } = await createBlockAndRoom(prisma, 'A', '101');
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supK', blockId: block.id });
    await prisma.supervisorBlock.createMany({
      data: [block.id, other.id].map((blockId) => ({ userId: sup.id, blockId })),
    });
    const res = await send('DELETE', `/superadmin/blocks/${block.id}`);
    expect(res.json()).toEqual({ outcome: 'deleted' });
    expect(await prisma.block.findUnique({ where: { id: block.id } })).toBeNull();
    expect(await prisma.room.count({ where: { blockId: block.id } })).toBe(0);
    expect((await prisma.user.findUniqueOrThrow({ where: { id: sup.id } })).blockId).toBe(other.id);
  });

  it('refuses to delete a block with students or open requests, and changes nothing', async () => {
    const { block, room } = await createBlockAndRoom(prisma, 'A', '101');
    const student = await createStudent(prisma, { email: 's@vitstudent.ac.in', roomId: room.id });
    await prisma.request.create({ data: { roomId: room.id, blockId: block.id, createdById: student.id, status: 'PENDING' } });
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id });

    const res = await send('DELETE', `/superadmin/blocks/${block.id}`);
    expect(res.statusCode).toBe(409);
    expect(res.json().error).toMatchObject({ code: 'BLOCK_IN_USE', details: { students: 1, openRequests: 1 } });
    expect((await prisma.block.findUniqueOrThrow({ where: { id: block.id } })).closedAt).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: sup.id } })).blockId).toBe(block.id);
  });

  it('closes a block that has history, hides it everywhere, keeps it in reports and can reopen it', async () => {
    const { block, room } = await createBlockAndRoom(prisma, 'MH A', '101');
    const { room: newHome } = await createBlockAndRoom(prisma, 'B', '101');
    const student = await createStudent(prisma, { email: 's@vitstudent.ac.in', roomId: room.id });
    await prisma.request.create({
      data: { roomId: room.id, blockId: block.id, createdById: student.id, status: 'CLEANING_DONE', closedAt: new Date() },
    });
    const move = await send('PATCH', `/superadmin/students/${student.id}`, { block: 'B', room: '101' });
    expect(move.statusCode).toBe(200);
    expect((await prisma.studentProfile.findUniqueOrThrow({ where: { userId: student.id } })).roomId).toBe(newHome.id);

    expect((await send('DELETE', `/superadmin/blocks/${block.id}`)).json()).toEqual({ outcome: 'closed' });
    expect(await prisma.request.count()).toBe(1);

    const studentAuth = await auth(student.id);
    const listed = (await send('GET', '/blocks', undefined, studentAuth)).json().items;
    expect(listed.map((b: { name: string }) => b.name)).toEqual(['B']);
    expect((await send('GET', `/blocks/${block.id}/rooms`, undefined, studentAuth)).statusCode).toBe(404);
    expect((await app.inject({ method: 'GET', url: '/blocks/names' })).json()).toEqual({ items: ['B'], usernames: {} });

    const overview = (await send('GET', '/director/overview?days=7')).json();
    expect(overview.blocks.find((b: { blockId: string }) => b.blockId === block.id)).toMatchObject({ requests: 1 });

    // Nothing new can be put in it.
    expect((await send('PATCH', `/superadmin/students/${student.id}`, { block: 'MH A', room: '101' })).statusCode).toBe(400);
    expect((await send('PUT', `/superadmin/blocks/${block.id}/layout`, { numbers: ['102'], addRooms: true })).statusCode).toBe(409);
    const sup = await send('POST', '/superadmin/supervisors', { name: 'Sam', username: 'supX', blockIds: [block.id] });
    expect(sup.statusCode).toBe(400);
    const again = await send('POST', '/superadmin/blocks', { name: 'MH A' });
    expect(again.json().error.code).toBe('BLOCK_EXISTS_CLOSED');

    expect((await send('POST', `/superadmin/blocks/${block.id}/reopen`)).statusCode).toBe(200);
    expect((await app.inject({ method: 'GET', url: '/blocks/names' })).json()).toEqual({ items: ['B', 'MH A'], usernames: {} });
  });

  it('does not let a student in a closed block book, or be turned back on there', async () => {
    const { block, room } = await createBlockAndRoom(prisma, 'A', '101');
    const off = await createStudent(prisma, { email: 'off@vitstudent.ac.in', roomId: room.id, isActive: false });
    // Turned-off students don't stop the block closing, but their record means it isn't wiped.
    expect((await send('DELETE', `/superadmin/blocks/${block.id}`)).json()).toEqual({ outcome: 'closed' });
    const on = await send('PATCH', `/superadmin/students/${off.id}`, { isActive: true });
    expect(on.statusCode).toBe(409);
    expect(on.json().error.code).toBe('BLOCK_CLOSED');

    const stuck = await createStudent(prisma, { email: 'in@vitstudent.ac.in', roomId: room.id });
    const booking = await send('POST', '/requests', { serviceType: 'ROOM_CLEANING' }, await auth(stuck.id));
    expect(booking.statusCode).toBe(409);
    expect(booking.json().error.code).toBe('BLOCK_CLOSED');
  });

  it('adds rooms once, and deletes only rooms that were never used', async () => {
    const { block, room } = await createBlockAndRoom(prisma, 'A', '101');
    await createStudent(prisma, { email: 's@vitstudent.ac.in', roomId: room.id });
    await prisma.room.createMany({ data: [['201', 2], ['209', 2], ['G01', 0], ['G09', 0]].map(([number, floor]) => ({ blockId: block.id, number: String(number), floor: Number(floor) })) });
    const added = await send('PUT', `/superadmin/blocks/${block.id}/layout`, { numbers: ['101', '205', '205', 'g04'], addRooms: true });
    expect(added.json()).toEqual({ created: 2, updated: 0 });

    const { rooms, limits } = (await send('GET', `/superadmin/blocks/${block.id}/rooms`)).json();
    expect(rooms.map((r: { number: string }) => r.number)).toEqual(['G01', 'G04', 'G09', '101', '201', '205', '209']);
    expect(limits.map((l: { name: string }) => l.name)).toEqual(['Floors 0-1', 'Floors 2-4']);
    const byNumber = (n: string) => rooms.find((r: { number: string }) => r.number === n);
    expect(byNumber('101')).toMatchObject({ students: 1, used: true });

    expect((await send('DELETE', `/superadmin/rooms/${byNumber('101').id}`)).json().error.code).toBe('ROOM_IN_USE');
    expect((await send('DELETE', `/superadmin/rooms/${byNumber('205').id}`)).statusCode).toBe(200);
    expect(await prisma.room.count()).toBe(6);
  });

  it('never creates a block or room from a typing mistake', async () => {
    await createBlockAndRoom(prisma, 'A', '101');
    const add = (block: string, room: string) =>
      send('POST', '/superadmin/students', { name: 'Asha', email: 'asha@vitstudent.ac.in', regNo: '24BCE1000', block, room });
    expect((await add('AA', '101')).json().error.code).toBe('BLOCK_NOT_FOUND');
    expect((await add('A', '999')).json().error.code).toBe('ROOM_NOT_FOUND');
    expect((await add('a-block', '101')).statusCode).toBe(201);

    const students = await send('POST', '/superadmin/students/import', {
      rows: [
        { regNo: '24BCE1001', email: 'ok@vitstudent.ac.in', name: 'Ok', block: 'A', room: '101' },
        { regNo: '24BCE1002', email: 'bad@vitstudent.ac.in', name: 'Bad', block: 'ZZ', room: '101' },
        { regNo: '24BCE1000', email: 'twin@vitstudent.ac.in', name: 'Twin', block: 'A', room: '101' },
      ],
    });
    expect(students.json().succeeded).toBe(1);
    expect(students.json().failed.map((f: { row: number; reason: string }) => [f.row, f.reason])).toEqual([
      [2, 'Write MH ZZ or LH ZZ'],
      [3, 'Another student already has this registration number'],
    ]);

    const { block } = await createBlockAndRoom(prisma, 'A', '401');
    await prisma.room.create({ data: { blockId: block.id, number: '420', floor: 4 } });
    const rooms = await send('POST', '/superadmin/rooms/import', {
      rows: [{ block: 'A', number: '418' }, { block: 'A-block', number: '101' }, { block: 'ZZ', number: '1' }, { block: 'A', number: '' }],
    });
    expect(rooms.json()).toMatchObject({ created: 1, skipped: 1 });
    expect(rooms.json().failed.map((f: { row: number }) => f.row)).toEqual([3, 4]);
    expect((await prisma.room.findFirstOrThrow({ where: { number: '418' } })).floor).toBe(4);
    expect(await prisma.block.count()).toBe(1);
  });

  it('does not approve a waiting student just because their name or account was changed', async () => {
    const { room } = await createBlockAndRoom(prisma, 'A', '101');
    const s = await createStudent(prisma, { email: 'w@vitstudent.ac.in', roomId: room.id, profileStatus: 'PENDING_APPROVAL' });
    const status = async () => (await prisma.studentProfile.findUniqueOrThrow({ where: { userId: s.id } })).status;
    await send('PATCH', `/superadmin/students/${s.id}`, { name: 'New name' });
    await send('PATCH', `/superadmin/students/${s.id}`, { isActive: false });
    expect(await status()).toBe('PENDING_APPROVAL');
    await send('PATCH', `/superadmin/students/${s.id}`, { block: 'A', room: '101' });
    expect(await status()).toBe('VERIFIED');
  });

  it('finds students by full email or reg no, and lists those with no room', async () => {
    await createBlockAndRoom(prisma, 'A', '101');
    await send('POST', '/superadmin/students', { name: 'Asha', email: 'asha@vitstudent.ac.in', regNo: '24BCE1000', block: 'A', room: '101' });
    await createStudent(prisma, { email: 'homeless@vitstudent.ac.in', name: 'No Room' });
    const names = async (qs: string) =>
      (await send('GET', `/superadmin/students?${qs}`)).json().items.map((s: { name: string }) => s.name);
    expect(await names('q=ASHA@vitstudent.ac.in')).toEqual(['Asha']);
    expect(await names('q=24bce1000')).toEqual(['Asha']);
    expect(await names('noRoom=true')).toEqual(['No Room']);
    expect((await campus()).studentsWithoutRoom).toBe(1);
  });

  it('removes a supervisor who never signed in, and only turns off one who has', async () => {
    const { block } = await createBlockAndRoom(prisma, 'A', '101');
    const fresh = await createStaff(prisma, { role: 'SUPERVISOR', username: 'fresh', blockId: block.id });
    const used = await createStaff(prisma, { role: 'SUPERVISOR', username: 'used', blockId: block.id });
    await prisma.user.update({ where: { id: used.id }, data: { lastLoginAt: new Date() } });
    expect((await send('DELETE', `/superadmin/supervisors/${fresh.id}`)).json().outcome).toBe('deleted');
    expect((await send('DELETE', `/superadmin/supervisors/${used.id}`)).json().outcome).toBe('turned_off');
    expect(await prisma.user.findUnique({ where: { id: fresh.id } })).toBeNull();
    expect((await prisma.user.findUniqueOrThrow({ where: { id: used.id } })).isActive).toBe(false);
  });

  it('takes a supervisor off their last block', async () => {
    const { block } = await createBlockAndRoom(prisma, 'A', '101');
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id });
    expect((await send('PATCH', `/superadmin/supervisors/${sup.id}`, { blockIds: [] })).statusCode).toBe(200);
    expect((await campus()).blocks[0].supervisors).toBe(0);
  });

  it('shows who did what by name in the activity log', async () => {
    const { block } = await createBlockAndRoom(prisma, 'K', '101');
    await send('DELETE', `/superadmin/blocks/${block.id}`);
    const { items } = (await send('GET', '/superadmin/audit-logs')).json();
    expect(items[0]).toMatchObject({ action: 'BLOCK_DELETE', actorName: 'boss', targetName: 'K' });
  });

  it('is only for the Superadmin', async () => {
    const { block, room } = await createBlockAndRoom(prisma, 'A', '101');
    const sup = await auth((await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id })).id);
    const student = await auth((await createStudent(prisma, { email: 's@vitstudent.ac.in', roomId: room.id })).id);
    const calls: [Method, string, object?][] = [
      ['GET', '/superadmin/campus'],
      ['POST', '/superadmin/blocks', { name: 'MH Z' }],
      ['PATCH', `/superadmin/blocks/${block.id}`, { name: 'MH Z' }],
      ['DELETE', `/superadmin/blocks/${block.id}`],
      ['POST', `/superadmin/blocks/${block.id}/reopen`],
      ['GET', `/superadmin/blocks/${block.id}/rooms`],
      ['PUT', `/superadmin/blocks/${block.id}/layout`, { numbers: ['101'], beds: 2 }],
      ['PUT', `/superadmin/blocks/${block.id}/ground-floor`, { floorOf101: 0 }],
      ['PUT', `/superadmin/blocks/${block.id}/floor-groups`, { groups: [{ minFloor: 0, maxFloor: 9, maxCapacity: 5 }] }],
      ['GET', '/superadmin/staff'],
      ['POST', '/superadmin/staff', { name: 'Ramesh', empId: 'HK-1', blockId: null }],
      ['PATCH', `/superadmin/staff/${block.id}`, { name: 'Ramesh' }],
      ['DELETE', `/superadmin/rooms/${room.id}`],
      ['POST', '/superadmin/rooms/import', { rows: [{ block: 'A', number: '1' }] }],
    ];
    for (const who of [sup, student]) {
      for (const [method, url, body] of calls) {
        expect((await send(method, url, body, who)).statusCode, `${method} ${url}`).toBe(404);
      }
    }
    expect((await prisma.block.findMany()).map((b) => b.name)).toEqual(['A']);
  });
});
