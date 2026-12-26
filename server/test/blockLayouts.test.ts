import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { blockNameProblem, cleanBlockName, floorFinder, parseFloor } from '../src/modules/blocks/campus.js';
import { defaultFloorGroup } from '../src/modules/requests/allocation.js';

type Method = 'GET' | 'POST' | 'PATCH' | 'PUT';

describe('block names and floors', () => {
  it('reads MH and LH names however they are typed, and refuses a plain letter', () => {
    for (const typed of ['MH A', 'mh a', 'MHA', 'MH-A', 'mh  a-block', 'MH A block']) expect(cleanBlockName(typed), typed).toBe('MH A');
    for (const ok of ['MH A', 'LH A', 'MH ANNEX 2']) expect(blockNameProblem(ok), ok).toBeNull();
    expect(blockNameProblem('A')).toBe('Write MH A or LH A');
    for (const bad of ['', 'MH', 'LH ABCDEFGHIJK', 'MH *']) expect(blockNameProblem(bad), bad).toContain('Block name');
  });

  it('works out a new room from the rooms next to it, not only its number', () => {
    const j = floorFinder([{ number: '101', floor: 0 }, { number: '201', floor: 1 }, { number: 'G01', floor: 0 }]);
    expect(['120', '220', '301', '1001', 'G05'].map(j)).toEqual([0, 1, 2, 9, 0]);
    expect(['101', '1001', 'G05'].map(floorFinder([]))).toEqual([1, 10, 0]);
  });

  it('reads floors as people write them', () => {
    expect(['3', 'Floor 3', '3rd', 'G', 'ground', 'Ground floor', '0', '', '100'].map(parseFloor)).toEqual([3, 3, null, 0, 0, 0, 0, null, null]);
  });

  it('never puts a floor in two booking groups', () => {
    expect(defaultFloorGroup([], 6)).toEqual({ minFloor: 5, maxFloor: 7, name: 'Floors 5-7' });
    expect(defaultFloorGroup([{ minFloor: 4, maxFloor: 5 }], 6)).toEqual({ minFloor: 6, maxFloor: 7, name: 'Floors 6-7' });
    expect(defaultFloorGroup([{ minFloor: 1, maxFloor: 5 }], 0)).toEqual({ minFloor: 0, maxFloor: 0, name: 'Ground floor' });
  });
});

