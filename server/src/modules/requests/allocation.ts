import { asSystemIn } from '../../lib/rls.js';
import type { Prisma, PrismaClient } from '@prisma/client';
import { Errors } from '../../lib/errors.js';

export const DEFAULT_MAX_CAPACITY = 5;

/** Booking slots run all day, every 15 minutes (the last one ends at 24:00, midnight). */
const DEFAULT_SLOT_WINDOWS = [['00:00', '24:00']] as const;
export const SLOT_MINUTES = 15;

function formatClockTime(minutes: number): string {
  return `${String(Math.floor(minutes / 60)).padStart(2, '0')}:${String(minutes % 60).padStart(2, '0')}`;
}

export const DEFAULT_TIME_SLOTS = DEFAULT_SLOT_WINDOWS.flatMap(([from, to], windowIndex) => {
  const start = Number(from.slice(0, 2)) * 60 + Number(from.slice(3));
  const end = Number(to.slice(0, 2)) * 60 + Number(to.slice(3));
  return Array.from({ length: (end - start) / SLOT_MINUTES }, (_, index) => {
    const startTime = formatClockTime(start + index * SLOT_MINUTES);
    const endTime = formatClockTime(start + (index + 1) * SLOT_MINUTES);
    const sortOrder = windowIndex * ((end - start) / SLOT_MINUTES) + index + 1;
    return { label: `${startTime} - ${endTime}`, startTime, endTime, durationMinutes: SLOT_MINUTES, sortOrder };
  });
});

/**
 * The floor a room number suggests ("204" -> 2, "1105" -> 11, "G04" -> 0). Only a first guess for
 * a new room: the saved `Room.floor` is the truth, as in some blocks 101 is on the ground floor.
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

/** "Ground floor", "Floor 3". */
export const floorLabel = (floor: number) => (floor === 0 ? 'Ground floor' : `Floor ${floor}`);

export const floorGroupName = (minFloor: number, maxFloor: number) =>
  minFloor === maxFloor ? floorLabel(minFloor) : `Floors ${minFloor}-${maxFloor}`;

interface FloorRange {
  minFloor: number;
  maxFloor: number;
}
export const groupFor = <T extends FloorRange>(groups: T[], floor: number) =>
  groups.find((g) => g.minFloor <= floor && g.maxFloor >= floor);

/** The group a floor gets when the block has none for it: the usual three floors, minus any already in another group. */
export function defaultFloorGroup(groups: FloorRange[], floor: number) {
  const usual = getFloorGroupRange(floor);
  let minFloor = floor;
  let maxFloor = floor;
  while (minFloor > usual.minFloor && !groupFor(groups, minFloor - 1)) minFloor--;
  while (maxFloor < usual.maxFloor && !groupFor(groups, maxFloor + 1)) maxFloor++;
  return { minFloor, maxFloor, name: floorGroupName(minFloor, maxFloor) };
}

export function normalizeSlotDate(dateStr: string): Date {
  return new Date(`${dateStr}T00:00:00.000Z`);
}

/** Runs as the owner: it may have to create the group, and moves rooms' floors into it. */
export function resolveOrCreateFloorGroup(...args: Parameters<typeof findOrCreateFloorGroup>) {
  return asSystemIn(args[0] as Prisma.TransactionClient, () => findOrCreateFloorGroup(...args));
}

async function findOrCreateFloorGroup(
  tx: Prisma.TransactionClient,
  blockId: string,
  floor: number,
) {
  const groups = await tx.floorGroup.findMany({ where: { blockId, isActive: true } });
  const existing = groupFor(groups, floor);
  if (existing) return existing;

  const range = defaultFloorGroup(groups, floor);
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
  // It may exist but be switched off, from before the groups were changed.
  return tx.floorGroup.update({
    where: { blockId_minFloor_maxFloor: { blockId, minFloor: range.minFloor, maxFloor: range.maxFloor } },
    data: { isActive: true },
  });
}

/**
 * After a block's floors or groups change, open requests follow their room to its new floor and
 * group, so their slots keep counting in the right place. Closed requests are left as they were.
 */
export async function regroupOpenRequests(tx: Prisma.TransactionClient, blockId: string): Promise<void> {
  const open = await tx.request.findMany({
    where: { blockId, status: { in: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'] } },
    select: {
      id: true,
      floor: true,
      room: { select: { floor: true } },
      createdBy: { select: { profile: { select: { room: { select: { blockId: true, floor: true } } } } } },
    },
  });
  const byFloor = new Map<number, string[]>();
  for (const r of open) {
    // A corridor request has no room: it is on the floor of the student who asked.
    const home = r.createdBy?.profile?.room;
    const floor = r.room?.floor ?? (home?.blockId === blockId ? home.floor : r.floor);
    byFloor.set(floor, [...(byFloor.get(floor) ?? []), r.id]);
  }
  for (const [floor, ids] of byFloor) {
    const group = await resolveOrCreateFloorGroup(tx, blockId, floor);
    await tx.request.updateMany({ where: { id: { in: ids } }, data: { floor, floorGroupId: group.id } });
  }
}

/**
 * Atomically locks the FloorGroup row and verifies capacity (< maxCapacity) for the given slot.
 * Shared capacity across all 3 cleaning services (Room, Dustbin, Corridor).
 */
export async function reserveFloorGroupSlot(
  tx: Prisma.TransactionClient,
  params: Parameters<typeof reserveSlot>[1],
): Promise<{ floorGroupId: string; occupied: number; maxCapacity: number }> {
  // Capacity counts every room's bookings, not just the ones this person can see.
  return asSystemIn(tx, () => reserveSlot(tx, params));
}

async function reserveSlot(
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
  const groups = await prisma.floorGroup.findMany({ where: { blockId: params.blockId, isActive: true } });
  const group = groupFor(groups, params.floor);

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
    floorGroupName: group?.name ?? defaultFloorGroup(groups, params.floor).name,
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
