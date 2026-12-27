import { z } from 'zod';
import { MAX_FLOOR } from '../blocks/campus.js';

export const serviceTypeEnum = z.enum([
  'ROOM_CLEANING',
  'DUSTBIN_CLEANING',
  'CORRIDOR_CLEANING',
]);

export const requestStatusEnum = z.enum([
  'PENDING',
  'ASSIGNED',
  'CLEANING_PENDING',
  'CLEANING_DONE',
  'REPORTED_UNCLEANED',
  'CANCELLED',
  'COULD_NOT_COMPLETE',
  'UNCONFIRMED',
]);

export const roleEnum = z.enum(['STUDENT', 'CLEANER', 'SUPERVISOR', 'ADMIN', 'SUPERADMIN']);

export const createRequestBodySchema = z.object({
  serviceType: serviceTypeEnum.default('ROOM_CLEANING'),
  floor: z.number().int().min(0).max(MAX_FLOOR).optional(),
  slotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  slotStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  slotEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  preferredTime: z.coerce.date().optional(),
  note: z.string().trim().max(300).optional(),
  parentRequestId: z.string().uuid().optional(),
  /** The student's second choice, on a later day. Held until the first slot is confirmed done. */
  backupSlotDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
  backupSlotStart: z.string().regex(/^\d{2}:\d{2}$/).optional(),
  backupSlotEnd: z.string().regex(/^\d{2}:\d{2}$/).optional(),
});

/** Why a request is cancelled or today's slot skipped. */
export const reasonBodySchema = z.object({ reason: z.string().trim().min(1).max(300) });

/** The student cancelling: the app always sends a reason; an older app may send none. */
export const cancelBodySchema = z.preprocess(
  (v) => v ?? {},
  z.object({ reason: z.string().trim().max(300).optional() }),
);

/** The student's answer to "was your room cleaned today?". */
export const dayCheckBodySchema = z.object({
  done: z.boolean(),
  reason: z.string().trim().max(300).optional(),
});

/** What a student can say went wrong when rating a cleaning. Stored as these codes. */
export const RATING_ISSUES = ['LATE', 'MISSED_AREAS', 'WASHROOM', 'STILL_DIRTY', 'BEHAVIOUR', 'OTHER'] as const;

export const ratingBodySchema = z.object({
  rating: z.number().int().min(1).max(5),
  issues: z.array(z.enum(RATING_ISSUES)).max(RATING_ISSUES.length).default([]),
});

/** Confirming may include the rating in the same tap; both fields are optional, and so is the body. */
export const confirmBodySchema = z.preprocess(
  (body) => body ?? {},
  z.object({
    rating: z.number().int().min(1).max(5).optional(),
    issues: z.array(z.enum(RATING_ISSUES)).max(RATING_ISSUES.length).optional(),
  }),
);

/** A rating can be given or changed for this long after the student confirmed. */
export const RATING_WINDOW_DAYS = 7;

export const requestIdParamSchema = z.object({
  id: z.string().uuid(),
});

export const requestDtoSchema = z.object({
  id: z.string().uuid(),
  blockId: z.string().uuid().nullable().optional(),
  roomId: z.string().uuid().nullable(),
  /** Empty for requests from before the last year-end. */
  createdById: z.string().uuid().nullable(),
  serviceType: serviceTypeEnum.default('ROOM_CLEANING'),
  floor: z.number().int().default(1),
  floorGroupId: z.string().uuid().nullable().optional(),
  slotDate: z.date().nullable().optional(),
  slotStart: z.string().nullable().optional(),
  slotEnd: z.string().nullable().optional(),
  backupSlotDate: z.date().nullable().optional(),
  backupSlotStart: z.string().nullable().optional(),
  backupSlotEnd: z.string().nullable().optional(),
  doneCheckAt: z.date().nullable().optional(),
  status: requestStatusEnum,
  preferredTime: z.date().nullable(),
  note: z.string().nullable(),
  assignedNote: z.string().nullable(),
  workerName: z.string().nullable().optional(),
  workerEmpId: z.string().nullable().optional(),
  assignedCleanerId: z.string().uuid().nullable().optional(),
  assignedCleanerName: z.string().nullable().optional(),
  closeReason: z.string().nullable(),
  completedByRole: roleEnum.nullable().optional(),
  completedAt: z.date().nullable().optional(),
  parentRequestId: z.string().uuid().nullable().optional(),
  createdAt: z.date(),
  assignedAt: z.date().nullable(),
  closedAt: z.date().nullable(),
  rating: z.number().int().nullable(),
  ratingIssues: z.array(z.string()),
});

export const requestEventDtoSchema = z.object({
  id: z.string().uuid(),
  actorId: z.string().uuid().nullable(),
  fromStatus: requestStatusEnum.nullable(),
  toStatus: requestStatusEnum,
  at: z.date(),
  meta: z.unknown().nullable(),
});

export const requestDetailDtoSchema = requestDtoSchema.extend({
  events: z.array(requestEventDtoSchema),
});

export const listRequestsQuerySchema = z.object({
  status: requestStatusEnum.optional(),
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
});