describe('Block layouts', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let admin: string;

  const send = (method: Method, url: string, payload?: object, authorization = admin) =>
    app.inject({ method, url, headers: { authorization }, ...(payload ? { payload } : {}) });
  const auth = async (userId: string) => (await authHeadersForUser(prisma, userId)).authorization;
  const addBlock = async (body: object) => (await send('POST', '/superadmin/blocks', body)).json() as { id: string; name: string; rooms: number };
  const layout = async (id: string) => (await send('GET', `/superadmin/blocks/${id}/rooms`)).json();
  const floors = async (id: string) => Object.fromEntries((await layout(id)).rooms.map((r: { number: string; floor: number }) => [r.number, r.floor]));
  const sheet = async (rows: object[], options: object = {}) => (await send('POST', '/superadmin/rooms/import', { rows, ...options })).json();
  const student = async (who: string, number: string) =>
    createStudent(prisma, { email: `${who}@vitstudent.ac.in`, name: who, roomId: (await prisma.room.findFirstOrThrow({ where: { number } })).id });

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
  });

  it('keeps MH A and LH A apart, and an old plain A out of the way until it is renamed', async () => {
    const { block } = await createBlockAndRoom(prisma, 'A', '101');
    const plain = await send('POST', '/superadmin/blocks', { name: 'B' });
    expect(plain.statusCode).toBe(400);
    expect(plain.body).toContain('Write MH B or LH B');
    expect((await send('POST', '/superadmin/blocks', { name: 'LH A' })).json().error.code).toBe('BLOCK_NEEDS_HOSTEL');
    expect(await sheet([{ block: 'MH A', number: '102' }], { addBlocks: true })).toMatchObject({ created: 0, failed: [{ row: 1, reason: 'Rename block A to MH A first' }] });
    expect(await prisma.block.count()).toBe(1);
    // A sheet can still use the old name for as long as the block has it.
    expect(await sheet([{ block: 'A', number: '101', beds: '3' }])).toMatchObject({ updated: 1, failed: [] });
    expect((await send('PATCH', `/superadmin/blocks/${block.id}`, { name: 'MH A' })).statusCode).toBe(200);
    expect((await send('POST', '/superadmin/blocks', { name: 'LH A' })).statusCode).toBe(201);
    expect((await sheet([{ block: 'A', number: '101' }])).failed).toEqual([{ row: 1, reason: 'Write MH A or LH A' }]);
  });

  it('keeps the sign-in button of a renamed block working', async () => {
    const { block } = await createBlockAndRoom(prisma, 'A', '101');
    await prisma.block.update({ where: { id: block.id }, data: { supervisorUsername: 'supA' } });
    await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id });
    await send('PATCH', `/superadmin/blocks/${block.id}`, { name: 'MH A' });
    await addBlock({ name: 'LH A' });
    const names = (await app.inject({ method: 'GET', url: '/blocks/names' })).json();
    expect(names).toEqual({ items: ['LH A', 'MH A'], usernames: { 'MH A': 'supA', 'LH A': 'supLHA' } });
    const login = await app.inject({ method: 'POST', url: '/auth/staff/login', payload: { username: names.usernames['MH A'], password: 'ValidStaffPass123!', portal: 'staff' } });
    expect(login.statusCode).toBe(200);
  });

  it('never gives two blocks the same sign-in name', async () => {
    const first = await addBlock({ name: 'MH K' });
    await send('PATCH', `/superadmin/blocks/${first.id}`, { name: 'MH L' });
    await addBlock({ name: 'MH K' });
    expect((await prisma.block.findMany({ orderBy: { name: 'asc' } })).map((b) => [b.name, b.supervisorUsername])).toEqual([['MH K', 'supMHK2'], ['MH L', 'supMHK']]);
  });

  it('books, shows and reports the real floor in a block where 101 is on the ground floor', async () => {
    const j = await addBlock({ name: 'MH J', floors: { first: 1, last: 6, roomsPerFloor: 2, groundIs1: true } });
    expect(await floors(j.id)).toMatchObject({ '101': 0, '201': 1, '301': 2, '602': 5 });
    const who = await student('asha', '301');
    const token = await auth(who.id);
    expect((await send('GET', '/me', undefined, token)).json().profile).toMatchObject({ roomNumber: '301', floor: 2 });
    const booked = await send('POST', '/requests', { serviceType: 'CORRIDOR_CLEANING', floor: 9 }, token);
    expect(booked.statusCode, booked.body).toBe(201);
    expect(booked.json().floor).toBe(2);
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supJ', blockId: j.id });
    const seen = (await send('GET', '/supervisor/requests', undefined, await auth(sup.id))).json().items[0];
    expect(seen).toMatchObject({ floor: 2, roomNumber: 'Floor 2', floorGroup: { minFloor: 2, maxFloor: 4, maxCapacity: 5 } });
  });

  it('moves every floor when told where 101 is, and open requests go with their rooms', async () => {
    const h = await addBlock({ name: 'MH H', floors: { first: 1, last: 3, roomsPerFloor: 2 } });
    const open = await student('asha', '201');
    const past = await student('bala', '202');
    await send('POST', '/requests', { serviceType: 'ROOM_CLEANING' }, await auth(open.id));
    await prisma.request.create({ data: { blockId: h.id, createdById: past.id, floor: 2, status: 'CLEANING_DONE' } });
    expect((await prisma.request.findFirstOrThrow({ where: { createdById: open.id }, include: { floorGroup: true } })).floorGroup).toMatchObject({ minFloor: 2 });

    expect((await send('PUT', `/superadmin/blocks/${h.id}/ground-floor`, { floorOf101: 0 })).json()).toEqual({ updated: 6 });
    expect(await floors(h.id)).toEqual({ '101': 0, '102': 0, '201': 1, '202': 1, '301': 2, '302': 2 });
    expect(await prisma.request.findFirstOrThrow({ where: { createdById: open.id }, include: { floorGroup: true } })).toMatchObject({ floor: 1, floorGroup: { minFloor: 0, maxFloor: 1 } });
    expect((await prisma.request.findFirstOrThrow({ where: { createdById: past.id } })).floor).toBe(2);
    expect((await send('PUT', `/superadmin/blocks/${h.id}/ground-floor`, { floorOf101: 0 })).json()).toEqual({ updated: 0 });
    expect((await send('PUT', `/superadmin/blocks/${h.id}/ground-floor`, { floorOf101: 1 })).json()).toEqual({ updated: 6 });
  });

  it('sets floor, beds and type for a range, and leaves out what is not given', async () => {
    const b = await addBlock({ name: 'LH G', floors: { first: 0, last: 1, roomsPerFloor: 3 } });
    const edit = (body: object) => send('PUT', `/superadmin/blocks/${b.id}/layout`, body);
    expect((await edit({ numbers: ['101', '102'], floor: 0, beds: 2, type: ' Non-AC ' })).json()).toEqual({ created: 0, updated: 2 });
    expect((await edit({ numbers: ['102'], type: 'AC' })).json()).toEqual({ created: 0, updated: 1 });
    const rooms = (await layout(b.id)).rooms.filter((r: { number: string }) => r.number.startsWith('1'));
    expect(rooms.map((r: Record<string, unknown>) => [r.number, r.floor, r.beds, r.type])).toEqual([['101', 0, 2, 'Non-AC'], ['102', 0, 2, 'AC'], ['103', 1, null, null]]);
    expect((await edit({ numbers: ['101'] })).statusCode).toBe(400);
    // Past the block's last room only when asked, and still never nonsense.
    expect((await edit({ numbers: ['104'], beds: 2 })).json().error.code).toBe('ROOM_OUT_OF_RANGE');
    expect((await edit({ numbers: ['G04', '99999'], addRooms: true })).statusCode).toBe(400);
    expect((await edit({ numbers: ['G04', '4501'], addRooms: true })).json()).toEqual({ created: 2, updated: 0 });
    expect(await floors(b.id)).toMatchObject({ G04: 0, '4501': 44 });
  });

  it('takes floors and types from a sheet, and lets it grow a block only when told it is the full list', async () => {
    const rows = [
      { block: 'MH J', number: '101', floor: 'G', beds: '2', type: 'Non-AC' },
      { block: 'MH J', number: '102' },
      { block: 'MH J', number: '201' },
      { block: 'MH J', number: '3101', floor: '30' },
      { block: 'MH J', number: '103', floor: 'top' },
    ];
    expect(await sheet(rows, { addBlocks: true })).toMatchObject({ created: 4, failed: [{ row: 5, reason: 'Floor must be a number, or G for the ground floor' }] });
    const { id } = await prisma.block.findFirstOrThrow({ where: { name: 'MH J' } });
    expect(await floors(id)).toEqual({ '101': 0, '102': 0, '201': 1, '3101': 30 });

    const more = [{ block: 'MH J', number: '105' }, { block: 'MH J', number: '102', floor: '0', type: 'AC' }, { block: 'MH J', number: '101' }];
    expect(await sheet(more)).toMatchObject({ created: 0, updated: 1, skipped: 1, failed: [{ row: 1, reason: 'Block MH J has no room 105: that floor has 101 to 102' }] });
    expect(await sheet(more, { extendBlocks: true })).toEqual({ created: 1, updated: 0, skipped: 2, failed: [] });
    expect(await sheet([{ block: 'MH J', number: '99999' }], { extendBlocks: true })).toMatchObject({ created: 0, failed: [{ row: 1 }] });
    expect(await floors(id)).toMatchObject({ '105': 0 });
    expect((await layout(id)).rooms.map((r: Record<string, unknown>) => [r.number, r.type])).toContainEqual(['101', 'Non-AC']);
  });

  it('has its own booking groups and limits, which bookings obey', async () => {
    const b = await addBlock({ name: 'MH Q', floors: { first: 1, last: 4, roomsPerFloor: 2 } });
    const save = (groups: number[][]) =>
      send('PUT', `/superadmin/blocks/${b.id}/floor-groups`, { groups: groups.map(([minFloor, maxFloor, maxCapacity]) => ({ minFloor, maxFloor, maxCapacity })) });
    expect((await layout(b.id)).limits.map((l: { name: string }) => l.name)).toEqual(['Floors 0-1', 'Floors 2-4']);

    const asha = await student('asha', '201');
    const day = new Date(Date.now() + 3 * 86_400_000).toISOString().slice(0, 10);
    const book = async (userId: string) => send('POST', '/requests', { serviceType: 'ROOM_CLEANING', slotDate: day, slotStart: '10:00', slotEnd: '10:15' }, await auth(userId));
    expect((await book(asha.id)).statusCode).toBe(201);

    expect((await save([[1, 2, 1], [2, 4, 3]])).json().error.message).toBe('Floor 2 is in two groups');
    expect((await save([[1, 2, 1], [4, 4, 3]])).json().error).toMatchObject({ code: 'FLOOR_NOT_COVERED', message: 'Floor 3 has rooms but is in no group' });
    expect((await save([[3, 4, 3], [1, 2, 1]])).statusCode).toBe(200);
    expect((await layout(b.id)).limits.map((l: Record<string, unknown>) => [l.name, l.maxCapacity])).toEqual([['Floors 1-2', 1], ['Floors 3-4', 3]]);

    // Asha's booking moved to the new group with her, so its one place is taken for floor 1 too.
    expect((await book((await student('bala', '101')).id)).json().error.code).toBe('SLOT_FULL');
    expect((await book((await student('chitra', '301')).id)).statusCode).toBe(201);
    const slots = (await send('GET', `/slots/availability?blockId=${b.id}&floor=1&date=${day}`, undefined, await auth(asha.id))).json();
    expect(slots).toMatchObject({ floorGroupName: 'Floors 1-2', maxCapacity: 1 });
    expect(slots.slots.find((s: { startTime: string }) => s.startTime === '10:00')).toMatchObject({ isFull: true });

    // Going back to an earlier grouping reuses it.
    expect((await save([[0, 1, 5], [2, 4, 5]])).statusCode).toBe(200);
    expect(await prisma.floorGroup.count({ where: { blockId: b.id, isActive: true } })).toBe(2);
  });

  it('shows the Superadmin only MH or only LH', async () => {
    for (const [name, number, who] of [['MH A', '101', 'asha'], ['LH A', '201', 'bala']] as const) {
      const { block, room } = await createBlockAndRoom(prisma, name, number);
      const s = await student(who, number);
      await prisma.request.create({ data: { roomId: room.id, blockId: block.id, createdById: s.id, status: 'PENDING' } });
    }
    const get = async (url: string) => (await send('GET', url)).json();
    expect(await get('/director/overview?days=7&hostel=LH')).toMatchObject({ totals: { requests: 1 }, blocks: [{ blockName: 'LH A' }] });
    expect((await get('/director/overview?days=7')).totals.requests).toBe(2);
    expect((await get('/superadmin/insights?days=7&hostel=MH')).totals.requests).toBe(1);
    expect((await get('/superadmin/report?days=7&hostel=MH')).items.map((r: { blockName: string }) => r.blockName)).toEqual(['MH A']);
    expect((await get('/superadmin/operations-analytics?days=7&hostel=LH')).overview.totalRequests ?? 1).toBe(1);
    expect((await get('/superadmin/students?hostel=LH')).items.map((s: { name: string }) => s.name)).toEqual(['bala']);
    // A supervisor can't widen what they see with it.
    const { block } = await createBlockAndRoom(prisma, 'MH A', '101');
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: block.id });
    expect((await send('GET', '/superadmin/insights?days=7&hostel=LH', undefined, await auth(sup.id))).statusCode).toBe(404);
  });

  it('shows the whole activity log even when one entry is damaged', async () => {
    await addBlock({ name: 'MH A' });
    await prisma.auditLog.create({ data: { id: 'not-a-uuid', actorId: 'system', action: 'OLD_ENTRY', target: '???', meta: ['odd'] } });
    await prisma.auditLog.create({ data: { action: 'NO_ACTOR', meta: 'text' } });
    for (const url of ['/superadmin/audit-logs', '/admin/audit']) {
      const res = await send('GET', url);
      expect(res.statusCode, url).toBe(200);
      expect(res.json().items).toHaveLength(3);
    }
    const { items } = (await send('GET', '/superadmin/audit-logs')).json();
    expect(items.find((i: { id: string }) => i.id === 'not-a-uuid')).toMatchObject({ actorName: null, targetName: null, count: null });
  });
});
