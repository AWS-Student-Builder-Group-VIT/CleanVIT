import type { Prisma, PrismaClient } from '@prisma/client';

/** Room cleaning is meant for about 3 times a week, so a room gets 3 x 52 = 156 a year. */
export const ROOM_CLEANINGS_PER_WEEK = 3;
export const YEARLY_ROOM_CLEANING_LIMIT = ROOM_CLEANINGS_PER_WEEK * 52;

const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;

/** The India calendar year now, and when it started (1 January, midnight India time). */
export function istYear(now = new Date()): { year: number; start: Date } {
  const year = new Date(now.getTime() + IST_OFFSET_MS).getUTCFullYear();
  return { year, start: new Date(Date.UTC(year, 0, 1) - IST_OFFSET_MS) };
}

/**
 * How often this room was really cleaned this year, shared by everyone living in it. Only CLEANING_DONE
 * counts: not open, cancelled, not-cleaned or never-confirmed requests. Dustbin and corridor requests are
 * not room cleaning. Nor do last year's students' use up the new ones': those have no student any more.
 */
export async function roomCleaningsThisYear(
  db: PrismaClient | Prisma.TransactionClient,
  roomId: string,
  now = new Date(),
): Promise<{ year: number; used: number; limit: number }> {
  const { year, start } = istYear(now);
  const used = await db.request.count({
    where: { roomId, createdById: { not: null }, serviceType: 'ROOM_CLEANING', createdAt: { gte: start }, status: 'CLEANING_DONE' },
  });
  return { year, used, limit: YEARLY_ROOM_CLEANING_LIMIT };
}
