import { asSystemIn } from '../../lib/rls.js';
import { requireOpenBlock } from '../blocks/campus.js';
import {
  Prisma,
  type PrismaClient,
  type Request,
  type RequestStatus,
  type Role,
  type ServiceType,
} from '@prisma/client';
import { getEnv } from '../../config/env.js';
import { roomCleaningsThisYear } from './roomQuota.js';
import { roomTimetableSummary, slotUnavailable } from '../timetable/roomBusy.js';
import { Errors } from '../../lib/errors.js';
import {
  DEFAULT_TIME_SLOTS,
  extractFloorFromRoom,
  normalizeSlotDate,
  reserveFloorGroupSlot,
  resolveOrCreateFloorGroup,
} from './allocation.js';

export type TransitionAction =
  | 'assign'
  | 'reassign'
  | 'start-cleaning'
  | 'cleaner-complete'
  | 'supervisor-complete'
  | 'cancel'
  | 'confirm'
  | 'report-uncleaned'
  | 'could-not-complete'
  | 'auto-close'
  | 'expire'
  | 'slot-missed'
  | 'reopen';

export type TransitionActor =
  | { type: 'STUDENT'; userId: string; roomId: string }
  | { type: 'CLEANER'; userId: string }
  | { type: 'SUPERVISOR'; userId: string; blockId: string }
  | { type: 'SYSTEM' };

/**
 * Requests a student may see: their room's, whoever in it asked, and corridor ones they made.
 * One with no student left is from before the last year-end, and none of the new student's business.
 */
export const ofStudent = (roomId: string, userId: string) => ({
  OR: [{ roomId, createdById: { not: null } }, { roomId: null, createdById: userId }],
});
/** The same rule, for a request that is already loaded. */
const isOf = (r: { roomId: string | null; createdById: string | null }, student: { roomId: string; userId: string }) =>
  r.createdById !== null && (r.roomId === null ? r.createdById === student.userId : r.roomId === student.roomId);

const SLOT_DAYS_AHEAD = 7;
const IST_OFFSET_MS = 5.5 * 60 * 60 * 1000;
const MIN_LEAD_MS = 2 * 60 * 60 * 1000;

/**
 * A booked slot must be a real configured slot (start and end together), dated from today
 * (India time) up to a week ahead. Anything else would dodge the per-slot capacity count.
 */
async function validateSlot(
  tx: Prisma.TransactionClient,
  payload: { slotDate?: string; slotStart?: string; slotEnd?: string; backupSlotDate?: string; backupSlotStart?: string; backupSlotEnd?: string },
  actor?: { userId: string; roomId: string | null },
): Promise<void> {
  const given = [payload.slotDate, payload.slotStart, payload.slotEnd].filter(Boolean).length;
  if (given === 0) return;
  if (given !== 3) throw Errors.badRequest('INVALID_SLOT', 'Send the slot date, start and end together');

  const configured = await tx.timeSlotConfig.findMany({ where: { isActive: true }, select: { startTime: true, endTime: true } });
  const slots = configured.length > 0 ? configured : DEFAULT_TIME_SLOTS;
  if (!slots.some((s) => s.startTime === payload.slotStart && s.endTime === payload.slotEnd)) {
    throw Errors.badRequest('INVALID_SLOT', 'That time slot does not exist');
  }

  const today = new Date(Date.now() + IST_OFFSET_MS).toISOString().slice(0, 10);
  const last = new Date(Date.now() + IST_OFFSET_MS + SLOT_DAYS_AHEAD * 86_400_000).toISOString().slice(0, 10);
  if (payload.slotDate! < today || payload.slotDate! > last) {
    throw Errors.badRequest('INVALID_SLOT', `Pick a slot from today up to ${SLOT_DAYS_AHEAD} days ahead`);
  }

  // Both slots need notice; compared as instants, so it also holds across midnight.
  const tooSoon = (date?: string, start?: string) =>
    !!date && !!start && new Date(`${date}T${start}:00+05:30`).getTime() - Date.now() < MIN_LEAD_MS;
  if (tooSoon(payload.slotDate, payload.slotStart) || tooSoon(payload.backupSlotDate, payload.backupSlotStart)) {
    throw Errors.badRequest('SLOT_TOO_SOON', 'Slots must be booked at least 2 hours ahead');
  }

  // The slot is refused when everyone in the room who uploaded a timetable has class then.
  if (actor) {
    // Roommates' class times are not the student's to read; only whether someone is free comes out.
    const { schedules } = await asSystemIn(tx, () => roomTimetableSummary(tx, actor.userId, actor.roomId));
    const clash = (date?: string, start?: string, end?: string) => !!date && !!start && !!end && slotUnavailable(schedules, date, start, end);
    if (
      clash(payload.slotDate, payload.slotStart, payload.slotEnd) ||
      clash(payload.backupSlotDate, payload.backupSlotStart, payload.backupSlotEnd)
    ) {
      throw Errors.conflict('ROOM_CLASS_CLASH', 'None available in the room at that time. Pick another slot.');
    }
  }
}

