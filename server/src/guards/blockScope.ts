import type { Prisma, PrismaClient } from '@prisma/client';
import { Errors } from '../lib/errors.js';
import type { ValidatedSession } from '../lib/session.js';

export function getSupervisorBlockId(session: ValidatedSession): string {
  if (session.user.role !== 'SUPERVISOR' || !session.user.blockId) {
    throw Errors.notFound();
  }
  return session.user.blockId;
}

export function supervisorBlockWhere(session: ValidatedSession): Prisma.RequestWhereInput {
  const blockId = getSupervisorBlockId(session);
  return {
    OR: [{ blockId }, { room: { blockId } }],
  };
}

/** The MH Director signs in with a SUPERADMIN (or older ADMIN) account and oversees every block. */
export const DIRECTOR_ROLES = ['SUPERADMIN', 'ADMIN'] as const;

export function isDirector(session: ValidatedSession): boolean {
  return session.user.role === 'SUPERADMIN' || session.user.role === 'ADMIN';
}

/**
 * Requests a staff member may see. A supervisor: only their own block (any blockId they
 * pass is ignored). The MH Director: every block, or just `blockId` when one is chosen.
 */
export function staffBlockWhere(session: ValidatedSession, blockId?: string): Prisma.RequestWhereInput {
  if (isDirector(session)) return blockId ? { OR: [{ blockId }, { room: { blockId } }] } : {};
  return supervisorBlockWhere(session);
}

/** The block an action on a request happens in: the supervisor's own, or (for the Director) the request's. */
export async function actingBlockId(prisma: PrismaClient, session: ValidatedSession, requestId: string): Promise<string> {
  if (!isDirector(session)) return getSupervisorBlockId(session);
  const found = await prisma.request.findUnique({
    where: { id: requestId },
    select: { blockId: true, room: { select: { blockId: true } } },
  });
  const blockId = found?.blockId ?? found?.room?.blockId;
  if (!blockId) throw Errors.notFound('Request not found');
  return blockId;
}
