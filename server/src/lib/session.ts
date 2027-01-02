import { createHash, randomBytes } from 'node:crypto';
import type { PrismaClient, Role, ProfileStatus } from '@prisma/client';
import { getEnv } from '../config/env.js';

export interface AuthUser {
  id: string;
  role: Role;
  name: string;
  username: string | null;
  blockId: string | null;
  blockName: string | null;
  blocks: Array<{ id: string; name: string }>;
  mustChangePassword: boolean;
  /** False for accounts that only sign in with Google. */
  hasPassword: boolean;
  isActive: boolean;
  profile: {
    roomId: string;
    blockId: string;
    blockName: string;
    roomNumber: string;
    floor: number;
    status: ProfileStatus;
    /** The student said this room is right. */
    confirmed: boolean;
    regNoEnc: string | null;
  } | null;
}

export interface ValidatedSession {
  id: string;
  userId: string;
  expiresAt: Date;
  authType: 'cookie' | 'bearer';
  user: AuthUser;
}

export function hashSessionToken(rawToken: string): string {
  return createHash('sha256').update(rawToken, 'utf8').digest('hex');
}

export async function createSession(
  prisma: PrismaClient,
  params: { userId: string; userAgent?: string },
): Promise<{ token: string; sessionId: string; expiresAt: Date }> {
  const env = getEnv();
  const token = randomBytes(32).toString('base64url');
  const tokenHash = hashSessionToken(token);
  const expiresAt = new Date(Date.now() + env.SESSION_TTL_HOURS * 60 * 60 * 1000);

  const session = await prisma.session.create({
    data: {
      userId: params.userId,
      tokenHash,
      expiresAt,
      userAgent: params.userAgent?.slice(0, 500) ?? null,
    },
    select: { id: true, expiresAt: true },
  });

  return { token, sessionId: session.id, expiresAt: session.expiresAt };
}

export async function validateSession(
  prisma: PrismaClient,
  rawToken: string,
  authType: 'cookie' | 'bearer',
): Promise<ValidatedSession | null> {
  if (!rawToken) return null;
  const tokenHash = hashSessionToken(rawToken);
  const now = new Date();

  const session = await prisma.session.findUnique({
    where: { tokenHash },
    include: {
      user: {
        include: {
          block: { select: { id: true, name: true } },
          supervisorBlocks: {
            include: { block: { select: { id: true, name: true } } },
          },
          profile: {
            include: {
              room: {
                include: { block: { select: { name: true } } },
              },
            },
          },
        },
      },
    },
  });

  if (!session) return null;
  if (session.revokedAt !== null) return null;
  if (session.expiresAt <= now) return null;
  if (!session.user.isActive) return null;

  const assignedMap = new Map<string, string>();
  if (session.user.blockId && session.user.block?.name) {
    assignedMap.set(session.user.blockId, session.user.block.name);
  }
  for (const sb of session.user.supervisorBlocks) {
    assignedMap.set(sb.block.id, sb.block.name);
  }
  const blocks = Array.from(assignedMap.entries())
    .map(([id, name]) => ({ id, name }))
    .sort((a, b) => a.name.localeCompare(b.name));

  return {
    id: session.id,
    userId: session.userId,
    expiresAt: session.expiresAt,
    authType,
    user: {
      id: session.user.id,
      role: session.user.role,
      name: session.user.name,
      username: session.user.username,
      blockId: session.user.blockId ?? blocks[0]?.id ?? null,
      blockName: session.user.block?.name ?? blocks[0]?.name ?? null,
      blocks,
      mustChangePassword: session.user.mustChangePassword,
      hasPassword: session.user.passwordHash !== null,
      isActive: session.user.isActive,
      profile: session.user.profile
        ? {
            roomId: session.user.profile.roomId,
            blockId: session.user.profile.room.blockId,
            blockName: session.user.profile.room.block.name,
            roomNumber: session.user.profile.room.number,
            floor: session.user.profile.room.floor,
            status: session.user.profile.status,
            confirmed: session.user.profile.confirmedRoomId === session.user.profile.roomId,
            regNoEnc: session.user.profile.regNoEnc,
          }
        : null,
    },
  };
}

export async function revokeSession(prisma: PrismaClient, sessionId: string): Promise<void> {
  await prisma.session.updateMany({
    where: { id: sessionId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllOtherSessions(
  prisma: PrismaClient,
  userId: string,
  keepSessionId: string,
): Promise<void> {
  await prisma.session.updateMany({
    where: {
      userId,
      id: { not: keepSessionId },
      revokedAt: null,
    },
    data: { revokedAt: new Date() },
  });
}

export async function revokeAllUserSessions(prisma: PrismaClient, userId: string): Promise<void> {
  await prisma.session.updateMany({
    where: { userId, revokedAt: null },
    data: { revokedAt: new Date() },
  });
}
