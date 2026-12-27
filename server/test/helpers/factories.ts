import { PrismaClient, type ProfileStatus, type Role } from '@prisma/client';
import { blindIndex, encrypt } from '../../src/lib/crypto.js';
import { hashPassword } from '../../src/lib/password.js';
import { createSession } from '../../src/lib/session.js';
import { extractFloorFromRoom } from '../../src/modules/requests/allocation.js';

export async function resetDb(prisma: PrismaClient): Promise<void> {
  await prisma.$executeRawUnsafe(`
    TRUNCATE TABLE
      "AuditLog",
      "NotificationLog",
      "RoomChangeRequest",
      "Feedback",
      "AssignmentHistory",
      "RequestEvent",
      "Request",
      "Session",
      "StudentProfile",
      "User",
      "Room",
      "FloorGroup",
      "TimeSlotConfig",
      "Block"
    RESTART IDENTITY CASCADE
  `);
}

export async function createBlockAndRoom(
  prisma: PrismaClient,
  blockName = 'A',
  roomNumber = '101',
) {
  const block = await prisma.block.upsert({
    where: { name: blockName },
    create: { name: blockName },
    update: {},
  });
  const room = await prisma.room.upsert({
    where: { blockId_number: { blockId: block.id, number: roomNumber } },
    create: { blockId: block.id, number: roomNumber, floor: extractFloorFromRoom(roomNumber) },
    update: {},
  });
  return { block, room };
}

export async function createStudent(
  prisma: PrismaClient,
  opts: {
    name?: string;
    email: string;
    roomId?: string;
    profileStatus?: ProfileStatus;
    isActive?: boolean;
  },
) {
  const user = await prisma.user.create({
    data: {
      role: 'STUDENT',
      name: opts.name ?? 'Test Student',
      emailEnc: encrypt(opts.email),
      emailHash: blindIndex(opts.email),
      isActive: opts.isActive ?? true,
    },
  });

  if (opts.roomId) {
    await prisma.studentProfile.create({
      data: {
        userId: user.id,
        roomId: opts.roomId,
        status: opts.profileStatus ?? 'VERIFIED',
        source: 'MANUAL',
      },
    });
  }

  return user;
}

export async function createStaff(
  prisma: PrismaClient,
  opts: {
    role: Exclude<Role, 'STUDENT'>;
    username: string;
    password?: string;
    name?: string;
    blockId?: string;
    mustChangePassword?: boolean;
    isActive?: boolean;
  },
) {
  const password = opts.password ?? 'ValidStaffPass123!';
  return prisma.user.create({
    data: {
      role: opts.role,
      name: opts.name ?? opts.username,
      username: opts.username,
      passwordHash: await hashPassword(password),
      blockId: opts.blockId ?? null,
      mustChangePassword: opts.mustChangePassword ?? false,
      isActive: opts.isActive ?? true,
    },
  });
}

export async function authHeadersForUser(
  prisma: PrismaClient,
  userId: string,
): Promise<{ authorization: string; token: string; sessionId: string }> {
  const { token, sessionId } = await createSession(prisma, { userId });
  return {
    authorization: `Bearer ${token}`,
    token,
    sessionId,
  };
}
