import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { getEnv } from '../config/env.js';

/**
 * Allotment QR codes: a student's hostel allotment (reg no, VIT email, name, block, room),
 * sealed with AES-256-GCM so the code can't be read without the server or edited.
 * Nothing is stored: the code itself carries the details.
 */
export interface Allotment {
  regNo: string;
  email: string;
  name: string;
  block: string;
  room: string;
  /** When the code was made. */
  issuedAt: Date;
}

const PREFIX = 'A1.';
const IV = 12;
const TAG = 16;

function key(): Buffer {
  const base = Buffer.from(getEnv().FIELD_ENCRYPTION_KEY, 'base64');
  return Buffer.from(hkdfSync('sha256', base, Buffer.alloc(0), 'cleanvit-allotment-qr-v1', 32));
}

export function makeAllotmentCode(a: Omit<Allotment, 'issuedAt'>, now = new Date()): string {
  const body = JSON.stringify({
    r: a.regNo.trim().toUpperCase(),
    e: a.email.trim().toLowerCase(),
    n: a.name.trim(),
    b: a.block.trim(),
    m: a.room.trim(),
    t: Math.floor(now.getTime() / 1000),
  });
  const iv = randomBytes(IV);
  const cipher = createCipheriv('aes-256-gcm', key(), iv);
  const data = Buffer.concat([cipher.update(body, 'utf8'), cipher.final()]);
  return PREFIX + Buffer.concat([iv, data, cipher.getAuthTag()]).toString('base64url');
}

/** Opens a code; null if it is malformed, edited or made with another key. */
export function readAllotmentCode(code: string): Allotment | null {
  const trimmed = code.trim();
  if (!trimmed.startsWith(PREFIX) || trimmed.length > 1000) return null;
  try {
    const raw = Buffer.from(trimmed.slice(PREFIX.length), 'base64url');
    if (raw.length < IV + TAG + 2) return null;
    const decipher = createDecipheriv('aes-256-gcm', key(), raw.subarray(0, IV));
    decipher.setAuthTag(raw.subarray(raw.length - TAG));
    const body = Buffer.concat([decipher.update(raw.subarray(IV, raw.length - TAG)), decipher.final()]).toString('utf8');
    const p = JSON.parse(body) as Record<string, unknown>;
    const s = (v: unknown) => (typeof v === 'string' ? v : '');
    if (!s(p.r) || !s(p.e) || !s(p.b) || !s(p.m) || typeof p.t !== 'number') return null;
    return { regNo: s(p.r), email: s(p.e), name: s(p.n), block: s(p.b), room: s(p.m), issuedAt: new Date(p.t * 1000) };
  } catch {
    return null;
  }
}
