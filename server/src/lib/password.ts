import argon2 from 'argon2';
import { randomBytes } from 'node:crypto';
import { AppError } from './errors.js';

const ARGON2_OPTIONS: argon2.Options = {
  type: argon2.argon2id,
  memoryCost: 19456,
  timeCost: 2,
  parallelism: 1,
};

// Precomputed dummy hash for constant-time unknown-username checks.
let dummyHashCache: string | null = null;

const COMMON_PASSWORDS = new Set([
  'password123',
  'password1234',
  '1234567890',
  'qwerty12345',
  'admin12345',
  'letmein123',
  'welcome123',
  'changeme123',
  'vitclean123',
  'cleanvit123',
]);

export async function hashPassword(password: string): Promise<string> {
  return argon2.hash(password, ARGON2_OPTIONS);
}

export async function verifyPassword(hash: string, password: string): Promise<boolean> {
  try {
    return await argon2.verify(hash, password);
  } catch {
    return false;
  }
}

export async function getDummyHash(): Promise<string> {
  if (!dummyHashCache) {
    dummyHashCache = await hashPassword('dummy-constant-time-secret-value');
  }
  return dummyHashCache;
}

export function validatePasswordPolicy(password: string, username?: string | null): void {
  if (password.length < 10) {
    throw new AppError(400, 'WEAK_PASSWORD', 'Password must be at least 10 characters long');
  }
  if (username && password.toLowerCase() === username.toLowerCase()) {
    throw new AppError(400, 'WEAK_PASSWORD', 'Password must not match username');
  }
  if (COMMON_PASSWORDS.has(password.toLowerCase())) {
    throw new AppError(400, 'WEAK_PASSWORD', 'Password is too common');
  }
}

export function generateTemporaryPassword(): string {
  // 16 random bytes -> 22+ char URL-safe string satisfying >=10 char policy
  return randomBytes(16).toString('base64url');
}
