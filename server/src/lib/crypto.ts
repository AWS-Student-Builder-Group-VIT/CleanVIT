import { createCipheriv, createDecipheriv, createHmac, randomBytes } from 'node:crypto';
import { getEnv } from '../config/env.js';

const ALGORITHM = 'aes-256-gcm';
const IV_LENGTH = 12;
const TAG_LENGTH = 16;
const KEY_VERSION = 'v1';

function getEncryptionKey(): Buffer {
  return Buffer.from(getEnv().FIELD_ENCRYPTION_KEY, 'base64');
}

function getBlindIndexKey(): Buffer {
  return Buffer.from(getEnv().BLIND_INDEX_KEY, 'base64');
}

/**
 * Encrypts plaintext with AES-256-GCM using a random 12-byte IV.
 * Output format: v1:<iv_b64>:<tag_b64>:<ciphertext_b64>
 */
export function encrypt(plain: string): string {
  const key = getEncryptionKey();
  const iv = randomBytes(IV_LENGTH);
  const cipher = createCipheriv(ALGORITHM, key, iv);
  const encrypted = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  const tag = cipher.getAuthTag();
  return `${KEY_VERSION}:${iv.toString('base64')}:${tag.toString('base64')}:${encrypted.toString('base64')}`;
}

/**
 * Decrypts ciphertext produced by encrypt(). Throws on tampered or malformed payloads.
 */
export function decrypt(cipherText: string): string {
  const parts = cipherText.split(':');
  if (parts.length !== 4 || parts[0] !== KEY_VERSION) {
    throw new Error('Invalid ciphertext format');
  }
  const [, ivB64, tagB64, dataB64] = parts;
  if (!ivB64 || !tagB64 || !dataB64) {
    throw new Error('Invalid ciphertext components');
  }

  const key = getEncryptionKey();
  const iv = Buffer.from(ivB64, 'base64');
  const tag = Buffer.from(tagB64, 'base64');
  const data = Buffer.from(dataB64, 'base64');

  if (iv.length !== IV_LENGTH || tag.length !== TAG_LENGTH) {
    throw new Error('Invalid IV or auth tag length');
  }

  // Pin the tag length so a shortened (forgeable) tag can never be accepted.
  const decipher = createDecipheriv(ALGORITHM, key, iv, { authTagLength: TAG_LENGTH });
  decipher.setAuthTag(tag);
  const decrypted = Buffer.concat([decipher.update(data), decipher.final()]);
  return decrypted.toString('utf8');
}

/**
 * Computes a deterministic HMAC-SHA256 blind index of the lowercased, trimmed value.
 */
export function blindIndex(value: string): string {
  const key = getBlindIndexKey();
  const normalized = value.trim().toLowerCase();
  return createHmac('sha256', key).update(normalized, 'utf8').digest('hex');
}
