import type { Prisma, PrismaClient } from '@prisma/client';
import { Errors } from '../../lib/errors.js';
import { extractFloorFromRoom } from '../requests/allocation.js';

type Db = PrismaClient | Prisma.TransactionClient;

/** "mh a", "MHA", "MH-A" and "MH A-block" all mean block MH A. */
export function cleanBlockName(raw: string): string {
  return raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s-]*BLOCK$/, '')
    .trim()
    .replace(/^(MH|LH)[\s-]*(?=\S)/, '$1 ');
}

/** The men's and ladies' hostels both have an A block, so a name always starts with its hostel. */
export const HOSTELS = ['MH', 'LH'] as const;
export type Hostel = (typeof HOSTELS)[number];

/** Why this can't be a block's name, or null when it can. Expects `cleanBlockName` to have run. */
export function blockNameProblem(name: string): string | null {
  if (/^(MH|LH) [A-Z0-9][A-Z0-9 &-]{0,9}$/.test(name)) return null;
  if (/^[A-Z0-9][A-Z0-9 &-]{0,9}$/.test(name) && !/^(MH|LH)/.test(name)) return `Write MH ${name} or LH ${name}`;
  return 'Block name: MH or LH, a space, then up to 10 letters or numbers, like MH A';
}

/** Blocks from before the hostel was part of the name: "A" stands in the way of both MH A and LH A. */
export const oldBlockName = (name: string) => name.replace(/^(MH|LH) /, '');

/** The username for a block's own supervisor: supMHA for MH A. The website uses the same rule. */
const blockUsername = (name: string) => `sup${name.replace(/[^A-Za-z0-9]/g, '')}`;

export async function createBlock(tx: Prisma.TransactionClient, name: string) {
  // A renamed block keeps its old username, so the plain one may be taken.
  let supervisorUsername = blockUsername(name);
  for (let n = 2; await tx.block.findFirst({ where: { supervisorUsername }, select: { id: true } }); n++) {
    supervisorUsername = `${blockUsername(name)}${n}`;
  }
  return tx.block.create({ data: { name, supervisorUsername }, select: { id: true, name: true } });
}

export function cleanRoomNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

export const MAX_BEDS = 20;
/** Only catches typing mistakes. What a block really has comes from its own rooms. */
export const MAX_FLOOR = 99;

export interface SavedRoom {
  number: string;
  floor: number;
}

/** "3", "Floor 3", "G", "Ground": a floor as people write it. Null when it isn't one. */
export function parseFloor(raw: string): number | null {
  const text = raw.trim().toUpperCase().replace(/\s*FLOOR\s*/, '');
  if (/^(G|GF|GROUND)$/.test(text)) return 0;
  return /^\d{1,2}$/.test(text) ? Number(text) : null;
}

/** "2 to 4", "G-2" or just "3": the floors someone works on. Null when it isn't that. */
export function parseFloors(raw: string): { minFloor: number; maxFloor: number } | null {
  const [from = '', to = from, more] = raw.replace(/floors?/gi, '').split(/-|–|\bto\b/i);
  const [minFloor, maxFloor] = [parseFloor(from), parseFloor(to)];
  return more === undefined && minFloor !== null && maxFloor !== null && minFloor <= maxFloor ? { minFloor, maxFloor } : null;
}

/** "418" is room 18 of row "4", "G04" is room 4 of row "G", "418A" is room 18 of row "4…A". */
function splitRoom(number: string) {
  const m = /^(.*?)(\d{1,2})(\D*)$/.exec(number);
  return m ? { row: `${m[1]}|${m[2]!.length}|${m[3]}`, n: Number(m[2]) } : null;
}

/**
 * The floor of a new room nobody gave one for, worked out from the block itself: the same floor as
 * its row, else as far off its number as the closest row is. So where 101 is on the ground floor,
 * 201 is on the first.
 */
export function floorFinder(saved: SavedRoom[]): (number: string) => number {
  const rows = new Map<string, { guess: number; floor: number }>();
  for (const r of saved) {
    const part = splitRoom(r.number);
    if (part && !rows.has(part.row)) rows.set(part.row, { guess: extractFloorFromRoom(r.number), floor: r.floor });
  }
  return (number) => {
    const same = rows.get(splitRoom(number)?.row ?? '');
    if (same) return same.floor;
    const guess = extractFloorFromRoom(number);
    if (guess === 0) return 0;
    const near = [...rows.values()].filter((r) => r.guess > 0).sort((a, b) => Math.abs(a.guess - guess) - Math.abs(b.guess - guess))[0];
    return Math.max(0, near ? guess + near.floor - near.guess : guess);
  };
}

/** Why this can't be a room number at all, in any block. */
export function roomNumberProblem(number: string): string | null {
  const part = splitRoom(number);
  return part && part.n > 0 && extractFloorFromRoom(number) <= MAX_FLOOR
    ? null
    : `${number} is not a room number. They look like 418 or G04`;
}

const floorsText = (floors: number[]) => {
  const [low, high] = [Math.min(...floors), Math.max(...floors)].map((f) => (f === 0 ? 'ground' : String(f)));
  return low === high ? `its only floor is ${low}` : `its floors are ${low} to ${high}`;
};

