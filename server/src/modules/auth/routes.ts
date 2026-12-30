import type { FastifyInstance } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { getEnv } from '../../config/env.js';
import { blindIndex, decrypt, encrypt } from '../../lib/crypto.js';
import { Errors } from '../../lib/errors.js';
import { isStudentEmail, type GoogleTokenVerifier } from '../../lib/google.js';
import { requireRole } from '../../guards/requireRole.js';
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
  linkGoogleBodySchema,
  okResponseSchema,
  ownGoogleResponseSchema,
  staffLoginBodySchema,
  staffLoginResponseSchema,
} from './schemas.js';

const SUPERADMIN_ROLES = ['SUPERADMIN', 'ADMIN'] as const;
const STAFF_ROLES: string[] = ['SUPERVISOR', ...SUPERADMIN_ROLES];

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
        summary: 'Google sign-in for everyone: the email decides whether this is a student, a supervisor or a Superadmin',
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

      // Staff are only those the Superadmin added. Everyone else has to have a student email.
      const isStaff = !!user && STAFF_ROLES.includes(user.role);
      if (!isStaff && !isStudentEmail(verified.email)) {
        throw Errors.forbidden('DOMAIN_NOT_ALLOWED', 'This Google account is not registered. Students: use your VIT student email. Staff: ask the Superadmin to add this email.');
      }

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
        // Housekeepers are only a list to pick from; they have no sign-in.
        if (user.role !== 'STUDENT' && !isStaff) {
          throw Errors.forbidden('INVALID_ROLE', 'This account has no sign-in');
        }
        await prisma.user.update({
          where: { id: user.id },
          data: {
            lastLoginAt: new Date(),
            // Google proved who this is, so there is no password to choose. The temporary one, which
            // someone else has seen, stops working.
            ...(user.mustChangePassword ? { mustChangePassword: false, passwordHash: null } : {}),
          },
        });
        if (user.role === 'STUDENT') await saveRegNoFromName(prisma, user.id, verified.name);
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

  typedApp.get(
    '/auth/google/link',
    {
      schema: {
        tags: ['Auth'],
        summary: 'The Google account this Superadmin signs in with, if any',
        response: { 200: ownGoogleResponseSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, ...SUPERADMIN_ROLES);
      const user = await prisma.user.findUnique({ where: { id: session.userId }, select: { emailEnc: true } });
      return { email: user?.emailEnc ? decrypt(user.emailEnc) : null };
    },
  );

  typedApp.post(
    '/auth/google/link',
    {
      config: authRateLimit,
      schema: {
        tags: ['Auth'],
        summary: 'The Superadmin picks the Google account they sign in with. Needs their password, and that account.',
        body: linkGoogleBodySchema,
        response: { 200: ownGoogleResponseSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, ...SUPERADMIN_ROLES);
      const me = await prisma.user.findUnique({ where: { id: session.userId }, select: { passwordHash: true } });
      if (!(await verifyPassword(me?.passwordHash ?? (await getDummyHash()), request.body.password)) || !me?.passwordHash) {
        throw Errors.badRequest('WRONG_PASSWORD', 'Current password is incorrect');
      }
      const { email } = await googleVerifier(request.body.idToken);
      const emailHash = blindIndex(email);
      const taken = await prisma.user.findUnique({ where: { emailHash }, select: { id: true } });
      if (taken && taken.id !== session.userId) {
        throw Errors.conflict('EMAIL_EXISTS', 'Someone else in CleanVIT already uses this Google account. Pick another one.');
      }
      await prisma.user.update({ where: { id: session.userId }, data: { emailEnc: encrypt(email), emailHash } });
      await prisma.auditLog.create({ data: { actorId: session.userId, action: 'GOOGLE_LINK', target: session.userId } });
      await revokeAllOtherSessions(prisma, session.userId, session.id);
      return { email };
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
      if (!user) throw Errors.unauthorized();
      if (!user.passwordHash) {
        throw Errors.badRequest('NO_PASSWORD', 'You sign in with Google, so there is no password to change.');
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
