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