/**
 * Says why a room isn't in this block, or null when it can be. The block's saved rooms are the
 * limit: another one has to sit between the first and last room of a row it already has. A block
 * with no rooms yet takes its first list, which then becomes the limit. Only a sheet the
 * superadmin says is complete, or a layout edit, can go past it.
 */
export function roomChecker(blockName: string, saved: SavedRoom[]): (number: string) => string | null {
  const known = new Set(saved.map((r) => r.number));
  const rows = new Map<string, { first: string; last: string; min: number; max: number; floor: number }>();
  for (const { number, floor } of saved) {
    const part = splitRoom(number);
    if (!part) continue;
    const row = rows.get(part.row);
    if (!row) rows.set(part.row, { first: number, last: number, min: part.n, max: part.n, floor });
    else if (part.n < row.min) Object.assign(row, { min: part.n, first: number });
    else if (part.n > row.max) Object.assign(row, { max: part.n, last: number });
  }
  const floorOf = floorFinder(saved);
  return (number) => {
    if (known.has(number)) return null;
    if (!saved.length) return roomNumberProblem(number);
    const part = splitRoom(number);
    const row = part && rows.get(part.row);
    if (row && part.n >= row.min && part.n <= row.max) return null;
    const near = row ?? (part && [...rows.values()].find((r) => r.floor === floorOf(number)));
    const why = near
      ? `that floor has ${near.first} to ${near.last}`
      : rows.size
        ? floorsText([...rows.values()].map((r) => r.floor))
        : 'it is not like the rooms saved there';
    return `Block ${blockName} has no room ${number}: ${why}`;
  };
}

/**
 * Refuses if every bed in the room is taken. Holds the room until the transaction ends, so two
 * people can't be put in the last bed at once. Students already there are never moved out.
 */
export async function requireBed(tx: Prisma.TransactionClient, roomId: string, userId?: string): Promise<void> {
  const [room] = await tx.$queryRaw<{ number: string; beds: number | null }[]>`
    SELECT number, beds FROM "Room" WHERE id = ${roomId} FOR UPDATE`;
  if (!room || room.beds === null) return;
  const living = await tx.studentProfile.count({
    where: { roomId, user: { isActive: true }, ...(userId ? { userId: { not: userId } } : {}) },
  });
  if (living >= room.beds) throw Errors.conflict('ROOM_FULL', `Room ${room.number} is full (${living} of ${room.beds} beds taken)`);
}

/** Turning a student back on needs a free bed in their room, as someone may have taken it. */
export async function requireBedToTurnOn(tx: Prisma.TransactionClient, userId: string): Promise<void> {
  const profile = await tx.studentProfile.findFirst({
    where: { userId, user: { role: 'STUDENT', isActive: false } },
    select: { roomId: true },
  });
  if (profile) await requireBed(tx, profile.roomId, userId);
}

/**
 * Stops the block being closed or deleted until this transaction ends, and refuses if it
 * already is. Closing takes FOR UPDATE on the same row, so the two can never overlap.
 */
export async function requireOpenBlock(tx: Prisma.TransactionClient, blockId: string): Promise<void> {
  const [row] = await tx.$queryRaw<{ closedAt: Date | null }[]>`
    SELECT "closedAt" FROM "Block" WHERE id = ${blockId} FOR SHARE`;
  if (!row) throw Errors.notFound('Block not found');
  if (row.closedAt) throw Errors.conflict('BLOCK_CLOSED', 'This block is closed');
}

/** The same for all the blocks an import touches. */
export async function holdBlocksOpen(tx: Prisma.TransactionClient, blockIds: string[]): Promise<void> {
  const ids = [...new Set(blockIds)];
  const open = await tx.$queryRaw<unknown[]>`
    SELECT id FROM "Block" WHERE id = ANY(${ids}::text[]) AND "closedAt" IS NULL ORDER BY id FOR SHARE`;
  if (open.length !== ids.length) throw Errors.conflict('BLOCK_CLOSED', 'A block was closed during the import. Try again');
}

/** The same, but nobody can book in the block either until this transaction ends. For changing its floors. */
export async function lockOpenBlock(tx: Prisma.TransactionClient, blockId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM "Block" WHERE id = ${blockId} FOR UPDATE`;
  await requireOpenBlock(tx, blockId);
}

/** The room a student is being put in. It must already exist, so a typing mistake can't make a new block. */
export async function findOpenRoom(db: Db, blockName: string, roomNumber: string) {
  const name = cleanBlockName(blockName);
  const number = cleanRoomNumber(roomNumber);
  if (!name || !number) {
    throw Errors.badRequest('INVALID_LOCATION', 'Block and room number are required');
  }
  const block = await db.block.findFirst({
    where: { name: { equals: name, mode: 'insensitive' }, closedAt: null },
    select: { id: true },
  });
  if (!block) throw Errors.badRequest('BLOCK_NOT_FOUND', blockNameProblem(name) ?? `There is no open block ${name}`);
  const room = await db.room.findFirst({
    where: { blockId: block.id, number: { equals: number, mode: 'insensitive' } },
    include: { block: { select: { id: true, name: true } } },
  });
  if (!room) throw Errors.badRequest('ROOM_NOT_FOUND', `There is no room ${number} in block ${name}`);
  return room;
}
