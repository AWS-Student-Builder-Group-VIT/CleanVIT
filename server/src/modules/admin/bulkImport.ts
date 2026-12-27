import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { getEnv } from '../../config/env.js';
import { blindIndex, encrypt } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { nameProblem, regNoProblem } from '../../lib/limits.js';
import { blockNameProblem, cleanBlockName, cleanRoomNumber, holdBlocksOpen } from '../blocks/campus.js';

/** Room for a few thousand rows in one call; every other route keeps the small default. */
export const IMPORT_BODY_LIMIT = 2 * 1024 * 1024;

export interface BulkStudentRow {
  regNo: string;
  email: string;
  name: string;
  block: string;
  room: string;
}

export interface BulkStudentResult {
  succeeded: number;
  created: number;
  updated: number;
  unchanged: number;
  failed: { row: number; email?: string; reason: string }[];
}

/** Only looks at the rows. `rooms` are the rooms the same file adds or changes first. */
export interface StudentPreview {
  rooms: { block: string; number: string; beds: string }[];
}

/** Rooms of the open blocks named, found by block and room as people type them. */
async function openRooms(prisma: PrismaClient, wanted: Set<string>, preview?: StudentPreview) {
  const all = await prisma.block.findMany({ where: { closedAt: null }, select: { id: true, name: true } });
  const blocks = new Map(all.map((b) => [cleanBlockName(b.name), b.id]).filter(([name]) => wanted.has(name!)) as [string, string][]);
  const rooms = await prisma.room.findMany({
    where: { blockId: { in: [...blocks.values()] } },
    select: { id: true, blockId: true, number: true, beds: true },
  });
  const ids = new Map(rooms.map((r) => [`${r.blockId}|${cleanRoomNumber(r.number)}`, r.id]));
  const byId = new Map(rooms.map((r) => [r.id, r]));
  for (const r of preview?.rooms ?? []) {
    const [name, number, beds] = [cleanBlockName(r.block), cleanRoomNumber(r.number), Number(r.beds) || null];
    if (!wanted.has(name)) continue;
    const blockId = blocks.get(name) ?? `new ${name}`;
    blocks.set(name, blockId);
    const key = `${blockId}|${number}`;
    const saved = byId.get(ids.get(key) ?? '');
    if (saved) saved.beds = beds ?? saved.beds;
    else {
      const room = { id: `new ${key}`, blockId, number, beds };
      rooms.push(room);
      byId.set(room.id, room);
      ids.set(key, room.id);
    }
  }
  return { blocks, rooms, roomId: (block: string, number: string) => ids.get(`${blocks.get(block)}|${number}`) };
}

/**
 * Adds or updates students, already approved, with their block and room. A row that can't be
 * used is reported and the rest still go in. Sending the same rows again changes nothing.
 * The room must already exist, so a typing mistake can't make a new block.
 */
export async function bulkImportStudents(prisma: PrismaClient, rows: BulkStudentRow[], actorId: string, preview?: StudentPreview): Promise<BulkStudentResult> {
  const run = () => importOnce(prisma, rows, actorId, preview);
  return run().catch((err: unknown) => {
    // A student signed in for the first time halfway through: look again, now they exist.
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') return run();
    throw err;
  });
}

