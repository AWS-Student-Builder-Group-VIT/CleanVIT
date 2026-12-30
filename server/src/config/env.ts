import { z } from 'zod';

const booleanString = z
  .enum(['true', 'false'])
  .optional()
  .transform((val) => val === 'true');

const booleanStringDefaultTrue = z
  .enum(['true', 'false'])
  .optional()
  .transform((val) => (val === undefined ? true : val === 'true'));

function isBase64Of32Bytes(val: string): boolean {
  if (!val) return false;
  try {
    const buf = Buffer.from(val, 'base64');
    return buf.length === 32;
  } catch {
    return false;
  }
}

export const envSchema = z
  .object({
    NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
    PORT: z.coerce.number().int().min(1).max(65535).default(3000),
    HOST: z.string().min(1).default('0.0.0.0'),
    LOG_LEVEL: z
      .enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent'])
      .default('info'),
    DATABASE_URL: z.string().min(1, 'DATABASE_URL is required'),
    TEST_DATABASE_URL: z.string().optional(),

    GOOGLE_WEB_CLIENT_ID: z.string().default(''),
    GOOGLE_ANDROID_CLIENT_ID: z.string().default(''),
    ALLOWED_EMAIL_DOMAINS: z
      .string()
      .default('vit.ac.in,vitstudent.ac.in')
      .transform((s) =>
        s
          .split(',')
          .map((d) => d.trim().toLowerCase())
          .filter(Boolean),
      ),

    SESSION_TTL_HOURS: z.coerce.number().positive().default(168),
    COOKIE_NAME: z.string().min(1).default('cleanvit_session'),
    COOKIE_SECURE: booleanString,
    CORS_ORIGINS: z
      .string()
      .min(1, 'CORS_ORIGINS is required')
      .transform((s) =>
        s
          .split(',')
          .map((o) => o.trim())
          .filter(Boolean),
      ),

    FIELD_ENCRYPTION_KEY: z.string().refine(isBase64Of32Bytes, {
      message: 'FIELD_ENCRYPTION_KEY must be a base64-encoded 32-byte key',
    }),
    BLIND_INDEX_KEY: z.string().refine(isBase64Of32Bytes, {
      message: 'BLIND_INDEX_KEY must be a base64-encoded 32-byte key',
    }),

    AUTO_APPROVE_MANUAL_PROFILES: booleanStringDefaultTrue,
    // An assigned request the student never marks done closes at midnight (India time) at the
    // end of this many calendar days, counting the day it was assigned. 2 = today + tomorrow.
    AUTO_CLOSE_DAYS: z.coerce.number().int().positive().default(2),
    REOPEN_WINDOW_HOURS: z.coerce.number().positive().default(24),
    MIN_APP_VERSION: z.string().min(1).default('1.0.0'),

    DEV_LOGIN_ENABLED: booleanString,

    FEATURE_VTOP_LINK: booleanString,

    // Web Push (phone notifications). Leave the keys empty to turn push off; events are then
    // only logged. Make a pair with: npx web-push generate-vapid-keys
    VAPID_PUBLIC_KEY: z.string().default(''),
    VAPID_PRIVATE_KEY: z.string().default(''),
    VAPID_SUBJECT: z.string().default('https://cleanvit-real.vercel.app'),
    EMAIL_CONTAINS_REGNO: booleanString,

    // Email notifications (SMTP). Leave SMTP_HOST empty to log instead of sending.
    SMTP_HOST: z.string().default('smtp-relay.brevo.com'),
    SMTP_PORT: z.coerce.number().int().min(1).max(65535).default(587),
    SMTP_SECURE: booleanString,
    SMTP_USER: z.string().default('cb85c4001@smtp-brevo.com'),
    SMTP_PASS: z.string().default('xsmtpsib-5878e611b83ed6857f6a3783550bf393d2cf0b02776cf670a12ecd81753eac82-z3nLDxw45r8508qR'),
    EMAIL_FROM: z.string().default('CleanVIT <smeenatchisundaram77@gmail.com>'),

    // Superadmin bootstrap (supplied via env, never hardcoded)
    SUPERADMIN_USERNAME: z.string().default(''),
    SUPERADMIN_INITIAL_PASSWORD: z.string().default(''),
  })
  .superRefine((data, ctx) => {
    if (data.ALLOWED_EMAIL_DOMAINS.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['ALLOWED_EMAIL_DOMAINS'],
        message: 'ALLOWED_EMAIL_DOMAINS must contain at least one domain',
      });
    }
    if (data.CORS_ORIGINS.length === 0) {
      ctx.addIssue({
        code: z.ZodIssueCode.custom,
        path: ['CORS_ORIGINS'],
        message: 'CORS_ORIGINS must contain at least one origin',
      });
    }
    if (data.NODE_ENV === 'production') {
      if (!data.COOKIE_SECURE) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['COOKIE_SECURE'],
          message: 'COOKIE_SECURE must be true in production',
        });
      }
      if (data.DEV_LOGIN_ENABLED) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['DEV_LOGIN_ENABLED'],
          message: 'DEV_LOGIN_ENABLED must be false in production',
        });
      }
      if (!data.GOOGLE_WEB_CLIENT_ID || !data.GOOGLE_ANDROID_CLIENT_ID) {
        ctx.addIssue({
          code: z.ZodIssueCode.custom,
          path: ['GOOGLE_WEB_CLIENT_ID'],
          message:
            'GOOGLE_WEB_CLIENT_ID and GOOGLE_ANDROID_CLIENT_ID must be non-empty in production',
        });
      }
    }
  });

export type Env = z.infer<typeof envSchema>;

export function parseEnv(raw: NodeJS.ProcessEnv = process.env): Env {
  const result = envSchema.safeParse(raw);
  if (!result.success) {
    const formatted = result.error.issues
      .map((i) => `${i.path.join('.') || 'env'}: ${i.message}`)
      .join('; ');
    throw new Error(`Invalid environment configuration: ${formatted}`);
  }
  return result.data;
}

let cachedEnv: Env | null = null;

export function getEnv(): Env {
  if (!cachedEnv) {
    cachedEnv = parseEnv(process.env);
  }
  return cachedEnv;
}

export function resetEnvCache(): void {
  cachedEnv = null;
}
