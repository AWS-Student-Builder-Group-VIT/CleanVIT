import type { Prisma, PrismaClient } from '@prisma/client';
import { Errors } from '../../lib/errors.js';
import { extractFloorFromRoom } from '../requests/allocation.js';

type Db = PrismaClient | Prisma.TransactionClient;

/** "k", "K-block" and "K block" all mean block K. */
export function cleanBlockName(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, ' ').replace(/[\s-]*BLOCK$/, '').trim();
}

export function cleanRoomNumber(raw: string): string {
  return raw.trim().toUpperCase().replace(/\s+/g, '');
}

/** Row for a new room. The floor is stored because the booking limits use it. */
export function newRoom(blockId: string, number: string) {
  return { blockId, number, floor: extractFloorFromRoom(number) };
}

export const MAX_BEDS = 20;
const TOP_FLOOR = 30;

/** "418" is room 18 of row "4", "G04" is room 4 of row "G", "418A" is room 18 of row "4…A". */
function splitRoom(number: string) {
  const m = /^(.*?)(\d{1,2})(\D*)$/.exec(number);
  return m ? { row: `${m[1]}|${m[2]!.length}|${m[3]}`, n: Number(m[2]) } : null;
}

const floorsText = (floors: number[]) => {
  const [low, high] = [Math.min(...floors), Math.max(...floors)].map((f) => (f === 0 ? 'ground' : String(f)));
  return low === high ? `its only floor is ${low}` : `its floors are ${low} to ${high}`;
};

/**
 * Says why a room can't be added to this block, or null when it can. The block's saved rooms are
 * the limit: a new one has to sit between the first and last room of a floor it already has.
 * A block with no rooms yet takes its first list, which then becomes the limit.
 */
export function roomChecker(blockName: string, saved: string[]): (number: string) => string | null {
  const known = new Set(saved);
  const rows = new Map<string, { first: string; last: string; min: number; max: number; floor: number }>();
  for (const number of saved) {
    const part = splitRoom(number);
    if (!part) continue;
    const row = rows.get(part.row);
    if (!row) rows.set(part.row, { first: number, last: number, min: part.n, max: part.n, floor: extractFloorFromRoom(number) });
    else if (part.n < row.min) Object.assign(row, { min: part.n, first: number });
    else if (part.n > row.max) Object.assign(row, { max: part.n, last: number });
  }
  return (number) => {
    if (known.has(number)) return null;
    const part = splitRoom(number);
    if (!saved.length) {
      return part && part.n > 0 && extractFloorFromRoom(number) <= TOP_FLOOR
        ? null
        : `${number} is not a room number. They look like 418 or G04, up to floor ${TOP_FLOOR}`;
    }
    const row = part && rows.get(part.row);
    if (row && part.n >= row.min && part.n <= row.max) return null;
    const floor = extractFloorFromRoom(number);
    const near = row ?? (part && [...rows.values()].find((r) => r.floor === floor));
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
  if (!block) throw Errors.badRequest('BLOCK_NOT_FOUND', `There is no open block ${name}`);
  const room = await db.room.findFirst({
    where: { blockId: block.id, number: { equals: number, mode: 'insensitive' } },
    include: { block: { select: { id: true, name: true } } },
  });
  if (!room) throw Errors.badRequest('ROOM_NOT_FOUND', `There is no room ${number} in block ${name}`);
  return room;
}
