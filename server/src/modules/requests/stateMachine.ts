import { Prisma, type PrismaClient, type Request, type RequestStatus } from '@prisma/client';
import { getEnv } from '../../config/env.js';
import { Errors } from '../../lib/errors.js';

export type TransitionAction =
  | 'assign'
  | 'cancel'
  | 'confirm'
  | 'could-not-complete'
  | 'auto-close'
  | 'expire'
  | 'reopen';

export type TransitionActor =
  | { type: 'STUDENT'; userId: string; roomId: string }
  | { type: 'SUPERVISOR'; userId: string; blockId: string }
  | { type: 'SYSTEM' };

export interface TransitionPayload {
  note?: string;
  reason?: string;
}

const TRANSITION_SPEC: Record<
  TransitionAction,
  {
    from: RequestStatus;
    to: RequestStatus;
    allowedActor: TransitionActor['type'];
  }
> = {
  assign: { from: 'PENDING', to: 'ASSIGNED', allowedActor: 'SUPERVISOR' },
  cancel: { from: 'PENDING', to: 'CANCELLED', allowedActor: 'STUDENT' },
  confirm: { from: 'ASSIGNED', to: 'CLEANING_DONE', allowedActor: 'STUDENT' },
  'could-not-complete': {
    from: 'ASSIGNED',
    to: 'COULD_NOT_COMPLETE',
    allowedActor: 'SUPERVISOR',
  },
  'auto-close': { from: 'ASSIGNED', to: 'UNCONFIRMED', allowedActor: 'SYSTEM' },
  // Nobody assigned a housekeeper in time: close it so the student can request again.
  expire: { from: 'PENDING', to: 'COULD_NOT_COMPLETE', allowedActor: 'SYSTEM' },
  reopen: { from: 'CLEANING_DONE', to: 'PENDING', allowedActor: 'STUDENT' },
};

/** Shown to the student and supervisor on a Pending request the system closed. */
export const EXPIRED_REASON = 'No housekeeper was assigned in time. Please request again.';

function isUniqueViolation(err: unknown): boolean {
  return err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
}

export async function createRequest(
  prisma: PrismaClient,
  actor: { userId: string; roomId: string },
  payload: { preferredTime?: Date; note?: string },
): Promise<Request> {
  try {
    return await prisma.$transaction(async (tx) => {
      const created = await tx.request.create({
        data: {
          roomId: actor.roomId,
          createdById: actor.userId,
          status: 'PENDING',
          preferredTime: payload.preferredTime ?? null,
          note: payload.note ?? null,
        },
      });

      await tx.requestEvent.create({
        data: {
          requestId: created.id,
          actorId: actor.userId,
          fromStatus: null,
          toStatus: 'PENDING',
        },
      });

      return created;
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const existing = await prisma.request.findFirst({
        where: {
          roomId: actor.roomId,
          status: { in: ['PENDING', 'ASSIGNED'] },
        },
        select: { id: true },
      });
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
  if (actor.type !== spec.allowedActor) {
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

      if (actor.type === 'STUDENT' && existing.roomId !== actor.roomId) {
        throw Errors.notFound('Request not found');
      }
      if (actor.type === 'SUPERVISOR' && existing.room.blockId !== actor.blockId) {
        throw Errors.notFound('Request not found');
      }

      if (existing.status !== spec.from) {
        throw Errors.conflict(
          'INVALID_TRANSITION',
          `Cannot ${action} request in status ${existing.status}`,
        );
      }

      const now = new Date();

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

      if (action === 'could-not-complete') {
        if (!payload.reason || payload.reason.trim().length === 0) {
          throw Errors.badRequest('REASON_REQUIRED', 'Reason is required');
        }
      }

      const updateData: Prisma.RequestUpdateManyMutationInput = {
        status: spec.to,
      };

      if (action === 'assign') {
        updateData.assignedAt = now;
        updateData.assignedNote = payload.note ?? null;
      } else if (action === 'cancel' || action === 'confirm' || action === 'auto-close') {
        updateData.closedAt = now;
      } else if (action === 'could-not-complete') {
        updateData.closedAt = now;
        updateData.closeReason = payload.reason!.trim();
      } else if (action === 'expire') {
        updateData.closedAt = now;
        updateData.closeReason = EXPIRED_REASON;
      } else if (action === 'reopen') {
        updateData.closedAt = null;
        updateData.assignedAt = null;
        updateData.assignedNote = null;
      }

      const updated = await tx.request.updateMany({
        where: {
          id: requestId,
          status: spec.from,
        },
        data: updateData,
      });

      if (updated.count === 0) {
        throw Errors.conflict(
          'INVALID_TRANSITION',
          'Request status changed concurrently',
        );
      }

      const meta: Record<string, string> = {};
      if (action === 'assign' && payload.note) meta.note = payload.note;
      if (action === 'could-not-complete' && payload.reason) {
        meta.reason = payload.reason.trim();
      }

      await tx.requestEvent.create({
        data: {
          requestId,
          actorId: actor.type === 'SYSTEM' ? null : actor.userId,
          fromStatus: spec.from,
          toStatus: spec.to,
          meta: Object.keys(meta).length > 0 ? meta : undefined,
        },
      });

      return tx.request.findUniqueOrThrow({ where: { id: requestId } });
    });
  } catch (err) {
    if (isUniqueViolation(err)) {
      const open = await prisma.request.findFirst({
        where: {
          roomId: actor.type === 'STUDENT' ? actor.roomId : undefined,
          status: { in: ['PENDING', 'ASSIGNED'] },
        },
        select: { id: true },
      });
      throw Errors.conflict(
        'OPEN_REQUEST_EXISTS',
        'Another open cleaning request already exists for this room',
        open ? { existingRequestId: open.id } : undefined,
      );
    }
    throw err;
  }
}
