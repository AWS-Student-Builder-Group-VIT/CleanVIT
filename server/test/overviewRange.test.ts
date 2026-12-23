import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

const PATHS = ['/director/overview', '/superadmin/insights', '/superadmin/operations-analytics', '/superadmin/report'];

/** The Overview tab and its Excel file read four routes; all must cover the same India dates. */
describe('Overview numbers follow the picked dates', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let headers: { authorization: string };
  let blockA: string;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    app = await buildApp({ prisma, notifier: { notify: async () => {} }, logger: false });
    await app.ready();
  });
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    const a = await createBlockAndRoom(prisma, 'A', '101');
    const b = await createBlockAndRoom(prisma, 'B', '201');
    blockA = a.block.id;
    const stu = await createStudent(prisma, { email: 'range2026@vitstudent.ac.in', roomId: a.room.id });
    headers = await authHeadersForUser(prisma, (await createStaff(prisma, { role: 'SUPERADMIN', username: 'rangedir' })).id);
    const add = (x: typeof a, createdAt: string, extra: object = {}) =>
      prisma.request.create({ data: { roomId: x.room.id, blockId: x.block.id, createdById: stu.id, floor: 1, createdAt: new Date(createdAt), ...extra } });
    await add(a, '2026-03-01T18:29:00Z'); // 1 March 23:59 in India
    await add(a, '2026-03-01T18:30:00Z', { status: 'CLEANING_DONE', rating: 5 }); // 2 March 00:00
    await add(b, '2026-03-04T18:29:00Z', { status: 'COULD_NOT_COMPLETE' }); // 4 March 23:59
    await add(b, '2026-03-04T18:30:00Z'); // 5 March 00:00
  });

  const get = async (path: string, query: string) => app.inject({ method: 'GET', url: `${path}?${query}`, headers });
  const counts = async (query: string) => {
    const [o, i, a, r] = (await Promise.all(PATHS.map((p) => get(p, query)))).map((res) => res.json());
    return { overview: o.totals.requests, insights: i.totals.requests, analytics: a.overview.totalRequests, excel: r.items.length };
  };

  it('counts whole India days, both ends included, the same everywhere', async () => {
    expect(await counts('from=2026-03-02&to=2026-03-04')).toEqual({ overview: 2, insights: 2, analytics: 2, excel: 2 });
    expect(await counts('from=2026-03-01&to=2026-03-05')).toEqual({ overview: 4, insights: 4, analytics: 4, excel: 4 });
    expect(await counts('days=30')).toEqual({ overview: 0, insights: 0, analytics: 0, excel: 0 });

    const insights = (await get('/superadmin/insights', 'from=2026-03-02&to=2026-03-04')).json();
    expect(insights.days).toBe(3);
    expect(insights.perDay).toEqual([
      { date: '2026-03-02', requests: 1, done: 1 },
      { date: '2026-03-03', requests: 0, done: 0 },
      { date: '2026-03-04', requests: 1, done: 0 },
    ]);
    expect(insights.rating.count).toBe(1);
    expect((await get('/director/overview', 'from=2026-03-02&to=2026-03-04')).json().totals).toMatchObject({ done: 1, failed: 1, doneRate: 50 });
  });

  it('keeps one block to itself', async () => {
    const q = `from=2026-03-01&to=2026-03-05&blockId=${blockA}`;
    expect((await get('/superadmin/insights', q)).json().totals.requests).toBe(2);
    expect((await get('/superadmin/report', q)).json().items).toHaveLength(2);
  });

  it('refuses dates that make no sense', async () => {
    for (const q of ['from=2026-03-05&to=2026-03-01', 'from=2026-03-01', 'from=2026-13-01&to=2026-13-02', 'from=2024-01-01&to=2026-01-01', 'days=400']) {
      for (const p of PATHS) expect((await get(p, q)).statusCode, `${p}?${q}`).toBe(400);
    }
    expect((await get('/director/overview', 'from=2024-01-01&to=2024-12-31')).statusCode).toBe(200); // a full leap year
  });
});
