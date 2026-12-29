import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { parseFloors } from '../src/modules/blocks/campus.js';

const DAY = '2026-12-30';

describe('Floors for cleaning staff: a suggestion for supervisors, never a rule', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let admin: string;
  let a: Awaited<ReturnType<typeof createBlockAndRoom>>;
  let b: Awaited<ReturnType<typeof createBlockAndRoom>>;

  const auth = async (id: string) => (await authHeadersForUser(prisma, id)).authorization;
  const send = (method: 'GET' | 'POST' | 'PATCH', url: string, payload?: object, authorization = admin) =>
    app.inject({ method, url, headers: { authorization }, ...(payload ? { payload } : {}) });
  const add = async (name: string, empId: string, blockId: string | null, floors?: { minFloor: number; maxFloor: number } | null) =>
    (await send('POST', '/superadmin/staff', { name, empId, blockId, floors })).json();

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
    a = await createBlockAndRoom(prisma, 'MH A', '201');
    b = await createBlockAndRoom(prisma, 'MH B', '201');
  });

  it('reads floors the way people write them', () => {
    expect(parseFloors('2 to 4')).toEqual({ minFloor: 2, maxFloor: 4 });
    expect(parseFloors('Floors G - 3')).toEqual({ minFloor: 0, maxFloor: 3 });
    expect(parseFloors('5')).toEqual({ minFloor: 5, maxFloor: 5 });
    for (const bad of ['4 to 2', '1-2-3', 'top', '2 to', '']) expect(parseFloors(bad), bad).toBeNull();
  });

  it('saves, keeps, changes and clears someone’s floors', async () => {
    const ramesh = await add('Ramesh Kumar', 'HK-1', a.block.id, { minFloor: 2, maxFloor: 4 });
    expect(ramesh).toMatchObject({ minFloor: 2, maxFloor: 4 });
    expect(await add('Suresh Babu', 'HK-2', a.block.id)).toMatchObject({ minFloor: null, maxFloor: null });
    const edit = async (body: object) => (await send('PATCH', `/superadmin/staff/${ramesh.id}`, body)).json();
    expect(await edit({ name: 'Ramesh K' })).toMatchObject({ minFloor: 2, maxFloor: 4 });
    expect(await edit({ floors: { minFloor: 0, maxFloor: 1 } })).toMatchObject({ minFloor: 0, maxFloor: 1 });
    expect((await send('PATCH', `/superadmin/staff/${ramesh.id}`, { floors: { minFloor: 3, maxFloor: 1 } })).statusCode).toBe(400);
    expect(await edit({ floors: null })).toMatchObject({ minFloor: null, maxFloor: null });
  });

  it('imports floors, keeps them when the column is empty or missing, and clears them with All', async () => {
    const imported = async (row: object) => (await send('POST', '/superadmin/staff/import', { rows: [{ name: 'Suresh Kumar', empId: 'HK-1', block: 'MH A', ...row }] })).json();
    const floors = () => prisma.user.findUniqueOrThrow({ where: { username: 'HK-1' }, select: { minFloor: true, maxFloor: true } });
    expect(await imported({ floors: '2 to 4' })).toMatchObject({ created: 1 });
    expect(await imported({ floors: '2-4' })).toMatchObject({ unchanged: 1 });
    expect(await imported({ floors: '' })).toMatchObject({ unchanged: 1 });
    expect(await imported({})).toMatchObject({ unchanged: 1 });
    expect(await floors()).toEqual({ minFloor: 2, maxFloor: 4 });
    expect((await imported({ floors: '4 to 2' })).failed).toEqual([{ row: 1, reason: 'Write floors like 2 to 4' }]);
    expect(await imported({ floors: 'All' })).toMatchObject({ updated: 1 });
    expect(await floors()).toEqual({ minFloor: null, maxFloor: null });
  });

  it('tells the supervisor each person’s floors and who is already busy in that slot', async () => {
    const ramesh = await add('Ramesh Kumar', 'HK-1', a.block.id, { minFloor: 2, maxFloor: 4 });
    const anywhere = await add('Suresh Babu', 'HK-2', null);
    const student = await createStudent(prisma, { email: 'one@vitstudent.ac.in', roomId: b.room.id });
    // Busy in block B, which this supervisor can't see.
    await prisma.request.create({
      data: { roomId: b.room.id, blockId: b.block.id, createdById: student.id, status: 'ASSIGNED', assignedCleanerId: anywhere.id, slotDate: new Date(`${DAY}T00:00:00.000Z`), slotStart: '10:00', slotEnd: '10:15' },
    });
    const sup = await auth((await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: a.block.id })).id);
    const list = async (query: string) => (await send('GET', `/supervisor/cleaners?blockId=${a.block.id}${query}`, undefined, sup)).json().items;
    expect(await list(`&slotDate=${DAY}&slotStart=10:00`)).toEqual([
      { id: ramesh.id, name: 'Ramesh Kumar', username: 'HK-1', blockId: a.block.id, activeCount: 0, minFloor: 2, maxFloor: 4, busy: false },
      { id: anywhere.id, name: 'Suresh Babu', username: 'HK-2', blockId: null, activeCount: 1, minFloor: null, maxFloor: null, busy: true },
    ]);
    expect((await list(`&slotDate=${DAY}&slotStart=10:15`)).map((p: { busy: boolean }) => p.busy)).toEqual([false, false]);
    expect((await list('')).map((p: { busy: boolean }) => p.busy)).toEqual([false, false]);
  });

  it('shows a supervisor of two blocks the people of the block asked about, and nobody else’s', async () => {
    const c = await createBlockAndRoom(prisma, 'MH C', '201');
    await add('Ramesh Kumar', 'HK-1', a.block.id);
    await add('Manoj Yadav', 'HK-2', b.block.id);
    await add('Lakshmi Devi', 'HK-3', c.block.id);
    const both = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supAB', blockId: a.block.id });
    await prisma.supervisorBlock.createMany({ data: [a, b].map((x) => ({ userId: both.id, blockId: x.block.id })) });
    const sup = await auth(both.id);
    const names = async (blockId: string) => (await send('GET', `/supervisor/cleaners?blockId=${blockId}`, undefined, sup)).json().items.map((p: { name: string }) => p.name);
    expect(await names(a.block.id)).toEqual(['Ramesh Kumar']);
    expect(await names(b.block.id)).toEqual(['Manoj Yadav']);
    expect((await send('GET', `/supervisor/cleaners?blockId=${c.block.id}`, undefined, sup)).statusCode).toBe(404);
  });

  it('lets the supervisor send someone from other floors, even if they are busy', async () => {
    const top = await add('Manoj Yadav', 'HK-2', a.block.id, { minFloor: 8, maxFloor: 9 });
    const sup = await auth((await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', blockId: a.block.id })).id);
    const slot = { slotDate: new Date(Date.now() + 86_400_000), slotStart: '10:00', slotEnd: '10:15' };
    for (const number of ['202', '203']) {
      const room = await prisma.room.create({ data: { blockId: a.block.id, number, floor: 2 } });
      const s = await createStudent(prisma, { email: `r${number}@vitstudent.ac.in`, roomId: room.id });
      const r = await prisma.request.create({ data: { roomId: room.id, blockId: a.block.id, floor: 2, createdById: s.id, status: 'PENDING', ...slot } });
      const res = await send('POST', `/supervisor/requests/${r.id}/assign`, { cleanerId: top.id }, sup);
      expect(res.statusCode, res.body).toBe(200);
    }
  });
});
