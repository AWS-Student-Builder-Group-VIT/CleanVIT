import type { FastifyRequest } from 'fastify';
import { Errors } from '../lib/errors.js';
import type { ValidatedSession } from '../lib/session.js';

export interface AuthGuardOptions {
  allowMustChangePassword?: boolean;
}

export function requireAuth(
  request: FastifyRequest,
  options: AuthGuardOptions = {},
): ValidatedSession {
  if (!request.session) {
    throw Errors.unauthorized();
  }
  if (request.session.user.mustChangePassword && !options.allowMustChangePassword) {
    throw Errors.forbidden(
      'PASSWORD_CHANGE_REQUIRED',
      'You must change your password before accessing this resource',
    );
  }
  return request.session;
}
