import { describe, expect, it } from 'vitest';
import { parseEnv } from '../src/config/env.js';

function baseProdEnv(): NodeJS.ProcessEnv {
  return {
    NODE_ENV: 'production',
    PORT: '3000',
    HOST: '0.0.0.0',
    LOG_LEVEL: 'info',
    DATABASE_URL: 'postgresql://user:pass@db:5432/cleanvit?sslmode=require',
    GOOGLE_WEB_CLIENT_ID: 'web-id',
    GOOGLE_ANDROID_CLIENT_ID: 'android-id',
    ALLOWED_EMAIL_DOMAINS: 'vitstudent.ac.in',
    SESSION_TTL_HOURS: '168',
    COOKIE_NAME: 'cleanvit_session',
    COOKIE_SECURE: 'true',
    CORS_ORIGINS: 'https://cleanvit.example.com',
    FIELD_ENCRYPTION_KEY: Buffer.alloc(32, 1).toString('base64'),
    BLIND_INDEX_KEY: Buffer.alloc(32, 2).toString('base64'),
    AUTO_APPROVE_MANUAL_PROFILES: 'false',
    AUTO_CLOSE_HOURS: '48',
    REOPEN_WINDOW_HOURS: '24',
    MIN_APP_VERSION: '1.0.0',
    DEV_LOGIN_ENABLED: 'false',
    FEATURE_VTOP_LINK: 'false',
    EMAIL_CONTAINS_REGNO: 'false',
  };
}

describe('env validation in production', () => {
  it('accepts valid production config', () => {
    expect(() => parseEnv(baseProdEnv())).not.toThrow();
  });

  it('rejects COOKIE_SECURE=false in production', () => {
    const env = baseProdEnv();
    env.COOKIE_SECURE = 'false';
    expect(() => parseEnv(env)).toThrow(/COOKIE_SECURE/);
  });

  it('rejects DEV_LOGIN_ENABLED=true in production', () => {
    const env = baseProdEnv();
    env.DEV_LOGIN_ENABLED = 'true';
    expect(() => parseEnv(env)).toThrow(/DEV_LOGIN_ENABLED/);
  });

  it('rejects short encryption keys', () => {
    const env = baseProdEnv();
    env.FIELD_ENCRYPTION_KEY = Buffer.alloc(16, 1).toString('base64');
    expect(() => parseEnv(env)).toThrow(/FIELD_ENCRYPTION_KEY/);
  });

  it('rejects empty Google client IDs in production', () => {
    const env = baseProdEnv();
    env.GOOGLE_WEB_CLIENT_ID = '';
    expect(() => parseEnv(env)).toThrow(/GOOGLE_WEB_CLIENT_ID/);
  });
});
