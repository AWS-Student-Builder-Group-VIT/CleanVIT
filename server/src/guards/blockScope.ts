import type { Prisma, PrismaClient } from '@prisma/client';
import { Errors } from '../lib/errors.js';
import type { ValidatedSession } from '../lib/session.js';
import type { Hostel } from '../modules/blocks/campus.js';

/** Blocks of the men's or ladies' hostel, told by the start of their name. */
export const inHostel = (hostel: Hostel) => ({ name: { startsWith: `${hostel} ` } });

/** Active supervisors of a block, whether it is their main block or an extra one. */
export const supervisorsOfBlock = (blockId: string) =>
  ({
    role: 'SUPERVISOR',
    isActive: true,
    OR: [{ blockId }, { supervisorBlocks: { some: { blockId } } }],
  }) satisfies Prisma.UserWhereInput;

export function getSupervisorBlockIds(session: ValidatedSession): string[] {
  if (session.user.role !== 'SUPERVISOR') {
    throw Errors.notFound();
  }
  const ids = session.user.blocks.map((b) => b.id);
  if (ids.length === 0 && session.user.blockId) {
    ids.push(session.user.blockId);
  }
  if (ids.length === 0) {
    throw Errors.notFound();
  }
  return ids;
}

export function getSupervisorBlockId(session: ValidatedSession): string {
  const ids = getSupervisorBlockIds(session);
  return session.user.blockId ?? ids[0]!;
}

export function supervisorBlockWhere(
  session: ValidatedSession,
  requestedBlockId?: string,
): Prisma.RequestWhereInput {
  const allowedIds = getSupervisorBlockIds(session);
  if (requestedBlockId) {
    if (!allowedIds.includes(requestedBlockId)) {
      throw Errors.notFound();
    }
    return {
      OR: [{ blockId: requestedBlockId }, { room: { blockId: requestedBlockId } }],
    };
  }
  return {
    OR: [{ blockId: { in: allowedIds } }, { room: { blockId: { in: allowedIds } } }],
  };
}

/** The Superadmin signs in with a SUPERADMIN (or older ADMIN) account and oversees every block. */
export const DIRECTOR_ROLES = ['SUPERADMIN', 'ADMIN'] as const;

export function isDirector(session: ValidatedSession): boolean {
  return session.user.role === 'SUPERADMIN' || session.user.role === 'ADMIN';
}

/**
 * Requests a staff member may see. A supervisor: only their assigned block(s).
 * The Superadmin: every block, all of one hostel (MH or LH), or just `blockId` when one is chosen.
 */
export function staffBlockWhere(session: ValidatedSession, blockId?: string, hostel?: Hostel): Prisma.RequestWhereInput {
  if (isDirector(session)) {
    if (blockId) return { OR: [{ blockId }, { room: { blockId } }] };
    return hostel ? { OR: [{ block: inHostel(hostel) }, { room: { block: inHostel(hostel) } }] } : {};
  }
  return supervisorBlockWhere(session, blockId);
}

/** The block an action on a request happens in: the supervisor's own (or request's block if assigned), or (for the Director) the request's. */
export async function actingBlockId(prisma: PrismaClient, session: ValidatedSession, requestId: string): Promise<string> {
  const found = await prisma.request.findUnique({
    where: { id: requestId },
    select: { blockId: true, room: { select: { blockId: true } } },
  });
  const blockId = found?.blockId ?? found?.room?.blockId;
  if (!blockId) throw Errors.notFound('Request not found');
  if (isDirector(session)) return blockId;
  const allowed = getSupervisorBlockIds(session);
  if (!allowed.includes(blockId)) throw Errors.notFound('Request not found');
  return blockId;
}
