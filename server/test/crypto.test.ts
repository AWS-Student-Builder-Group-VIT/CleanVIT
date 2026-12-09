import { beforeAll, describe, expect, it } from 'vitest';
import { setupTestEnv } from './helpers/testEnv.js';
import { blindIndex, decrypt, encrypt } from '../src/lib/crypto.js';
import {
  hashPassword,
  validatePasswordPolicy,
  verifyPassword,
} from '../src/lib/password.js';
import { hashSessionToken } from '../src/lib/session.js';

describe('crypto, password, and session hashing', () => {
  beforeAll(() => {
    setupTestEnv();
  });

  it('encrypts and decrypts round-trip with v1 format', () => {
    const plain = 'student.2024@vitstudent.ac.in';
    const cipher = encrypt(plain);
    expect(cipher.startsWith('v1:')).toBe(true);
    expect(cipher).not.toContain(plain);
    expect(decrypt(cipher)).toBe(plain);
  });

  it('throws on tampered ciphertext or tag', () => {
    const cipher = encrypt('24BCE0001');
    const parts = cipher.split(':');
    const tamperedTag = Buffer.from(parts[2]!, 'base64');
    tamperedTag[0] = (tamperedTag[0]! ^ 0xff) & 0xff;
    parts[2] = tamperedTag.toString('base64');
    expect(() => decrypt(parts.join(':'))).toThrow();
  });

  it('produces stable case-insensitive and trimmed blind indexes', () => {
    const a = blindIndex('  User.Name@VitStudent.ac.in ');
    const b = blindIndex('user.name@vitstudent.ac.in');
    const c = blindIndex('other@vitstudent.ac.in');
    expect(a).toBe(b);
    expect(a).not.toBe(c);
    expect(a).toHaveLength(64);
  });

  it('hashes and verifies passwords with argon2id', async () => {
    const hash = await hashPassword('StrongPassword123!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword(hash, 'StrongPassword123!')).toBe(true);
    expect(await verifyPassword(hash, 'WrongPassword123!')).toBe(false);
  });

  it('enforces password policy', () => {
    expect(() => validatePasswordPolicy('short', 'supA')).toThrow();
    expect(() => validatePasswordPolicy('supervisorA', 'supervisorA')).toThrow();
    expect(() => validatePasswordPolicy('password123', 'supA')).toThrow();
    expect(() => validatePasswordPolicy('ValidStrongPass99!', 'supA')).not.toThrow();
  });

  it('hashes session tokens deterministically with SHA-256', () => {
    const raw = 'raw-opaque-session-token';
    const h = hashSessionToken(raw);
    expect(h).toHaveLength(64);
    expect(h).not.toBe(raw);
    expect(hashSessionToken(raw)).toBe(h);
  });
});
