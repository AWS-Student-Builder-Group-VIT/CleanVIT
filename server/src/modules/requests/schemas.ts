import { z } from 'zod';

export const requestStatusEnum = z.enum([
  'PENDING',
  'ASSIGNED',
  'CLEANING_DONE',
  'CANCELLED',
  'COULD_NOT_COMPLETE',
  'UNCONFIRMED',
]);

export const createRequestBodySchema = z.object({
  preferredTime: z.coerce.date().optional(),
  note: z.string().trim().max(300).optional(),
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
  roomId: z.string().uuid(),
  createdById: z.string().uuid(),
  status: requestStatusEnum,
  preferredTime: z.date().nullable(),
  note: z.string().nullable(),
  assignedNote: z.string().nullable(),
  closeReason: z.string().nullable(),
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
