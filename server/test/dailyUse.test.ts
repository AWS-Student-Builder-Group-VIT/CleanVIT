import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

describe('Daily use: rooms, activity, supervisors', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let admin: string;
  let supId: string;
  const blocks: Record<string, string> = {};
  const rooms: Record<string, string> = {};
  let n = 0;

  const call = (method: 'GET' | 'POST' | 'PATCH' | 'DELETE', url: string, payload?: object, authorization = admin) =>
    app.inject({ method, url, headers: { authorization }, ...(payload ? { payload } : {}) });
  const student = async (name: string, room?: string, isActive = true) =>
    (await createStudent(prisma, { name, email: `s${++n}@vitstudent.ac.in`, isActive, ...(room ? { roomId: rooms[room]! } : {}) })).id;
  const addRoom = async (block: string, number: string, beds: number | null) => {
    const made = await createBlockAndRoom(prisma, block, number);
    blocks[block] = made.block.id;
    rooms[number] = made.room.id;
    await prisma.room.update({ where: { id: made.room.id }, data: { beds } });
  };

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
    admin = (await authHeadersForUser(prisma, (await createStaff(prisma, { role: 'SUPERADMIN', username: 'boss', name: 'The Boss' })).id)).authorization;
    for (const [number, beds] of [['101', 3], ['102', 3], ['103', null]] as const) await addRoom('MH A', number, beds);
    for (const [number, beds] of [['201', 2], ['202', 2]] as const) await addRoom('MH B', number, beds);
    supId = (await createStaff(prisma, { role: 'SUPERVISOR', username: 'supA', name: 'Sup Person', blockId: blocks['MH A']! })).id;
  });

  it('shows who lives in one room, turned off students too', async () => {
    const asha = await student('Asha', '101');
    const off = await student('Ravi', '101', false);
    await student('Someone Else', '102');
    const { items, total } = (await call('GET', `/superadmin/students?roomId=${rooms['101']}`)).json();
    expect(total).toBe(2);
    expect(items.map((s: { id: string }) => s.id).sort()).toEqual([asha, off].sort());
  });

  it('pages through Activity without repeating or skipping, even at the same moment', async () => {
    const at = new Date('2026-01-01T00:00:00Z');
    await prisma.auditLog.createMany({ data: Array.from({ length: 230 }, (_, i) => ({ action: 'BLOCK_CREATE', target: `x${i}`, at })) });
    const seen: string[] = [];
    let before = '';
    for (let page = 0; page < 5; page++) {
      const { items, more } = (await call('GET', `/superadmin/audit-logs${before && `?before=${before}`}`)).json();
      seen.push(...items.map((i: { id: string }) => i.id));
      before = seen.at(-1)!;
      if (!more) break;
    }
    expect(seen).toHaveLength(230);
    expect(new Set(seen).size).toBe(230);
  });

  it('filters Activity by kind and by name', async () => {
    const asha = await student('Asha Rao', '101');
    await call('PATCH', `/superadmin/students/${asha}`, { isActive: false });
    await call('PATCH', `/superadmin/supervisors/${supId}`, { isActive: false });
    await prisma.auditLog.createMany({ data: [{ action: 'BLOCK_CLOSE', target: blocks['MH B']! }, { action: 'STAFF_IMPORT', meta: { count: 3 } }, { action: 'ROOMS_LAYOUT', target: blocks['MH A']! }] });
    const get = async (qs: string) => ((await call('GET', `/superadmin/audit-logs?${qs}`)).json().items as { action: string; targetName: string | null }[]).map((i) => `${i.action} ${i.targetName}`).sort();
    expect(await get('kind=students')).toEqual(['USER_DEACTIVATE Asha Rao']);
    expect(await get('kind=supervisors')).toEqual(['USER_DEACTIVATE Sup Person']);
    expect(await get('kind=staff')).toEqual(['STAFF_IMPORT null']);
    expect(await get('kind=blocks')).toEqual(['BLOCK_CLOSE MH B', 'ROOMS_LAYOUT MH A']);
    expect(await get('q=asha')).toEqual(['USER_DEACTIVATE Asha Rao']);
    expect(await get('q=the%20boss')).toHaveLength(2);
    expect(await get('q=%25')).toEqual([]);
    expect(await get('kind=blocks&q=asha')).toEqual([]);
  });

  it('says when a supervisor last signed in', async () => {
    const last = async () => (await call('GET', '/superadmin/supervisors')).json().items[0].lastLoginAt;
    expect(await last()).toBeNull();
    const at = new Date('2026-12-01T10:00:00Z');
    await prisma.user.update({ where: { id: supId }, data: { lastLoginAt: at } });
    expect(await last()).toBe(at.toISOString());
  });
});
