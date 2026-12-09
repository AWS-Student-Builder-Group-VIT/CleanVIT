import type { FastifyInstance, FastifyRequest } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import { getEnv } from '../config/env.js';
import { validateSession, type ValidatedSession } from '../lib/session.js';
import { Errors } from '../lib/errors.js';

declare module 'fastify' {
  interface FastifyRequest {
    session: ValidatedSession | null;
  }
}

const STATE_CHANGING_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

export function registerAuthContext(app: FastifyInstance, prisma: PrismaClient): void {
  app.decorateRequest('session', null);

  app.addHook('onRequest', async (request: FastifyRequest) => {
    const env = getEnv();
    let rawToken: string | undefined;
    let authType: 'cookie' | 'bearer' | null = null;

    const authHeader = request.headers.authorization;
    if (authHeader && authHeader.toLowerCase().startsWith('bearer ')) {
      rawToken = authHeader.slice(7).trim();
      authType = 'bearer';
    } else if (request.cookies && request.cookies[env.COOKIE_NAME]) {
      rawToken = request.cookies[env.COOKIE_NAME];
      authType = 'cookie';
    }

    if (rawToken && authType) {
      request.session = await validateSession(prisma, rawToken, authType);
    }

    if (request.session?.authType === 'cookie' && STATE_CHANGING_METHODS.has(request.method)) {
      const contentType = request.headers['content-type'] ?? '';
      const origin = request.headers.origin;
      if (!contentType.toLowerCase().includes('application/json')) {
        throw Errors.forbidden('CSRF_FAILED', 'Content-Type must be application/json');
      }
      if (!origin || !env.CORS_ORIGINS.includes(origin)) {
        throw Errors.forbidden('CSRF_FAILED', 'Invalid or missing Origin header');
      }
    }
  });
}
