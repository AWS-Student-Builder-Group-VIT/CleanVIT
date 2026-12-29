import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { getEnv } from '../../config/env.js';
import { blindIndex, encrypt } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import type { GoogleTokenVerifier } from '../../lib/google.js';
import {
  getDummyHash,
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from '../../lib/password.js';
import { saveRegNoFromName } from '../../lib/regNo.js';
import {
  createSession,
  revokeAllOtherSessions,
  revokeSession,
} from '../../lib/session.js';
import { requireAuth } from '../../guards/requireAuth.js';
import {
  changePasswordBodySchema,
  devLoginBodySchema,
  googleLoginBodySchema,
  googleLoginResponseSchema,
  okResponseSchema,
  staffLoginBodySchema,
  staffLoginResponseSchema,
} from './schemas.js';

const LOCKOUT_THRESHOLD = 10;
const LOCKOUT_DURATION_MS = 15 * 60 * 1000;

export function registerAuthRoutes(
  app: FastifyInstance,
  prisma: PrismaClient,
  googleVerifier: GoogleTokenVerifier,
): void {
  const env = getEnv();
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  const authRateLimit = {
    rateLimit: {
      max: 15,
      timeWindow: '1 minute',
    },
  };

  typedApp.post(
    '/auth/google',
    {
      config: authRateLimit,
      schema: {
        tags: ['Auth'],
        summary: 'Student Google sign-in',
        body: googleLoginBodySchema,
        response: { 200: googleLoginResponseSchema },
      },
    },
    async (request, reply) => {
      const { idToken, client } = request.body;
      const verified = await googleVerifier(idToken);
      const emailHash = blindIndex(verified.email);

      let user = await prisma.user.findUnique({
        where: { emailHash },
        include: { profile: { select: { status: true } } },
      });

      if (!user) {
        user = await prisma.user.create({
          data: {
            role: 'STUDENT',
            name: verified.name,
            emailEnc: encrypt(verified.email),
            emailHash,
            lastLoginAt: new Date(),
          },
          include: { profile: { select: { status: true } } },
        });
      } else {
        if (!user.isActive) {
          throw Errors.forbidden('ACCOUNT_DISABLED', 'Account has been deactivated');
        }
        if (user.role !== 'STUDENT') {
          throw Errors.forbidden('INVALID_ROLE', 'Google login is only for students');
        }
        await prisma.user.update({
          where: { id: user.id },
          data: { lastLoginAt: new Date() },
        });
        await saveRegNoFromName(prisma, user.id, verified.name);
      }

      const { token, expiresAt } = await createSession(prisma, {
        userId: user.id,
        userAgent: request.headers['user-agent'],
      });

      if (client === 'web') {
        reply.setCookie(env.COOKIE_NAME, token, {
          httpOnly: true,
          secure: env.COOKIE_SECURE,
          sameSite: 'lax',
          path: '/',
          expires: expiresAt,
        });
      }

      return {
        user: {
          id: user.id,
          role: user.role,
          name: user.name,
        },
        profileStatus: user.profile?.status ?? ('NONE' as const),
        ...(client === 'android' ? { token } : {}),
      };
    },
  );

  typedApp.post(
    '/auth/staff/login',
    {
      config: authRateLimit,
      schema: {
        tags: ['Auth'],
        summary: 'Supervisor and admin login',
        body: staffLoginBodySchema,
        response: { 200: staffLoginResponseSchema },
      },
    },
    async (request, reply) => {
      const { username, password, portal } = request.body;
      const now = new Date();

      const user = await prisma.user.findUnique({
        where: { username },
      });

      const hashToCheck = user?.passwordHash ?? (await getDummyHash());
      const passwordValid = await verifyPassword(hashToCheck, password);

      // Housekeeper (CLEANER) accounts are switched off: supervisors assign housekeepers themselves.
      if (!user || !user.passwordHash || user.role === 'STUDENT' || user.role === 'CLEANER' || !user.isActive) {
        throw Errors.unauthorized('Invalid username or password');
      }

      if (user.lockedUntil && user.lockedUntil > now) {
        throw Errors.unauthorized('Invalid username or password');
      }

      if (!passwordValid) {
        // Increment in the database so parallel guesses can't all read the same old count.
        const { failedLogins: nextFailed } = await prisma.user.update({
          where: { id: user.id },
          data: { failedLogins: { increment: 1 } },
          select: { failedLogins: true },
        });
        const shouldLock = nextFailed >= LOCKOUT_THRESHOLD;
        if (shouldLock) {
          await prisma.user.update({
            where: { id: user.id },
            data: { lockedUntil: new Date(now.getTime() + LOCKOUT_DURATION_MS), failedLogins: 0 },
          });
        }
        if (shouldLock) {
          await prisma.auditLog.create({
            data: {
              actorId: user.id,
              action: 'LOGIN_LOCKOUT',
              target: user.id,
              meta: { username: user.username, failedLogins: nextFailed },
            },
          });
        }
        throw Errors.unauthorized('Invalid username or password');
      }

      // The right password on the wrong sign-in page: say which page to use instead.
      const isDirectorAccount = user.role === 'SUPERADMIN' || user.role === 'ADMIN';
      if (portal === 'director' && !isDirectorAccount) {
        throw Errors.forbidden('USE_STAFF_LOGIN', 'This is not a Superadmin account. Use the block supervisor sign-in.');
      }
      if (portal === 'staff' && isDirectorAccount) {
        throw Errors.forbidden('USE_DIRECTOR_LOGIN', 'This is a Superadmin account. Use the Superadmin sign-in.');
      }

      await prisma.user.update({
        where: { id: user.id },
        data: {
          failedLogins: 0,
          lockedUntil: null,
          lastLoginAt: now,
        },
      });

      const { token, expiresAt } = await createSession(prisma, {
        userId: user.id,
        userAgent: request.headers['user-agent'],
      });

      reply.setCookie(env.COOKIE_NAME, token, {
        httpOnly: true,
        secure: env.COOKIE_SECURE,
        sameSite: 'lax',
        path: '/',
        expires: expiresAt,
      });

      return {
        user: {
          id: user.id,
          role: user.role,
          name: user.name,
          mustChangePassword: user.mustChangePassword,
          blockId: user.blockId,
        },
      };
    },
  );

  typedApp.post(
    '/auth/logout',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Revoke current session',
        response: { 200: okResponseSchema },
      },
    },
    async (request, reply) => {
      const session = requireAuth(request, { allowMustChangePassword: true });
      await revokeSession(prisma, session.id);
      reply.clearCookie(env.COOKIE_NAME, { path: '/' });
      return { ok: true };
    },
  );

  typedApp.post(
    '/auth/change-password',
    {
      schema: {
        tags: ['Auth'],
        summary: 'Change staff password',
        body: changePasswordBodySchema,
        response: { 200: okResponseSchema },
      },
    },
    async (request) => {
      const session = requireAuth(request, { allowMustChangePassword: true });
      if (session.user.role === 'STUDENT') {
        throw Errors.notFound();
      }

      const user = await prisma.user.findUnique({
        where: { id: session.userId },
      });
      if (!user || !user.passwordHash) {
        throw Errors.unauthorized();
      }

      const valid = await verifyPassword(user.passwordHash, request.body.currentPassword);
      if (!valid) {
        throw Errors.unauthorized('Current password is incorrect');
      }

      validatePasswordPolicy(request.body.newPassword, user.username);
      const newHash = await hashPassword(request.body.newPassword);

      await prisma.user.update({
        where: { id: user.id },
        data: {
          passwordHash: newHash,
          mustChangePassword: false,
        },
      });

      await revokeAllOtherSessions(prisma, user.id, session.id);
      return { ok: true };
    },
  );

  if (env.NODE_ENV === 'development' && env.DEV_LOGIN_ENABLED) {
    typedApp.post(
      '/dev/login',
      {
        schema: {
          tags: ['Dev'],
          summary: 'Development-only student login without Google',
          body: devLoginBodySchema,
          response: { 200: googleLoginResponseSchema },
        },
      },
      async (request, reply) => {
        const emailHash = blindIndex(request.body.email);
        const user = await prisma.user.findUnique({
          where: { emailHash },
          include: { profile: { select: { status: true } } },
        });
        if (!user || user.role !== 'STUDENT' || !user.isActive) {
          throw Errors.notFound('Seeded student not found');
        }

        const { token, expiresAt } = await createSession(prisma, {
          userId: user.id,
          userAgent: request.headers['user-agent'],
        });

        reply.setCookie(env.COOKIE_NAME, token, {
          httpOnly: true,
          secure: env.COOKIE_SECURE,
          sameSite: 'lax',
          path: '/',
          expires: expiresAt,
        });

        return {
          user: {
            id: user.id,
            role: user.role,
            name: user.name,
          },
          profileStatus: user.profile?.status ?? ('NONE' as const),
          token,
        };
      },
    );
  }
}
