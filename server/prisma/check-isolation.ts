import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { getEnv } from '../src/config/env.js';
import { buildApp } from '../src/app.js';
import { createSession } from '../src/lib/session.js';
import { BLOCK_NAMES, supervisorUsername, type BlockName } from './demoData.js';

/* -------------------------------------------------------------------------- */
/*  Tiny test harness                                                          */
/* -------------------------------------------------------------------------- */

let passed = 0;
let failed = 0;

function check(label: string, ok: boolean, detail = ''): void {
  if (ok) {
    passed++;
    console.log(`  PASS  ${label}`);
  } else {
    failed++;
    console.log(`  FAIL  ${label}${detail ? `  -> ${detail}` : ''}`);
  }
}

interface Actor {
  label: string;
  userId: string;
  token: string;
  ip: string; // each actor gets its own fake IP so the API rate limit (100/min per IP) is not hit
}

interface ApiResult {
  status: number;
  json: unknown;
}

let app: FastifyInstance;
const createdSessionIds: string[] = [];
let nextIp = 1;

async function makeActor(prisma: PrismaClient, userId: string, label: string): Promise<Actor> {
  const { token, sessionId } = await createSession(prisma, { userId });
  createdSessionIds.push(sessionId);
  nextIp++;
  return { label, userId, token, ip: `10.20.${Math.floor(nextIp / 250)}.${(nextIp % 250) + 1}` };
}

async function call(
  actor: Actor,
  method: 'GET' | 'POST',
  url: string,
  payload?: Record<string, unknown>,
): Promise<ApiResult> {
  const res = await app.inject({
    method,
    url,
    remoteAddress: actor.ip,
    headers: { authorization: `Bearer ${actor.token}` },
    ...(payload ? { payload } : {}),
  });
  let json: unknown = null;
  try {
    json = res.json();
  } catch {
    json = null;
  }
  return { status: res.statusCode, json };
}

