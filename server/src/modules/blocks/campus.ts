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
