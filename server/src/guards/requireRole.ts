import type { FastifyRequest } from 'fastify';
import type { Role } from '@prisma/client';
import { Errors } from '../lib/errors.js';
import type { ValidatedSession } from '../lib/session.js';
import { requireAuth } from './requireAuth.js';

export function requireRole(request: FastifyRequest, ...roles: Role[]): ValidatedSession {
  const session = requireAuth(request);
  if (!roles.includes(session.user.role)) {
    // Return 404 rather than 403 so resource/endpoint existence is not leaked
    throw Errors.notFound();
  }
  return session;
}

export function requireVerifiedStudent(request: FastifyRequest): {
  session: ValidatedSession;
  roomId: string;
} {
  const session = requireRole(request, 'STUDENT');
  if (!session.user.profile || session.user.profile.status !== 'VERIFIED') {
    throw Errors.forbidden('PROFILE_NOT_VERIFIED', 'A verified hostel profile is required');
  }
  return { session, roomId: session.user.profile.roomId };
}