async function importOnce(prisma: PrismaClient, rows: BulkStudentRow[], actorId: string, preview?: StudentPreview): Promise<BulkStudentResult> {
  const domains = getEnv().ALLOWED_EMAIL_DOMAINS;
  const failed: BulkStudentResult['failed'] = [];
  const seenEmail = new Set<string>();
  const seenReg = new Set<string>();

  const valid = rows.flatMap((raw, i) => {
    const email = raw.email.trim().toLowerCase();
    const name = raw.name.trim();
    const block = cleanBlockName(raw.block);
    const number = cleanRoomNumber(raw.room);
    const regNo = raw.regNo.trim().toUpperCase();
    const fail = (reason: string) => {
      failed.push({ row: i + 1, ...(email ? { email } : {}), reason });
      return [];
    };
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return fail('Invalid or missing email');
    if (!domains.includes(email.split('@')[1]!)) return fail('Not a VIT email, so this student could never sign in');
    if (!name) return fail('Missing student name');
    if (!block || !number) return fail('Missing block or room');
    if (name.length > 120 || block.length > 50 || number.length > 20 || regNo.length > 30) return fail('A value is too long');
    if (seenEmail.has(email)) return fail('This email is in the file twice');
    if (regNo && seenReg.has(regNo)) return fail('This reg no is in the file twice');
    seenEmail.add(email);
    if (regNo) seenReg.add(regNo);
    return [{ row: i + 1, email, name, block, number, regNo, emailHash: blindIndex(email), regNoHash: regNo ? blindIndex(regNo) : null }];
  });

  const [users, regOwners, { blocks, rooms, roomId }] = await Promise.all([
    prisma.user.findMany({
      where: { emailHash: { in: valid.map((v) => v.emailHash) } },
      select: { id: true, role: true, name: true, isActive: true, emailHash: true, profile: { select: { roomId: true, regNoHash: true, status: true } } },
    }),
    prisma.studentProfile.findMany({
      where: { regNoHash: { in: valid.flatMap((v) => v.regNoHash ?? []) } },
      select: { regNoHash: true, userId: true },
    }),
    openRooms(prisma, new Set(valid.map((v) => v.block)), preview),
  ]);
  const userByEmail = new Map(users.map((u) => [u.emailHash, u]));
  const ownerByReg = new Map(regOwners.map((p) => [p.regNoHash, p.userId]));

  const placeable = valid.filter((v) => {
    const user = userByEmail.get(v.emailHash);
    const owner = v.regNoHash ? ownerByReg.get(v.regNoHash) : undefined;
    const reason =
      user && user.role !== 'STUDENT'
        ? 'This email belongs to a staff account'
        : owner && owner !== user?.id
          ? 'Another student already has this registration number'
          : user?.name !== v.name && nameProblem(v.name)
            ? nameProblem(v.name)
            : v.regNo && user?.profile?.regNoHash !== v.regNoHash && regNoProblem(v.regNo)
              ? regNoProblem(v.regNo)
              : !blocks.has(v.block)
                ? (blockNameProblem(v.block) ?? `There is no open block ${v.block}`)
                : !roomId(v.block, v.number)
                  ? `There is no room ${v.number} in block ${v.block}`
                  : null;
    if (reason) failed.push({ row: v.row, email: v.email, reason });
    return !reason;
  });

  // Who gets a bed is worked out for the whole file, so students can swap rooms in one go.
  const bedsOf = new Map(rooms.flatMap((r) => (r.beds === null ? [] : [[r.id, r] as const])));
  const living = await prisma.studentProfile.findMany({
    where: { roomId: { in: [...bedsOf.keys()] }, user: { isActive: true } },
    select: { userId: true, roomId: true },
  });
  const livesIn = new Map(living.map((p) => [p.userId, p.roomId]));
  let usable = placeable.map((v) => ({ ...v, userId: userByEmail.get(v.emailHash)?.id, to: roomId(v.block, v.number)! }));
  // Someone turned away stays where they were, which can fill that room too: repeat until it settles.
  for (let settled = false; !settled; ) {
    settled = true;
    const leaving = new Map(usable.flatMap((v) => (v.userId ? [[v.userId, v.to] as const] : [])));
    const taken = new Map<string, number>();
    for (const p of living) {
      if ((leaving.get(p.userId) ?? p.roomId) === p.roomId) taken.set(p.roomId, (taken.get(p.roomId) ?? 0) + 1);
    }
    usable = usable.filter((v) => {
      const room = bedsOf.get(v.to);
      if (!room || (v.userId && livesIn.get(v.userId) === v.to)) return true;
      const n = taken.get(v.to) ?? 0;
      if (n < room.beds!) {
        taken.set(v.to, n + 1);
        return true;
      }
      settled = false;
      failed.push({ row: v.row, email: v.email, reason: `Room ${v.number} in block ${v.block} is full (${room.beds} beds)` });
      return false;
    });
  }
  const filling = [...new Set(usable.filter((v) => bedsOf.has(v.to) && !(v.userId && livesIn.get(v.userId) === v.to)).map((v) => v.to))];

  const newUsers: Prisma.UserCreateManyInput[] = [];
  const newProfiles: Prisma.StudentProfileCreateManyInput[] = [];
  const changed: { id: string; name: string }[] = [];
  const changedProfiles: { userId: string; roomId: string; regNoEnc: string | null; regNoHash: string | null }[] = [];
  let updated = 0;

  for (const v of usable) {
    const user = userByEmail.get(v.emailHash);
    const profile = { roomId: roomId(v.block, v.number)!, regNoEnc: v.regNo ? encrypt(v.regNo) : null, regNoHash: v.regNoHash };
    const approved = { status: 'VERIFIED' as const, source: 'CSV' as const, decidedBy: actorId };
    if (!user) {
      const id = randomUUID();
      newUsers.push({ id, role: 'STUDENT', name: v.name, emailEnc: encrypt(v.email), emailHash: v.emailHash });
      newProfiles.push({ userId: id, ...profile, ...approved });
      continue;
    }
    const p = user.profile;
    const userDiffers = user.name !== v.name || !user.isActive;
    // An empty reg no in the file never wipes one we already have.
    const profileDiffers = !!p && (p.roomId !== profile.roomId || p.status !== 'VERIFIED' || (!!v.regNoHash && p.regNoHash !== v.regNoHash));
    if (userDiffers) changed.push({ id: user.id, name: v.name });
    if (!p) newProfiles.push({ userId: user.id, ...profile, ...approved });
    else if (profileDiffers) changedProfiles.push({ userId: user.id, ...profile });
    if (userDiffers || !p || profileDiffers) updated++;
  }

  const result: BulkStudentResult = {
    succeeded: usable.length,
    created: newUsers.length,
    updated,
    unchanged: usable.length - newUsers.length - updated,
    failed: failed.sort((a, b) => a.row - b.row),
  };

  if (preview) return result;

  const usedBlocks = [...new Set(usable.map((v) => blocks.get(v.block)!))];
  await prisma.$transaction(
    async (tx) => {
      // Keeps these blocks from being closed until the rows are in (closing locks the same rows).
      await holdBlocksOpen(tx, usedBlocks);
      if (filling.length) await tx.$queryRaw`SELECT id FROM "Room" WHERE id = ANY(${filling}::text[]) ORDER BY id FOR UPDATE`;
      await tx.user.createMany({ data: newUsers });
      await tx.studentProfile.createMany({ data: newProfiles });
      // One statement each, so a file that moves a whole hostel is as quick as a new one.
      await tx.$executeRaw`
        UPDATE "User" u SET "name" = d.name, "isActive" = true
        FROM unnest(${changed.map((c) => c.id)}::text[], ${changed.map((c) => c.name)}::text[]) AS d(id, name)
        WHERE u.id = d.id`;
      await tx.$executeRaw`
        UPDATE "StudentProfile" p
        SET "roomId" = d.room, "regNoEnc" = COALESCE(d.enc, p."regNoEnc"), "regNoHash" = COALESCE(d.hash, p."regNoHash"),
            "status" = 'VERIFIED', "source" = 'CSV', "decidedBy" = ${actorId}, "updatedAt" = (now() AT TIME ZONE 'UTC')
        FROM unnest(
          ${changedProfiles.map((c) => c.userId)}::text[], ${changedProfiles.map((c) => c.roomId)}::text[],
          ${changedProfiles.map((c) => c.regNoEnc)}::text[], ${changedProfiles.map((c) => c.regNoHash)}::text[]
        ) AS d(id, room, enc, hash)
        WHERE p."userId" = d.id`;
      // Someone may have been given one of these beds since we counted.
      const over = await tx.$queryRaw<unknown[]>`
        SELECT r.id FROM "Room" r JOIN "StudentProfile" p ON p."roomId" = r.id JOIN "User" u ON u.id = p."userId" AND u."isActive"
        WHERE r.id = ANY(${filling}::text[]) GROUP BY r.id HAVING count(*) > r.beds`;
      if (over.length) throw Errors.conflict('ROOM_FULL', 'A room filled up during the import. Try again');
      await tx.auditLog.create({
        data: {
          actorId,
          action: 'STUDENTS_BULK_IMPORT',
          meta: { total: rows.length, succeeded: result.succeeded, created: result.created, updated, failedCount: failed.length },
        },
      });
    },
    { timeout: 20_000 },
  );
  return result;
}
