import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify';
import type { PrismaClient } from '@prisma/client';
import {
  serializerCompiler,
  validatorCompiler,
  type ZodTypeProvider,
} from 'fastify-type-provider-zod';
import { z } from 'zod';
import { getEnv } from './config/env.js';
import { getPrisma } from './lib/prisma.js';
import { asSystem, runAsUser, withRls } from './lib/rls.js';
import { verifyGoogleIdToken, type GoogleTokenVerifier } from './lib/google.js';
import { registerErrorHandler } from './plugins/errorHandler.js';
import { registerSecurityPlugins } from './plugins/security.js';
import { registerSwagger } from './plugins/swagger.js';
import { registerAuthContext } from './plugins/authContext.js';
import { registerAuthRoutes } from './modules/auth/routes.js';
import { registerMeRoutes } from './modules/me/routes.js';
import { registerAlertRoutes } from './modules/alerts/routes.js';
import { registerBlockRoutes } from './modules/blocks/routes.js';
import { registerRequestRoutes } from './modules/requests/routes.js';
import { registerSupervisorRoutes } from './modules/supervisor/routes.js';
import { registerFeedbackRoutes } from './modules/feedback/routes.js';
import { registerAdminRoutes } from './modules/admin/routes.js';
import { bootstrapSuperadmin, registerSuperadminRoutes } from './modules/admin/superadminRoutes.js';
import { registerDirectorRoutes } from './modules/director/routes.js';
import { registerCleanerRoutes } from './modules/cleaner/routes.js';
import type { Notifier } from './modules/notifications/notifier.js';
import { CompositeNotifier, EmailNotifier } from './modules/notifications/email.js';
import { PushNotifier, registerPushRoutes } from './modules/notifications/push.js';
import { registerTimetableRoutes } from './modules/timetable/routes.js';
import { registerVtopRoutes } from './modules/profile-providers/vtopRoutes.js';
import type { VtopFetcher } from './modules/profile-providers/vtopProvider.js';

export interface BuildAppOptions {
  prisma?: PrismaClient;
  googleVerifier?: GoogleTokenVerifier;
  notifier?: Notifier;
  vtopFetcher?: VtopFetcher;
  logger?: FastifyServerOptions['logger'];
}

export const REDACT_PATHS = [
  'req.headers.authorization',
  'req.headers.cookie',
  '*.password',
  '*.currentPassword',
  '*.newPassword',
  '*.idToken',
  '*.token',
  'res.headers["set-cookie"]',
];

export async function buildApp(options: BuildAppOptions = {}): Promise<FastifyInstance> {
  const env = getEnv();
  const owner = options.prisma ?? getPrisma();
  // Signed-in requests are limited by Row Level Security (see lib/rls.ts).
  const prisma = withRls(owner);
  const googleVerifier = options.googleVerifier ?? verifyGoogleIdToken;

  const loggerOption: FastifyServerOptions['logger'] =
    options.logger !== undefined
      ? options.logger
      : {
          level: env.LOG_LEVEL,
          redact: {
            paths: REDACT_PATHS,
            censor: '[REDACTED]',
          },
        };

  const app = Fastify({
    logger: loggerOption,
    // One hop: the host's own proxy. `true` would believe any X-Forwarded-For the client sends
    // and let it dodge the rate limits by faking a new address each time.
    trustProxy: (_address: string, hop: number) => hop === 0,
    bodyLimit: 100 * 1024, // 100 KB
    requestTimeout: 30_000,
  });

  app.setValidatorCompiler(validatorCompiler);
  app.setSerializerCompiler(serializerCompiler);

  registerErrorHandler(app);
  await registerSecurityPlugins(app);
  // The API map (/docs, /openapi.json) is for developers: not served in production,
  // where it would hand attackers a list of every route and field.
  if (getEnv().NODE_ENV !== 'production') await registerSwagger(app);
  registerAuthContext(app, owner);
  // preValidation, not onRequest: reading the request body would lose the context.
  // /auth/ routes check and change credentials, so they stay on the owner role.
  app.addHook('preValidation', (request, _reply, done) => {
    runAsUser(request.url.startsWith('/auth/') ? null : (request.session?.userId ?? null), done);
  });

  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  typedApp.get(
    '/health',
    {
      schema: {
        tags: ['System'],
        summary: 'Health check with database ping',
        response: {
          200: z.object({ status: z.literal('ok'), db: z.literal('ok') }),
          503: z.object({ status: z.literal('error'), db: z.literal('error') }),
        },
      },
    },
    async (_request, reply) => {
      try {
        await prisma.$queryRaw`SELECT 1`;
        return { status: 'ok' as const, db: 'ok' as const };
      } catch {
        return reply.status(503).send({ status: 'error' as const, db: 'error' as const });
      }
    },
  );

  typedApp.get(
    '/app/min-version',
    {
      schema: {
        tags: ['System'],
        summary: 'Minimum supported client app version',
        response: {
          200: z.object({ minVersion: z.string() }),
        },
      },
    },
    async () => {
      return { minVersion: env.MIN_APP_VERSION };
    },
  );

  registerAuthRoutes(app, prisma, googleVerifier);
  registerMeRoutes(app, prisma);
  registerAlertRoutes(app, prisma);
  registerBlockRoutes(app, prisma);
  const inner =
    options.notifier ??
    new CompositeNotifier([new PushNotifier(prisma, app.log), new EmailNotifier(prisma, app.log)]);
  // Telling the other side means reading their rows (phones, email).
  const notifier: Notifier = { notify: (event, payload) => asSystem(() => inner.notify(event, payload)) };
  registerRequestRoutes(app, prisma, notifier);
  registerPushRoutes(app, prisma);
  registerCleanerRoutes(app, prisma, notifier);
  registerSupervisorRoutes(app, prisma, notifier);
  registerFeedbackRoutes(app, prisma, notifier);
  registerAdminRoutes(app, prisma);
  registerSuperadminRoutes(app, prisma);

  // First start with SUPERADMIN_USERNAME and SUPERADMIN_INITIAL_PASSWORD set: create the
  // Superadmin account (only if there is none yet). A failure is logged, never fatal.
  app.addHook('onReady', async () => {
    try {
      if (await bootstrapSuperadmin(prisma)) app.log.info('Created the Superadmin account from SUPERADMIN_USERNAME');
    } catch (err) {
      app.log.error({ err }, 'Could not create the Superadmin account');
    }
  });
  registerDirectorRoutes(app, prisma);
  registerTimetableRoutes(app, prisma);
  registerVtopRoutes(app, prisma, options.vtopFetcher);

  return app;
}
