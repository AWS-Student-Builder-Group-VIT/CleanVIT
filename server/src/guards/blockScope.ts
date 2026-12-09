import { Errors } from '../lib/errors.js';
import type { ValidatedSession } from '../lib/session.js';

export function getSupervisorBlockId(session: ValidatedSession): string {
  if (session.user.role !== 'SUPERVISOR' || !session.user.blockId) {
    throw Errors.notFound();
  }
  return session.user.blockId;
}

export function supervisorBlockWhere(session: ValidatedSession): {
  room: { blockId: string };
} {
  return {
    room: {
      blockId: getSupervisorBlockId(session),
    },
  };
}