export interface TransitionPayload {
  note?: string;
  reason?: string;
  cleanerId?: string;
  workerName?: string;
  workerEmpId?: string;
}

const TRANSITION_SPEC: Record<
  TransitionAction,
  {
    from: RequestStatus[];
    to: RequestStatus;
    allowedActor: TransitionActor['type'] | TransitionActor['type'][];
  }
> = {
  assign: { from: ['PENDING'], to: 'ASSIGNED', allowedActor: 'SUPERVISOR' },
  reassign: { from: ['ASSIGNED', 'CLEANING_PENDING'], to: 'ASSIGNED', allowedActor: 'SUPERVISOR' },
  'start-cleaning': { from: ['ASSIGNED'], to: 'CLEANING_PENDING', allowedActor: 'CLEANER' },
  'cleaner-complete': {
    from: ['ASSIGNED', 'CLEANING_PENDING'],
    to: 'CLEANING_DONE',
    allowedActor: 'CLEANER',
  },
  'supervisor-complete': {
    from: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'],
    to: 'CLEANING_DONE',
    allowedActor: 'SUPERVISOR',
  },
  // Staff can cancel until it is done; the student only while it is Pending (checked below).
  cancel: { from: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'], to: 'CANCELLED', allowedActor: ['STUDENT', 'SUPERVISOR'] },
  confirm: { from: ['ASSIGNED', 'CLEANING_PENDING'], to: 'CLEANING_DONE', allowedActor: 'STUDENT' },
  'report-uncleaned': {
    from: ['ASSIGNED', 'CLEANING_PENDING', 'CLEANING_DONE'],
    to: 'REPORTED_UNCLEANED',
    allowedActor: 'STUDENT',
  },
  'could-not-complete': {
    from: ['ASSIGNED', 'CLEANING_PENDING'],
    to: 'COULD_NOT_COMPLETE',
    allowedActor: 'SUPERVISOR',
  },
  'auto-close': { from: ['ASSIGNED', 'CLEANING_PENDING'], to: 'UNCONFIRMED', allowedActor: 'SYSTEM' },
  expire: { from: ['PENDING'], to: 'COULD_NOT_COMPLETE', allowedActor: 'SYSTEM' },
  // A booked slot was missed: cancel, so the student can request again at once.
  'slot-missed': { from: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'], to: 'CANCELLED', allowedActor: 'SYSTEM' },
  reopen: { from: ['CLEANING_DONE', 'REPORTED_UNCLEANED'], to: 'PENDING', allowedActor: 'STUDENT' },
};

/** Nobody can say a cleaning happened, or didn't, before its slot starts. */
const AFTER_SLOT_STARTS: TransitionAction[] = ['confirm', 'report-uncleaned', 'supervisor-complete', 'cleaner-complete'];

const NO_BACKUP = { backupSlotDate: null, backupSlotStart: null, backupSlotEnd: null, doneCheckAt: null } as const;

/** Shown to the student and supervisor on a Pending request the system closed. */
export const EXPIRED_REASON = 'No housekeeper was assigned in time. Please request again.';

/** Why the timers moved or cancelled a request. The app shows these, and translates them by text. */
export const MOVED_REASON = 'No housekeeper was assigned before the slot started, so it moved to the backup slot.';
export const UNASSIGNED_REASON = 'No housekeeper was assigned before the slot started. Please request again.';
export const NOT_DONE_REASON = 'The backup slot ended without the cleaning being done. Please request again.';

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export interface CreateRequestInput {
  serviceType?: ServiceType;
  floor?: number;
  slotDate?: string;
  slotStart?: string;
  slotEnd?: string;
  preferredTime?: Date;
  note?: string;
  parentRequestId?: string;
  /** Second choice on a later day, held until the first one is confirmed done. */
  backupSlotDate?: string;
  backupSlotStart?: string;
  backupSlotEnd?: string;
}

export async function createRequest(
  prisma: PrismaClient,
  actor: { userId: string; roomId: string | null; blockId?: string; roomNumber?: string },
  payload: CreateRequestInput,
): Promise<Request> {
  const serviceType: ServiceType = payload.serviceType ?? 'ROOM_CLEANING';

  if (!actor.roomId) {
    throw Errors.badRequest('ROOM_REQUIRED', 'Set your room before requesting cleaning');
  }

  try {
    return await prisma.$transaction(async (tx) => {
      await validateSlot(tx, payload, { userId: actor.userId, roomId: actor.roomId });
      let blockId = actor.blockId;
      // Every service is on the student's own floor: never trust a floor the app sends
      // (it would let a student use up another floor group's slots).
      let floor: number | undefined;

      if (actor.roomId) {
        const room = await tx.room.findUnique({
          where: { id: actor.roomId },
          select: { blockId: true, floor: true, number: true },
        });
        if (!room) throw Errors.notFound('Room not found');
        blockId = blockId ?? room.blockId;
        floor = room.floor ?? extractFloorFromRoom(room.number);
      }

      if (!blockId) {
        throw Errors.badRequest('BLOCK_REQUIRED', 'Block is required');
      }
      await requireOpenBlock(tx, blockId);

      const resolvedFloor = floor ?? 1;
      const effectiveRoomId = serviceType === 'CORRIDOR_CLEANING' ? null : actor.roomId;

      // One open request per student, whatever the service (room, dustbin or corridor).
      // The room index can't see corridor requests (they have no room), so check here,
      // holding a per-student lock so two taps at once can't both get through.
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${actor.userId}))`;
      const openOfMine = await tx.request.findFirst({
        where: {
          OR: [{ createdById: actor.userId }, ...(actor.roomId ? [{ roomId: actor.roomId }] : [])],
          status: { in: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'] },
        },
        select: { id: true },
      });
      if (openOfMine) {
        throw Errors.conflict('OPEN_REQUEST_EXISTS', 'You already have an open cleaning request. Finish or cancel it first.', {
          existingRequestId: openOfMine.id,
        });
      }

      // About 3 room cleanings a week: 156 a year per room.
      if (serviceType === 'ROOM_CLEANING' && effectiveRoomId) {
        const usage = await roomCleaningsThisYear(tx, effectiveRoomId);
        if (usage.used >= usage.limit) {
          throw Errors.conflict(
            'YEARLY_LIMIT_REACHED',
            `This room has used all ${usage.limit} room cleanings for ${usage.year}.`,
            { used: usage.used, limit: usage.limit, year: usage.year },
          );
        }
      }

      let floorGroupId: string | null = null;
      let slotDate: Date | null = null;

      if (payload.slotDate && payload.slotStart) {
        slotDate = normalizeSlotDate(payload.slotDate);
        const reservation = await reserveFloorGroupSlot(tx, {
          blockId,
          floor: resolvedFloor,
          slotDate,
          slotStart: payload.slotStart,
        });
        floorGroupId = reservation.floorGroupId;
        if (payload.backupSlotDate && payload.backupSlotStart) {
          if (payload.backupSlotDate <= payload.slotDate) {
            throw Errors.badRequest('BACKUP_SLOT_DAY', 'The backup slot must be on a later day than the first slot');
          }
          await reserveFloorGroupSlot(tx, {
            blockId,
            floor: resolvedFloor,
            slotDate: normalizeSlotDate(payload.backupSlotDate),
            slotStart: payload.backupSlotStart,
          });
        }
      } else {
        const group = await resolveOrCreateFloorGroup(tx, blockId, resolvedFloor);
        floorGroupId = group.id;
      }

      const created = await tx.request.create({
        data: {
          blockId,
          roomId: effectiveRoomId,
          createdById: actor.userId,
          serviceType,
          floor: resolvedFloor,
          floorGroupId,
          slotDate,
          slotStart: payload.slotStart ?? null,
          slotEnd: payload.slotEnd ?? null,
          ...(slotDate && payload.backupSlotDate && payload.backupSlotStart
            ? {
                backupSlotDate: normalizeSlotDate(payload.backupSlotDate),
                backupSlotStart: payload.backupSlotStart,
                backupSlotEnd: payload.backupSlotEnd ?? null,
              }
            : {}),
          status: 'PENDING',
          preferredTime: payload.preferredTime ?? null,
          note: payload.note ?? null,
          parentRequestId: payload.parentRequestId ?? null,
        },
      });

      await tx.requestEvent.create({
        data: {
          requestId: created.id,
          actorId: actor.userId,
          fromStatus: null,
          toStatus: 'PENDING',
          meta: {
            serviceType,
            floor: resolvedFloor,
            ...(payload.slotStart ? { slot: `${payload.slotStart}-${payload.slotEnd ?? ''}` } : {}),
            ...(payload.backupSlotDate && payload.backupSlotStart
              ? { backupSlot: `${payload.backupSlotDate} ${payload.backupSlotStart}-${payload.backupSlotEnd ?? ''}` }
              : {}),
            ...(payload.parentRequestId ? { parentRequestId: payload.parentRequestId } : {}),
          },
        },
      });

      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const existing = actor.roomId
        ? await prisma.request.findFirst({
            where: {
              roomId: actor.roomId,
              status: { in: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'] },
            },
            select: { id: true },
          })
        : null;
      throw Errors.conflict(
        'OPEN_REQUEST_EXISTS',
        'An open cleaning request already exists for this room',
        existing ? { existingRequestId: existing.id } : undefined,
      );
    }
    throw err;
  }
}

export async function transition(
  prisma: PrismaClient,
  requestId: string,
  action: TransitionAction,
  actor: TransitionActor,
  payload: TransitionPayload = {},
): Promise<Request> {
  const spec = TRANSITION_SPEC[action];
  const allowed = Array.isArray(spec.allowedActor) ? spec.allowedActor : [spec.allowedActor];
  if (!allowed.includes(actor.type)) {
    throw Errors.notFound();
  }

  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.request.findUnique({
        where: { id: requestId },
        include: { room: { select: { blockId: true } } },
      });

      if (!existing) {
        throw Errors.notFound('Request not found');
      }

      const requestBlockId = existing.blockId ?? existing.room?.blockId;

      if (actor.type === 'STUDENT') {
        if (!isOf(existing, actor)) {
          throw Errors.notFound('Request not found');
        }
      }
      if (actor.type === 'SUPERVISOR' && requestBlockId !== actor.blockId) {
        throw Errors.notFound('Request not found');
      }
      if (actor.type === 'CLEANER' && existing.assignedCleanerId !== actor.userId) {
        throw Errors.notFound('Request not found');
      }

      if (!spec.from.includes(existing.status)) {
        throw Errors.conflict(
          'INVALID_TRANSITION',
          `Cannot ${action} request in status ${existing.status}`,
        );
      }

      const now = new Date();

      // Once a housekeeper is assigned, only staff can cancel.
      if (action === 'cancel' && actor.type === 'STUDENT' && existing.status !== 'PENDING') {
        throw Errors.conflict('CANCEL_AFTER_ASSIGN', 'You can cancel only before a housekeeper is assigned');
      }

      if (action === 'reopen') {
        const env = getEnv();
        if (!existing.closedAt) {
          throw Errors.conflict('INVALID_TRANSITION', 'Request has no closedAt timestamp');
        }
        const windowMs = env.REOPEN_WINDOW_HOURS * 60 * 60 * 1000;
        if (now.getTime() - existing.closedAt.getTime() > windowMs) {
          throw Errors.conflict(
            'REOPEN_WINDOW_EXPIRED',
            'Reopen window has expired for this request',
          );
        }
      }

      if (action === 'could-not-complete' || action === 'report-uncleaned' || (action === 'cancel' && actor.type === 'SUPERVISOR')) {
        if (!payload.reason || payload.reason.trim().length === 0) {
          throw Errors.badRequest('REASON_REQUIRED', 'Reason is required');
        }
      }

      let picked: { name: string; username: string | null } | null = null;
      if ((action === 'assign' || action === 'reassign') && payload.cleanerId) {
        const cleaner = await tx.user.findUnique({
          where: { id: payload.cleanerId },
          select: { id: true, name: true, username: true, blockId: true, role: true, isActive: true },
        });
        if (!cleaner || cleaner.role !== 'CLEANER' || !cleaner.isActive) {
          throw Errors.badRequest('INVALID_CLEANER', 'Selected cleaner is not active');
        }
        if (cleaner.blockId && existing.blockId && cleaner.blockId !== existing.blockId) {
          throw Errors.badRequest('INVALID_CLEANER', 'This housekeeper works in another block');
        }
        picked = cleaner;
      }

      if (existing.slotDate && existing.slotStart) {
        const start = new Date(`${existing.slotDate.toISOString().slice(0, 10)}T${existing.slotStart}:00+05:30`);
        // A housekeeper has to be assigned before the slot starts.
        if (action === 'assign' && start <= now) {
          throw Errors.conflict('SLOT_PASSED', 'This slot has already started. A housekeeper has to be assigned before it starts');
        }
        // One already marked done can still be reported.
        if (AFTER_SLOT_STARTS.includes(action) && existing.status !== 'CLEANING_DONE' && start > now) {
          throw Errors.conflict('SLOT_NOT_STARTED', 'The cleaning slot has not started yet. Try again once it starts.');
        }
      }

      const updateData: Prisma.RequestUncheckedUpdateManyInput = {
        status: spec.to,
      };

      // The "moved to backup" note has been acted on once anything else happens.
      if (existing.closeReason === MOVED_REASON) updateData.closeReason = null;

      if (action === 'assign' || action === 'reassign') {
        updateData.assignedAt = now;
        updateData.assignedNote = payload.note ?? existing.assignedNote ?? null;
        // Someone picked from the staff list brings their own name and employee ID (kept as the
        // username). A typed name replaces whoever was picked before.
        const workerName = picked?.name ?? payload.workerName;
        if (workerName) {
          updateData.workerName = workerName;
          updateData.workerEmpId = picked ? picked.username : (payload.workerEmpId ?? null);
          updateData.assignedCleanerId = payload.cleanerId ?? null;
        }
        if (actor.type === 'SUPERVISOR') {
          updateData.assignedById = actor.userId;
        }
      } else if (action === 'slot-missed') {
        updateData.closedAt = now;
        updateData.closeReason = existing.status === 'PENDING' ? UNASSIGNED_REASON : NOT_DONE_REASON;
      } else if (action === 'cancel' || action === 'auto-close') {
        updateData.closedAt = now;
        if (action === 'cancel' && payload.reason?.trim()) updateData.closeReason = payload.reason.trim();
        // Who cancelled it, so the student's app can say "your supervisor cancelled this".
        if (action === 'cancel' && actor.type !== 'SYSTEM') updateData.completedByRole = actor.type as Role;
      } else if (
        action === 'confirm' ||
        action === 'cleaner-complete' ||
        action === 'supervisor-complete'
      ) {
        updateData.closedAt = now;
        updateData.completedAt = now;
        updateData.completedById = actor.type === 'SYSTEM' ? null : actor.userId;
        updateData.completedByRole = actor.type === 'SYSTEM' ? null : (actor.type as Role);
      } else if (action === 'could-not-complete' || action === 'report-uncleaned') {
        updateData.closedAt = now;
        updateData.closeReason = payload.reason!.trim();
      } else if (action === 'expire') {
        updateData.closedAt = now;
        updateData.closeReason = EXPIRED_REASON;
      } else if (action === 'reopen') {
        updateData.closedAt = null;
        updateData.assignedAt = null;
        updateData.assignedNote = null;
        updateData.workerName = null;
        updateData.workerEmpId = null;
        updateData.completedAt = null;
        updateData.completedById = null;
        updateData.completedByRole = null;
      }

      // The backup slot is only needed while today's cleaning might still fail. Once the
      // request is settled it is let go, so another room can book it.
      if (action === 'supervisor-complete' && existing.backupSlotDate) {
        // Keep it until the student says it really is clean (or the next day starts).
        updateData.doneCheckAt = now;
      } else if (action !== 'assign' && action !== 'reassign' && action !== 'start-cleaning') {
        Object.assign(updateData, NO_BACKUP);
      }

      const updated = await tx.request.updateMany({
        where: {
          id: requestId,
          status: existing.status,
        },
        data: updateData,
      });

      if (updated.count === 0) {
        throw Errors.conflict('INVALID_TRANSITION', 'Request status changed concurrently');
      }

      const meta: Record<string, string> = {};
      if ((action === 'assign' || action === 'reassign') && payload.note) meta.note = payload.note;
      if ((action === 'assign' || action === 'reassign') && payload.cleanerId) {
        meta.cleanerId = payload.cleanerId;
      }
      if ((action === 'could-not-complete' || action === 'report-uncleaned' || action === 'cancel') && payload.reason?.trim()) {
        meta.reason = payload.reason.trim();
      }
      if (action === 'cancel') meta.cancelledBy = actor.type;
      if (
        action === 'confirm' ||
        action === 'cleaner-complete' ||
        action === 'supervisor-complete'
      ) {
        meta.completedByRole = actor.type;
      }

      await tx.requestEvent.create({
        data: {
          requestId,
          actorId: actor.type === 'SYSTEM' ? null : actor.userId,
          fromStatus: existing.status,
          toStatus: spec.to,
          meta: Object.keys(meta).length > 0 ? meta : undefined,
        },
      });

      if (action === 'assign' || action === 'reassign') {
        // Only one assignment is ever active. Reassigning ends the old one; a fresh assign
        // ends any left over (the database refuses two active ones anyway).
        await tx.assignmentHistory.updateMany({
          where: { requestId, status: 'ACTIVE' },
          data: { status: action === 'reassign' ? 'REASSIGNED' : 'CANCELLED', endedAt: now },
        });
        const named = picked?.name ?? payload.workerName?.trim();
        const resolvedName = named || existing.workerName || 'Assigned Housekeeper';
        const resolvedEmpId = (picked ? picked.username : named ? payload.workerEmpId?.trim() : existing.workerEmpId) || null;
        const resolvedCleanerId = named ? (payload.cleanerId ?? null) : (existing.assignedCleanerId ?? null);
        const workerKey = resolvedEmpId || resolvedName || resolvedCleanerId || 'unknown';

        await tx.assignmentHistory.create({
          data: {
            requestId,
            workerKey,
            workerName: resolvedName,
            workerEmpId: resolvedEmpId,
            cleanerId: resolvedCleanerId,
            assignedById: actor.type === 'SYSTEM' ? null : actor.userId,
            assignedAt: now,
            status: 'ACTIVE',
          },
        });
      } else if (
        action === 'confirm' ||
        action === 'cleaner-complete' ||
        action === 'supervisor-complete' ||
        action === 'auto-close'
      ) {
        await tx.assignmentHistory.updateMany({
          where: { requestId, status: 'ACTIVE' },
          data: { status: 'COMPLETED', endedAt: now },
        });
      } else if (action === 'could-not-complete' || action === 'report-uncleaned' || action === 'slot-missed') {
        await tx.assignmentHistory.updateMany({
          where: { requestId, status: 'ACTIVE' },
          data: { status: 'FAILED', endedAt: now },
        });
      } else if (action === 'cancel' || action === 'reopen') {
        await tx.assignmentHistory.updateMany({
          where: { requestId, status: 'ACTIVE' },
          data: { status: 'CANCELLED', endedAt: now },
        });
      }

      return tx.request.findUniqueOrThrow({ where: { id: requestId } });
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const open =
        actor.type === 'STUDENT'
          ? await prisma.request.findFirst({
              where: {
                roomId: actor.roomId,
                status: { in: ['PENDING', 'ASSIGNED', 'CLEANING_PENDING'] },
              },
              select: { id: true },
            })
          : null;
      throw Errors.conflict(
        'OPEN_REQUEST_EXISTS',
        'Another open cleaning request already exists for this room',
        open ? { existingRequestId: open.id } : undefined,
      );
    }
    throw err;
  }
}

/** Statuses from which a request can move to its backup slot. */
const MOVABLE: RequestStatus[] = ['PENDING', 'ASSIGNED', 'CLEANING_PENDING', 'CLEANING_DONE'];

/**
 * Today's slot didn't work out (not cleaned, the student can't make it, or nobody answered):
 * the request moves to the student's backup slot and goes back to the supervisor as Pending.
 * A Done request moves only while it is still waiting for the student's "was it cleaned?".
 */
export async function moveToBackup(
  prisma: PrismaClient,
  requestId: string,
  actor: { type: 'STUDENT'; userId: string; roomId: string } | { type: 'SYSTEM' },
  reason?: string,
): Promise<{ request: Request; fromStatus: RequestStatus }> {
  try {
    return await prisma.$transaction(async (tx) => {
      const existing = await tx.request.findUnique({ where: { id: requestId } });
      if (!existing) throw Errors.notFound('Request not found');
      if (actor.type === 'STUDENT') {
        if (!isOf(existing, actor)) throw Errors.notFound('Request not found');
      }
      if (!existing.backupSlotDate || !existing.backupSlotStart) {
        throw Errors.conflict('NO_BACKUP_SLOT', 'This request has no backup slot left');
      }
      if (!MOVABLE.includes(existing.status) || (existing.status === 'CLEANING_DONE' && !existing.doneCheckAt)) {
        throw Errors.conflict('INVALID_TRANSITION', `Cannot move a ${existing.status} request to its backup slot`);
      }
      const updated = await tx.request.updateMany({
        where: { id: requestId, status: existing.status },
        data: {
          status: 'PENDING',
          slotDate: existing.backupSlotDate,
          slotStart: existing.backupSlotStart,
          slotEnd: existing.backupSlotEnd,
          ...NO_BACKUP,
          assignedAt: null,
          assignedNote: null,
          assignedById: null,
          assignedCleanerId: null,
          workerName: null,
          workerEmpId: null,
          closedAt: null,
          completedAt: null,
          completedById: null,
          completedByRole: null,
          // Still PENDING when the timer moves it: nobody was sent in time.
          closeReason: actor.type === 'SYSTEM' && existing.status === 'PENDING' ? MOVED_REASON : null,
          remindedAt: null,
        },
      });
      if (updated.count === 0) throw Errors.conflict('INVALID_TRANSITION', 'Request status changed concurrently');

      // The housekeeper sent for today is no longer on it. If the student said it was not
      // cleaned (after being asked), that assignment failed, even if it was marked done;
      // if they just can't make today, it was called off.
      const notCleaned = !!existing.doneCheckAt;
      if (notCleaned) {
        const last = await tx.assignmentHistory.findFirst({
          where: { requestId, status: { in: ['ACTIVE', 'COMPLETED'] } },
          orderBy: { assignedAt: 'desc' },
          select: { id: true, endedAt: true },
        });
        if (last) {
          await tx.assignmentHistory.update({ where: { id: last.id }, data: { status: 'FAILED', endedAt: last.endedAt ?? new Date() } });
        }
      }
      await tx.assignmentHistory.updateMany({
        where: { requestId, status: 'ACTIVE' },
        data: { status: notCleaned ? 'FAILED' : 'CANCELLED', endedAt: new Date() },
      });

      const meta: Record<string, string> = {
        movedToBackup: `${existing.backupSlotDate.toISOString().slice(0, 10)} ${existing.backupSlotStart}`,
        by: actor.type,
      };
      if (reason?.trim()) meta.reason = reason.trim();
      await tx.requestEvent.create({
        data: {
          requestId,
          actorId: actor.type === 'SYSTEM' ? null : actor.userId,
          fromStatus: existing.status,
          toStatus: 'PENDING',
          meta,
        },
      });
      return { request: await tx.request.findUniqueOrThrow({ where: { id: requestId } }), fromStatus: existing.status };
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw Errors.conflict('OPEN_REQUEST_EXISTS', 'Another open cleaning request already exists for this room');
    }
    throw err;
  }
}

/** The student says a Done request really is clean: let the backup slot go. */
export async function releaseBackup(
  prisma: PrismaClient,
  requestId: string,
  actor: { type: 'STUDENT'; userId: string; roomId: string } | { type: 'SYSTEM' },
): Promise<Request> {
  return prisma.$transaction(async (tx) => {
    const existing = await tx.request.findUnique({ where: { id: requestId } });
    if (!existing) throw Errors.notFound('Request not found');
    if (actor.type === 'STUDENT') {
      if (!isOf(existing, actor)) throw Errors.notFound('Request not found');
    }
    if (existing.status !== 'CLEANING_DONE') {
      throw Errors.conflict('INVALID_TRANSITION', `Cannot release the backup of a ${existing.status} request`);
    }
    if (!existing.backupSlotDate) return existing;
    await tx.request.update({ where: { id: requestId }, data: NO_BACKUP });
    await tx.requestEvent.create({
      data: {
        requestId,
        actorId: actor.type === 'SYSTEM' ? null : actor.userId,
        fromStatus: 'CLEANING_DONE',
        toStatus: 'CLEANING_DONE',
        meta: { backupReleased: 'true', by: actor.type },
      },
    });
    return tx.request.findUniqueOrThrow({ where: { id: requestId } });
  });
}


