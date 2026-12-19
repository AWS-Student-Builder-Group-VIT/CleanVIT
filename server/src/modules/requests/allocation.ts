import type { Prisma, PrismaClient } from '@prisma/client';
import { Errors } from '../../lib/errors.js';

export const DEFAULT_MAX_CAPACITY = 5;

export const DEFAULT_TIME_SLOTS = [
  { label: '09:00 - 09:30', startTime: '09:00', endTime: '09:30', durationMinutes: 30, sortOrder: 1 },
  { label: '09:30 - 10:00', startTime: '09:30', endTime: '10:00', durationMinutes: 30, sortOrder: 2 },
  { label: '10:00 - 10:30', startTime: '10:00', endTime: '10:30', durationMinutes: 30, sortOrder: 3 },
  { label: '10:30 - 11:00', startTime: '10:30', endTime: '11:00', durationMinutes: 30, sortOrder: 4 },
  { label: '11:00 - 11:30', startTime: '11:00', endTime: '11:30', durationMinutes: 30, sortOrder: 5 },
  { label: '14:00 - 14:30', startTime: '14:00', endTime: '14:30', durationMinutes: 30, sortOrder: 6 },
  { label: '14:30 - 15:00', startTime: '14:30', endTime: '15:00', durationMinutes: 30, sortOrder: 7 },
  { label: '15:00 - 15:30', startTime: '15:00', endTime: '15:30', durationMinutes: 30, sortOrder: 8 },
  { label: '15:30 - 16:00', startTime: '15:30', endTime: '16:00', durationMinutes: 30, sortOrder: 9 },
  { label: '16:00 - 16:30', startTime: '16:00', endTime: '16:30', durationMinutes: 30, sortOrder: 10 },
] as const;

/**
 * Extracts floor number from a VIT hostel room number (e.g. "204" -> 2, "1105" -> 11, "G04" -> 0).
 */
export function extractFloorFromRoom(roomNumber: string): number {
  const trimmed = roomNumber.trim().toUpperCase();
  if (trimmed.startsWith('G')) return 0;
  const digits = trimmed.replace(/\D/g, '');
  if (!digits) return 1;
  if (digits.length <= 2) return 0;
  if (digits.length === 3) return Number.parseInt(digits.slice(0, 1), 10);
  return Number.parseInt(digits.slice(0, digits.length - 2), 10);
}

/**
 * Groups floors into 3-floor batches (2-4, 5-7, 8-10, 11-13, ...).
 * Ground and 1st floor fall into "Floors 0-1".
 */
export function getFloorGroupRange(floor: number): {
  minFloor: number;
  maxFloor: number;
  name: string;
} {
  if (floor <= 1) {
    return { minFloor: 0, maxFloor: 1, name: 'Floors 0-1' };
  }
  const groupIndex = Math.floor((floor - 2) / 3);
  const minFloor = 2 + groupIndex * 3;
  const maxFloor = minFloor + 2;
  return { minFloor, maxFloor, name: `Floors ${minFloor}-${maxFloor}` };
}

export function normalizeSlotDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

export async function resolveOrCreateFloorGroup(
  tx: Prisma.TransactionClient,
  blockId: string,
  floor: number,
) {
  const existing = await tx.floorGroup.findFirst({
    where: {
      blockId,
      isActive: true,
      minFloor: { lte: floor },
      maxFloor: { gte: floor },
    },
  });
  if (existing) return existing;

  const range = getFloorGroupRange(floor);
  // Many students can book a floor's very first slot at the same moment. Insert-or-skip
  // (ON CONFLICT DO NOTHING) so the losers of that race don't get a duplicate-key error.
  await tx.floorGroup.createMany({
    data: [
      {
        blockId,
        name: range.name,
        minFloor: range.minFloor,
        maxFloor: range.maxFloor,
        maxCapacity: DEFAULT_MAX_CAPACITY,
        isActive: true,
      },
    ],
    skipDuplicates: true,
  });
  return tx.floorGroup.findUniqueOrThrow({
    where: { blockId_minFloor_maxFloor: { blockId, minFloor: range.minFloor, maxFloor: range.maxFloor } },
  });
}

/**
 * Atomically locks the FloorGroup row and verifies capacity (< maxCapacity) for the given slot.
 * Shared capacity across all 3 cleaning services (Room, Dustbin, Corridor).
 */
