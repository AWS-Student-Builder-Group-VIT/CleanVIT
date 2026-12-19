import type { FastifyInstance } from 'fastify';
import helmet from '@fastify/helmet';
import cors from '@fastify/cors';
import cookie from '@fastify/cookie';
import rateLimit from '@fastify/rate-limit';
import { getEnv } from '../config/env.js';
import { Errors } from '../lib/errors.js';

export async function registerSecurityPlugins(app: FastifyInstance): Promise<void> {
  const env = getEnv();

  await app.register(helmet, {
    hsts:
      env.NODE_ENV === 'production'
        ? { maxAge: 31536000, includeSubDomains: true, preload: true }
        : false,
    contentSecurityPolicy: false,
  });

  await app.register(cors, {
    origin: (origin, cb) => {
      if (!origin) {
        // Non-browser / same-origin / Android native requests without Origin
        return cb(null, true);
      }
      if (env.CORS_ORIGINS.includes(origin)) {
        return cb(null, true);
      }
      return cb(Errors.forbidden('CORS_ORIGIN_DENIED', 'Origin not allowed by CORS'), false);
    },
    credentials: true,
    methods: ['GET', 'POST', 'PUT', 'PATCH', 'DELETE', 'OPTIONS'],
    allowedHeaders: ['Content-Type', 'Authorization'],
  });

  await app.register(cookie);

  await app.register(rateLimit, {
    global: true,
    max: 100,
    timeWindow: '1 minute',
    // Count signed-in users per account, everyone else per address. A whole hostel on campus
    // Wi-Fi can share one public address, and the app refreshes every 15 s: counting by address
    // alone would lock the entire hostel out together. Runs after the sign-in is checked, so a
    // made-up token is still counted by address.
    hook: 'preHandler',
    keyGenerator: (request) => (request.session ? `user:${request.session.userId}` : `ip:${request.ip}`),
    // Must be a real error with status 429: a plain object reached the error handler as a 500.
    errorResponseBuilder: () => Errors.tooManyRequests('Too many requests, please try again later'),
  });
}
