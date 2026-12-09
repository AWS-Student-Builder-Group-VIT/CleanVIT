import 'dotenv/config';
import { resetEnvCache } from '../../src/config/env.js';

export function setupTestEnv(): void {
  const testDbUrl =
    process.env.TEST_DATABASE_URL ??
    'postgresql://cleanvit:cleanvit@localhost:5432/cleanvit_test';

  process.env.NODE_ENV = 'test';
  process.env.LOG_LEVEL = 'silent';
  process.env.DATABASE_URL = testDbUrl;
  process.env.TEST_DATABASE_URL = testDbUrl;
  process.env.GOOGLE_WEB_CLIENT_ID = 'test-web-client-id';
  process.env.GOOGLE_ANDROID_CLIENT_ID = 'test-android-client-id';
  process.env.ALLOWED_EMAIL_DOMAINS = 'vitstudent.ac.in';
  process.env.SESSION_TTL_HOURS = '168';
  process.env.COOKIE_NAME = 'cleanvit_session';
  process.env.COOKIE_SECURE = 'false';
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
  process.env.BLIND_INDEX_KEY = Buffer.alloc(32, 2).toString('base64');
  process.env.AUTO_APPROVE_MANUAL_PROFILES = 'true';
  process.env.AUTO_CLOSE_HOURS = '48';
  process.env.REOPEN_WINDOW_HOURS = '24';
  process.env.MIN_APP_VERSION = '1.0.0';
  process.env.DEV_LOGIN_ENABLED = 'false';
  process.env.FEATURE_VTOP_LINK = 'false';
  process.env.EMAIL_CONTAINS_REGNO = 'false';

  resetEnvCache();
}