export async function reserveFloorGroupSlot(
  tx: Prisma.TransactionClient,
  params: {
    blockId: string;
    floor: number;
    slotDate: Date;
    slotStart: string;
  },
): Promise<{ floorGroupId: string; occupied: number; maxCapacity: number }> {
  const group = await resolveOrCreateFloorGroup(tx, params.blockId, params.floor);

  // Row-level lock on FloorGroup serializes concurrent bookings for the same 3-floor batch.
  await tx.$queryRaw`SELECT id FROM "FloorGroup" WHERE id = ${group.id} FOR UPDATE`;

  const occupied = await countSlotUse(tx, group.id, params.slotDate, params.slotStart);

  if (occupied >= group.maxCapacity) {
    throw Errors.conflict(
      'SLOT_FULL',
      `Time slot ${params.slotStart} is full for ${group.name} (${occupied}/${group.maxCapacity})`,
      { floorGroupId: group.id, occupied, maxCapacity: group.maxCapacity },
    );
  }

  return {
    floorGroupId: group.id,
    occupied: occupied + 1,
    maxCapacity: group.maxCapacity,
  };
}

/** Statuses whose slot still takes up room in the floor group. */
export const SLOT_HOLDING_STATUSES = [
  'PENDING',
  'ASSIGNED',
  'CLEANING_PENDING',
  'CLEANING_DONE',
  'REPORTED_UNCLEANED',
  'UNCONFIRMED',
] as const;

/**
 * How many requests hold this slot: as their main slot, or as their backup slot for the
 * next day. A backup is cleared as soon as it is no longer needed, so a set one always counts.
 */
export async function countSlotUse(
  tx: Prisma.TransactionClient | PrismaClient,
  floorGroupId: string,
  slotDate: Date,
  slotStart: string,
): Promise<number> {
  const [main, backup] = await Promise.all([
    tx.request.count({ where: { floorGroupId, slotDate, slotStart, status: { in: [...SLOT_HOLDING_STATUSES] } } }),
    tx.request.count({
      where: { floorGroupId, backupSlotDate: slotDate, backupSlotStart: slotStart, status: { in: [...SLOT_HOLDING_STATUSES] } },
    }),
  ]);
  return main + backup;
}

export async function getSlotAvailability(
  prisma: PrismaClient,
  params: { blockId: string; floor: number; dateStr: string },
) {
  const slotDate = normalizeSlotDate(params.dateStr);
  const range = getFloorGroupRange(params.floor);

  const group = await prisma.floorGroup.findFirst({
    where: {
      blockId: params.blockId,
      isActive: true,
      minFloor: { lte: params.floor },
      maxFloor: { gte: params.floor },
    },
  });

  const configuredSlots = await prisma.timeSlotConfig.findMany({
    where: { isActive: true },
    orderBy: { sortOrder: 'asc' },
  });

  const slots =
    configuredSlots.length > 0
      ? configuredSlots
      : DEFAULT_TIME_SLOTS.map((s, idx) => ({ id: `default-${idx}`, ...s, isActive: true }));

  const maxCapacity = group?.maxCapacity ?? DEFAULT_MAX_CAPACITY;

  const [counts, backupCounts] = group
    ? await Promise.all([
        prisma.request.groupBy({
          by: ['slotStart'],
          where: { floorGroupId: group.id, slotDate, slotStart: { not: null }, status: { in: [...SLOT_HOLDING_STATUSES] } },
          _count: { _all: true },
        }),
        prisma.request.groupBy({
          by: ['backupSlotStart'],
          where: { floorGroupId: group.id, backupSlotDate: slotDate, backupSlotStart: { not: null }, status: { in: [...SLOT_HOLDING_STATUSES] } },
          _count: { _all: true },
        }),
      ])
    : [[], []];

  const countMap = new Map<string, number>();
  for (const c of counts) countMap.set(c.slotStart ?? '', (countMap.get(c.slotStart ?? '') ?? 0) + c._count._all);
  for (const c of backupCounts) countMap.set(c.backupSlotStart ?? '', (countMap.get(c.backupSlotStart ?? '') ?? 0) + c._count._all);

  return {
    floor: params.floor,
    floorGroupName: group?.name ?? range.name,
    maxCapacity,
    slots: slots.map((s) => {
      const occupied = countMap.get(s.startTime) ?? 0;
      const available = Math.max(0, maxCapacity - occupied);
      return {
        id: s.id,
        label: s.label,
        startTime: s.startTime,
        endTime: s.endTime,
        occupied,
        maxCapacity,
        available,
        isFull: available === 0,
      };
    }),
  };
}