function itemsOf(json: unknown): Array<{ id: string; roomNumber?: string }> {
  const items = (json as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? (items as Array<{ id: string; roomNumber?: string }>) : [];
}

function totalOf(json: unknown): number {
  return Number((json as { total?: unknown } | null)?.total ?? -1);
}

/* -------------------------------------------------------------------------- */
/*  Main                                                                       */
/* -------------------------------------------------------------------------- */

async function main(): Promise<void> {
  const env = getEnv();
  if (env.NODE_ENV === 'production') {
    console.error('Refusing to run the isolation check in production.');
    process.exit(1);
  }

  const prisma = new PrismaClient();
  await prisma.$connect();
  app = await buildApp({ prisma, logger: false });
  await app.ready();

  try {
    /* ---------------- Load the "ground truth" straight from the database ---------------- */
    const allRequests = await prisma.request.findMany({
      include: { room: { include: { block: true } } },
    });
    const idsByBlock = new Map<string, Set<string>>();
    for (const name of BLOCK_NAMES) idsByBlock.set(name, new Set());
    for (const r of allRequests) idsByBlock.get(r.room.block.name)?.add(r.id);

    const supervisors = new Map<BlockName, { id: string; blockId: string | null }>();
    for (const name of BLOCK_NAMES) {
      const sup = await prisma.user.findUnique({ where: { username: supervisorUsername(name) } });
      const block = await prisma.block.findUnique({ where: { name } });
      if (!sup || !block || sup.blockId !== block.id || (idsByBlock.get(name)?.size ?? 0) === 0) {
        console.error(
          `Demo data is missing or incomplete for Block ${name}. Run "pnpm db:reset-demo" first.`,
        );
        process.exitCode = 1;
        return;
      }
      supervisors.set(name, { id: sup.id, blockId: sup.blockId });
    }

    console.log('');
    console.log(
      `Database has ${allRequests.length} requests: ` +
        BLOCK_NAMES.map((n) => `Block ${n} = ${idsByBlock.get(n)?.size}`).join(', '),
    );

    // Snapshot used later to prove that blocked write attempts changed nothing.
    const feedbackBefore = await prisma.feedback.count();
    const statusBefore = new Map(allRequests.map((r) => [r.id, r.status]));

    /* ---------------- Part 1: every supervisor, against every OTHER block ---------------- */
    for (const name of BLOCK_NAMES) {
      const own = idsByBlock.get(name)!;
      const foreign = allRequests.filter((r) => !own.has(r.id));
      const actor = await makeActor(
        prisma,
        supervisors.get(name)!.id,
        `Supervisor ${supervisorUsername(name)}`,
      );

      console.log('');
      console.log(`${actor.label} (Block ${name}) - must see only Block ${name}`);

      // 1. List
      const list = await call(actor, 'GET', '/supervisor/requests?pageSize=100');
      const listed = itemsOf(list.json);
      const listedIds = listed.map((i) => i.id);
      check(
        'request list contains ONLY its own block',
        list.status === 200 && listedIds.every((id) => own.has(id)),
        `status ${list.status}, leaked ${listedIds.filter((id) => !own.has(id)).length}`,
      );
      check(
        `request list contains all ${own.size} of its own requests`,
        listedIds.length === own.size && totalOf(list.json) === own.size,
        `got ${listedIds.length}, total ${totalOf(list.json)}`,
      );
      console.log(
        `        sees rooms: ${listed
          .map((i) => i.roomNumber)
          .sort()
          .join(', ')}  (Block ${name} only)`,
      );

      // 2. Search by room number that also exists in other blocks
      const search = await call(actor, 'GET', '/supervisor/requests?q=101&pageSize=100');
      const searchIds = itemsOf(search.json).map((i) => i.id);
      check(
        'searching room "101" (exists in every block) returns only its own block',
        search.status === 200 && searchIds.length > 0 && searchIds.every((id) => own.has(id)),
        `status ${search.status}, found ${searchIds.length}`,
      );

      // 3. Statistics must match this block only
      const stats = await call(actor, 'GET', '/supervisor/stats');
      const dbPending = allRequests.filter((r) => own.has(r.id) && r.status === 'PENDING').length;
      const dbAssigned = allRequests.filter((r) => own.has(r.id) && r.status === 'ASSIGNED').length;
      const s = stats.json as { pendingCount?: number; assignedCount?: number } | null;
      check(
        `stats count only its block (pending ${dbPending}, assigned ${dbAssigned})`,
        stats.status === 200 && s?.pendingCount === dbPending && s?.assignedCount === dbAssigned,
        `got pending ${s?.pendingCount}, assigned ${s?.assignedCount}`,
      );

      // 4. Try to touch every request that belongs to ANOTHER block
      const bad = {
        detail: [] as string[],
        readFeedback: [] as string[],
        postFeedback: [] as string[],
        assign: [] as string[],
        couldNotComplete: [] as string[],
      };
      for (const r of foreign) {
        const tag = `${r.room.block.name}${r.room.number}`;
        if ((await call(actor, 'GET', `/supervisor/requests/${r.id}`)).status !== 404)
          bad.detail.push(tag);
        if ((await call(actor, 'GET', `/requests/${r.id}/feedback`)).status !== 404)
          bad.readFeedback.push(tag);
        if (
          (await call(actor, 'POST', `/requests/${r.id}/feedback`, { body: 'isolation-check' }))
            .status !== 404
        )
          bad.postFeedback.push(tag);
        if ((await call(actor, 'POST', `/supervisor/requests/${r.id}/assign`, {})).status !== 404)
          bad.assign.push(tag);
        if (
          (
            await call(actor, 'POST', `/supervisor/requests/${r.id}/could-not-complete`, {
              reason: 'isolation-check',
            })
          ).status !== 404
        )
          bad.couldNotComplete.push(tag);
      }
      const n = foreign.length;
      check(
        `cannot open details of the ${n} requests in other blocks (404)`,
        bad.detail.length === 0,
        bad.detail.join(', '),
      );
      check(
        `cannot read feedback of the ${n} requests in other blocks (404)`,
        bad.readFeedback.length === 0,
        bad.readFeedback.join(', '),
      );
      check(
        `cannot post feedback on the ${n} requests in other blocks (404)`,
        bad.postFeedback.length === 0,
        bad.postFeedback.join(', '),
      );
      check(
        `cannot assign the ${n} requests in other blocks (404)`,
        bad.assign.length === 0,
        bad.assign.join(', '),
      );
      check(
        `cannot mark the ${n} requests in other blocks could-not-complete (404)`,
        bad.couldNotComplete.length === 0,
        bad.couldNotComplete.join(', '),
      );

      // 5. Role boundaries
      check(
        'cannot use admin endpoints (404)',
        (await call(actor, 'GET', '/admin/audit')).status === 404,
      );
      check(
        'cannot use student endpoints (404)',
        (await call(actor, 'GET', '/requests')).status === 404,
      );
    }

    /* ---------------- Part 2: every student, against every request outside their room ---------------- */
    const profiles = await prisma.studentProfile.findMany({
      where: { status: 'VERIFIED' },
      include: { user: true, room: { include: { block: true } } },
      orderBy: { regNoHash: 'asc' },
    });

    console.log('');
    console.log(`Students (${profiles.length}) - must see only their own room's requests`);

    let studentsOk = 0;
    const studentProblems: string[] = [];
    for (const p of profiles) {
      const tag = `Block ${p.room.block.name} room ${p.room.number} (${p.user.name})`;
      const actor = await makeActor(prisma, p.userId, tag);
      const ownIds = new Set(allRequests.filter((r) => r.roomId === p.roomId).map((r) => r.id));
      const foreign = allRequests.filter((r) => r.roomId !== p.roomId);
      const problems: string[] = [];

      const list = await call(actor, 'GET', '/requests?pageSize=100');
      const listedIds = itemsOf(list.json).map((i) => i.id);
      if (
        list.status !== 200 ||
        listedIds.length !== ownIds.size ||
        !listedIds.every((id) => ownIds.has(id))
      ) {
        problems.push(`own list wrong (got ${listedIds.length}, expected ${ownIds.size})`);
      }

      for (const r of foreign) {
        const where = `${r.room.block.name}${r.room.number}`;
        const attempts: Array<[string, ApiResult]> = [
          ['detail', await call(actor, 'GET', `/requests/${r.id}`)],
          ['read-feedback', await call(actor, 'GET', `/requests/${r.id}/feedback`)],
          [
            'post-feedback',
            await call(actor, 'POST', `/requests/${r.id}/feedback`, { body: 'isolation-check' }),
          ],
          ['confirm', await call(actor, 'POST', `/requests/${r.id}/confirm`, {})],
          ['cancel', await call(actor, 'POST', `/requests/${r.id}/cancel`, {})],
        ];
        for (const [what, res] of attempts) {
          if (res.status !== 404) problems.push(`${what} on ${where} returned ${res.status}`);
        }
      }

      if (problems.length === 0) {
        studentsOk++;
      } else {
        studentProblems.push(`${tag}: ${problems.join('; ')}`);
      }
    }
    check(
      `all ${profiles.length} students: own list correct, and every other room's request returns 404 (detail, feedback, confirm, cancel)`,
      studentsOk === profiles.length,
      studentProblems.join(' | '),
    );

    /* ---------------- Part 3: prove the blocked attempts changed nothing ---------------- */
    console.log('');
    console.log('Data integrity after all the blocked attempts');
    const feedbackAfter = await prisma.feedback.count();
    check(
      'no feedback rows were added',
      feedbackAfter === feedbackBefore,
      `before ${feedbackBefore}, after ${feedbackAfter}`,
    );

    const after = await prisma.request.findMany({ select: { id: true, status: true } });
    const changed = after.filter((r) => statusBefore.get(r.id) !== r.status);
    check('no request changed status', changed.length === 0, `${changed.length} changed`);

    /* ---------------- Result ---------------- */
    console.log('');
    console.log(`Result: ${passed} passed, ${failed} failed.`);
    if (failed === 0) {
      console.log("Block isolation is working: no block can see or change another block's data.");
    } else {
      console.log(
        'ISOLATION PROBLEM FOUND. Run "pnpm db:reset-demo" to restore clean demo data, then tell Sohum which check failed.',
      );
      process.exitCode = 1;
    }
  } finally {
    // Remove the temporary sessions this script created.
    if (createdSessionIds.length > 0) {
      await prisma.session.deleteMany({ where: { id: { in: createdSessionIds } } });
    }
    await app.close();
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Isolation check crashed:', err);
  process.exit(1);
});