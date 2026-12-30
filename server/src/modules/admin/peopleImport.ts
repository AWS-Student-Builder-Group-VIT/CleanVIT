import { randomUUID } from 'node:crypto';
import { Prisma, type PrismaClient } from '@prisma/client';
import { blindIndex, encrypt } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { empIdProblem, nameProblem } from '../../lib/limits.js';
import { generateTemporaryPassword, hashPassword } from '../../lib/password.js';
import { revokeAllUserSessions } from '../../lib/session.js';
import { blockNameProblem, cleanBlockName, holdBlocksOpen, oldBlockName, parseFloors } from '../blocks/campus.js';

export interface StaffRow {
  name: string;
  empId: string;
  /** Empty keeps what is saved, which for someone new is every block. */
  block: string;
  /** "2 to 4". Empty keeps what is saved; "All" clears it. */
  floors?: string;
}

export interface SupervisorRow {
  name: string;
  username: string;
  email: string;
  /** "MH J, MH K" */
  blocks: string;
}

export interface PeopleResult {
  created: number;
  updated: number;
  unchanged: number;
  failed: { row: number; reason: string }[];
}

/** Only looks at the rows. `blocks` are the new blocks the same file adds first. */
export interface PeoplePreview {
  blocks: string[];
}

export const USERNAME = /^[A-Za-z0-9._-]{3,30}$/;
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/;

/** Finds open blocks by name as people type them, or says why there is none. */
async function blockFinder(prisma: PrismaClient, preview?: PeoplePreview) {
  const open = await prisma.block.findMany({ where: { closedAt: null }, select: { id: true, name: true } });
  const ids = new Map(open.map((b) => [cleanBlockName(b.name), b.id]));
  for (const name of preview?.blocks.map(cleanBlockName) ?? []) if (!ids.has(name)) ids.set(name, `new ${name}`);
  return (raw: string): { id: string } | { reason: string } => {
    const name = cleanBlockName(raw);
    const id = ids.get(name);
    if (id) return { id };
    const old = oldBlockName(name);
    if (old !== name && ids.has(old)) return { reason: `Rename block ${old} to ${name} first` };
    return { reason: blockNameProblem(name) ?? `There is no open block ${name}` };
  };
}

/** Two imports at once can both see a username as free; the database lets only one have it. */
const explain = (err: unknown): unknown =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002'
    ? Errors.conflict('TRY_AGAIN', 'Someone else added one of these people at the same moment. Try again')
    : err;

/** Everyone with a username, by username in small letters. Students have none. */
async function byUsername(prisma: PrismaClient) {
  const users = await prisma.user.findMany({
    where: { username: { not: null } },
    select: { id: true, role: true, name: true, username: true, emailHash: true, blockId: true, minFloor: true, maxFloor: true, supervisorBlocks: { select: { blockId: true } } },
  });
  return new Map(users.map((u) => [u.username!.toLowerCase(), u]));
}

/**
 * Adds people to the cleaning staff list, or updates those with the same employee ID. A row that
 * can't be used is reported and the rest still go in. Someone turned off stays off.
 */
export async function importStaff(prisma: PrismaClient, rows: StaffRow[], actorId: string, preview?: PeoplePreview): Promise<PeopleResult> {
  const [users, findBlock] = await Promise.all([byUsername(prisma), blockFinder(prisma, preview)]);
  const failed: PeopleResult['failed'] = [];
  const seen = new Set<string>();
  const fresh: Prisma.UserCreateManyInput[] = [];
  const changes: { id: string; data: { name: string; blockId: string | null; minFloor: number | null; maxFloor: number | null } }[] = [];

  rows.forEach((raw, i) => {
    const fail = (reason: string) => void failed.push({ row: i + 1, reason });
    const name = raw.name.trim();
    const empId = raw.empId.trim().toUpperCase();
    const saved = users.get(empId.toLowerCase());
    const problem = (name !== saved?.name && nameProblem(name)) || (!saved && empIdProblem(empId));
    if (problem) return fail(problem);
    if (saved && saved.role !== 'CLEANER') return fail('Someone who is not cleaning staff already has this employee ID');
    if (seen.has(empId)) return fail('This employee ID is in the file twice');
    let blockId = saved?.blockId ?? null;
    if (/^(all|every|any)( blocks?)?$/i.test(raw.block.trim())) blockId = null;
    else if (raw.block.trim()) {
      const found = findBlock(raw.block);
      if ('reason' in found) return fail(found.reason);
      blockId = found.id;
    }
    let floors = { minFloor: saved?.minFloor ?? null, maxFloor: saved?.maxFloor ?? null };
    const typed = raw.floors?.trim() ?? '';
    if (/^(all|every|any)( floors?)?$/i.test(typed)) floors = { minFloor: null, maxFloor: null };
    else if (typed) {
      const found = parseFloors(typed);
      if (!found) return fail('Write floors like 2 to 4');
      floors = found;
    }
    seen.add(empId);
    if (!saved) fresh.push({ id: randomUUID(), role: 'CLEANER', name, username: empId, blockId, ...floors });
    else if (saved.name !== name || saved.blockId !== blockId || saved.minFloor !== floors.minFloor || saved.maxFloor !== floors.maxFloor) changes.push({ id: saved.id, data: { name, blockId, ...floors } });
  });

  const result = { created: fresh.length, updated: changes.length, unchanged: seen.size - fresh.length - changes.length, failed };
  if (preview) return result;
  await prisma
    .$transaction(
      async (tx) => {
        await holdBlocksOpen(tx, [...fresh, ...changes.map((c) => c.data)].flatMap((p) => p.blockId ?? []));
        await tx.user.createMany({ data: fresh });
        for (const { id, data } of changes) await tx.user.update({ where: { id }, data });
        await tx.auditLog.create({
          data: { actorId, action: 'STAFF_IMPORT', meta: { total: rows.length, created: result.created, updated: result.updated, failedCount: failed.length } },
        });
      },
      { timeout: 20_000 },
    )
    .catch((err: unknown) => {
      throw explain(err);
    });
  return result;
}

