import { OAuth2Client } from 'google-auth-library';
import { getEnv } from '../config/env.js';
import { AppError } from './errors.js';

export interface VerifiedGoogleUser {
  email: string;
  name: string;
  emailVerified: boolean;
}

export type GoogleTokenVerifier = (idToken: string) => Promise<VerifiedGoogleUser>;

const oauthClient = new OAuth2Client();

export async function verifyGoogleIdToken(idToken: string): Promise<VerifiedGoogleUser> {
  const env = getEnv();
  const audiences = [env.GOOGLE_WEB_CLIENT_ID, env.GOOGLE_ANDROID_CLIENT_ID].filter(Boolean);

  if (audiences.length === 0) {
    throw new AppError(500, 'AUTH_MISCONFIGURED', 'Google client IDs are not configured');
  }

  let payload;
  try {
    const ticket = await oauthClient.verifyIdToken({
      idToken,
      audience: audiences,
    });
    payload = ticket.getPayload();
  } catch {
    throw new AppError(401, 'INVALID_GOOGLE_TOKEN', 'Invalid or expired Google ID token');
  }

  if (!payload || !payload.email) {
    throw new AppError(401, 'INVALID_GOOGLE_TOKEN', 'Google token missing email');
  }

  if (payload.email_verified !== true) {
    throw new AppError(401, 'EMAIL_NOT_VERIFIED', 'Google email must be verified');
  }

  const email = payload.email.trim().toLowerCase();
  const atIndex = email.lastIndexOf('@');
  const domain = atIndex >= 0 ? email.slice(atIndex + 1) : '';

  if (!domain || !env.ALLOWED_EMAIL_DOMAINS.includes(domain)) {
    throw new AppError(403, 'DOMAIN_NOT_ALLOWED', 'Email domain is not allowed');
  }

  return {
    email,
    name: (payload.name ?? email.split('@')[0] ?? 'Student').trim(),
    emailVerified: true,
  };
}