/**
 * Adds supervisors, or updates those with the same username. Only new ones get a password, which is
 * returned this once. Someone turned off stays off.
 */
export async function importSupervisors(
  prisma: PrismaClient,
  rows: SupervisorRow[],
  actorId: string,
  preview?: PeoplePreview,
): Promise<PeopleResult & { passwords: { name: string; username: string; password: string }[] }> {
  const emailOf = (r: SupervisorRow) => r.email.trim().toLowerCase();
  const [users, findBlock, owners] = await Promise.all([
    byUsername(prisma),
    blockFinder(prisma, preview),
    prisma.user.findMany({
      where: { emailHash: { in: rows.map(emailOf).filter(Boolean).map((e) => blindIndex(e)) } },
      select: { id: true, emailHash: true },
    }),
  ]);
  const ownerOf = new Map(owners.map((o) => [o.emailHash, o.id]));
  const failed: PeopleResult['failed'] = [];
  const seen = new Set<string>();
  const seenEmail = new Set<string>();
  const fresh: { id: string; name: string; username: string; email: string; blockIds: string[] }[] = [];
  const changes: typeof fresh = [];

  rows.forEach((raw, i) => {
    const fail = (reason: string) => void failed.push({ row: i + 1, reason });
    const name = raw.name.trim();
    const username = raw.username.trim();
    const email = emailOf(raw);
    const key = username.toLowerCase();
    const saved = users.get(key);
    if (name !== saved?.name && nameProblem(name)) return fail(nameProblem(name)!);
    if (!saved && !USERNAME.test(username)) return fail('Username: 3 to 30 letters or numbers, no spaces');
    if (saved && saved.role !== 'SUPERVISOR') return fail('Someone who is not a supervisor already has this username');
    if (seen.has(key)) return fail('This username is in the file twice');
    if (email) {
      if (!EMAIL.test(email)) return fail('This is not an email address');
      const owner = ownerOf.get(blindIndex(email));
      if (owner && owner !== saved?.id) return fail('Someone already has this email');
      if (seenEmail.has(email)) return fail('This email is in the file twice');
    }
    const found = raw.blocks.split(/[,;/\n]/).filter((b) => b.trim()).map(findBlock);
    if (!found.length) return fail('Missing block');
    const bad = found.find((f) => 'reason' in f);
    if (bad && 'reason' in bad) return fail(bad.reason);
    const blockIds = [...new Set(found.flatMap((f) => ('id' in f ? [f.id] : [])))];
    seen.add(key);
    if (email) seenEmail.add(email);
    if (!saved) return void fresh.push({ id: randomUUID(), name, username, email, blockIds });
    const has = new Set([...(saved.blockId ? [saved.blockId] : []), ...saved.supervisorBlocks.map((b) => b.blockId)]);
    const same = saved.name === name && (!email || saved.emailHash === blindIndex(email)) && has.size === blockIds.length && blockIds.every((id) => has.has(id));
    if (!same) changes.push({ id: saved.id, name, username, email, blockIds });
  });

  const result = { created: fresh.length, updated: changes.length, unchanged: seen.size - fresh.length - changes.length, failed };
  if (preview) return { ...result, passwords: [] };

  const made = await Promise.all(
    fresh.map(async (s) => {
      const password = generateTemporaryPassword();
      return { ...s, password, passwordHash: await hashPassword(password) };
    }),
  );
  const details = ({ name, email, blockIds }: (typeof fresh)[number]) => ({
    name,
    blockId: blockIds[0]!,
    ...(email ? { emailEnc: encrypt(email), emailHash: blindIndex(email) } : {}),
  });
  await prisma
    .$transaction(
      async (tx) => {
        await holdBlocksOpen(tx, [...fresh, ...changes].flatMap((s) => s.blockIds));
        await tx.user.createMany({
          data: made.map((s) => ({ id: s.id, role: 'SUPERVISOR' as const, username: s.username, passwordHash: s.passwordHash, mustChangePassword: true, ...details(s) })),
        });
        for (const s of changes) await tx.user.update({ where: { id: s.id }, data: details(s) });
        await tx.supervisorBlock.deleteMany({ where: { userId: { in: changes.map((s) => s.id) } } });
        await tx.supervisorBlock.createMany({ data: [...fresh, ...changes].flatMap((s) => s.blockIds.map((blockId) => ({ userId: s.id, blockId }))) });
        await tx.auditLog.create({
          data: { actorId, action: 'SUPERVISORS_IMPORT', meta: { total: rows.length, created: result.created, updated: result.updated, failedCount: failed.length } },
        });
      },
      { timeout: 20_000 },
    )
    .catch((err: unknown) => {
      throw explain(err);
    });
  // The email is their sign-in: whoever used the old one is signed out.
  for (const s of changes) if (s.email && ownerOf.get(blindIndex(s.email)) !== s.id) await revokeAllUserSessions(prisma, s.id);
  return { ...result, passwords: made.map(({ name, username, password }) => ({ name, username, password })) };
}
