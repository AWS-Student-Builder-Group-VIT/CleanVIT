import type { PrismaClient } from '@prisma/client';
import { blindIndex, encrypt } from '../../lib/crypto.js';
import { blockNameProblem, cleanBlockName, cleanRoomNumber, createBlock, floorFinder, requireBed, roomChecker } from '../blocks/campus.js';
import { nameProblem, regNoProblem } from '../../lib/limits.js';

export interface RoomImportRow {
  block: string;
  number: string;
}

export interface StudentImportRow {
  regNo: string;
  email: string;
  name: string;
  block: string;
  room: string;
}

export interface ImportResult {
  created: number;
  updated: number;
  skipped: number;
}

export async function importRooms(
  prisma: PrismaClient,
  rows: RoomImportRow[],
  actorId: string | null,
): Promise<ImportResult> {
  let created = 0;
  let skipped = 0;

  const blockCache = new Map<string, { id: string; problem: (number: string) => string | null; floorOf: (number: string) => number }>();

  for (const row of rows) {
    const blockName = cleanBlockName(row.block);
    const roomNumber = cleanRoomNumber(row.number);
    if (!blockName || !roomNumber) {
      skipped++;
      continue;
    }

    let known = blockCache.get(blockName);
    if (!known) {
      const block =
        (await prisma.block.findUnique({ where: { name: blockName }, select: { id: true } })) ??
        (blockNameProblem(blockName) ? null : await prisma.$transaction((tx) => createBlock(tx, blockName)));
      if (!block) {
        skipped++;
        continue;
      }
      const rooms = await prisma.room.findMany({ where: { blockId: block.id }, select: { number: true, floor: true } });
      known = { id: block.id, problem: roomChecker(blockName, rooms), floorOf: floorFinder(rooms) };
      blockCache.set(blockName, known);
    }
    const blockId = known.id;
    if (known.problem(roomNumber)) {
      skipped++;
      continue;
    }

    const existing = await prisma.room.findUnique({
      where: { blockId_number: { blockId, number: roomNumber } },
      select: { id: true },
    });

    if (existing) {
      skipped++;
    } else {
      await prisma.room.create({
        data: { blockId, number: roomNumber, floor: known.floorOf(roomNumber) },
      });
      created++;
    }
  }

  await prisma.auditLog.create({
    data: {
      actorId,
      action: 'ROOMS_IMPORT',
      meta: { total: rows.length, created, updated: 0, skipped },
    },
  });

  return { created, updated: 0, skipped };
}

export async function importStudents(
  prisma: PrismaClient,
  rows: StudentImportRow[],
  actorId: string | null,
): Promise<ImportResult> {
  let created = 0;
  let updated = 0;
  let skipped = 0;

  for (const row of rows) {
    const email = row.email.trim().toLowerCase();
    const regNo = row.regNo.trim().toUpperCase();
    const name = row.name.trim();
    const blockName = row.block.trim();
    const roomNumber = row.room.trim();

    if (!email || !regNo || !name || !blockName || !roomNumber) {
      skipped++;
      continue;
    }

    const room = await prisma.room.findFirst({
      where: {
        number: roomNumber,
        block: { name: blockName },
      },
      select: { id: true },
    });

    if (!room) {
      skipped++;
      continue;
    }

    const emailHash = blindIndex(email);
    const regNoHash = blindIndex(regNo);

    try {
      const existing = await prisma.user.findUnique({
        where: { emailHash },
        include: { profile: true },
      });

      if (
        (existing?.name !== name && nameProblem(name)) ||
        (existing?.profile?.regNoHash !== regNoHash && regNoProblem(regNo))
      ) {
        skipped++;
      } else if (!existing) {
        await prisma.$transaction(async (tx) => {
          await requireBed(tx, room.id);
          const user = await tx.user.create({
            data: {
              role: 'STUDENT',
              name,
              emailEnc: encrypt(email),
              emailHash,
            },
          });
          await tx.studentProfile.create({
            data: {
              userId: user.id,
              regNoEnc: encrypt(regNo),
              regNoHash,
              roomId: room.id,
              status: 'VERIFIED',
              source: 'CSV',
              decidedBy: actorId,
            },
          });
        });
        created++;
      } else if (existing.role !== 'STUDENT') {
        skipped++;
      } else {
        const needsUpdate =
          existing.name !== name ||
          !existing.profile ||
          existing.profile.roomId !== room.id ||
          existing.profile.regNoHash !== regNoHash ||
          existing.profile.status !== 'VERIFIED';

        if (!needsUpdate) {
          skipped++;
        } else {
          await prisma.$transaction(async (tx) => {
            if (existing.isActive && existing.profile?.roomId !== room.id) await requireBed(tx, room.id, existing.id);
            await tx.user.update({
              where: { id: existing.id },
              data: { name },
            });
            await tx.studentProfile.upsert({
              where: { userId: existing.id },
              create: {
                userId: existing.id,
                regNoEnc: encrypt(regNo),
                regNoHash,
                roomId: room.id,
                status: 'VERIFIED',
                source: 'CSV',
                decidedBy: actorId,
              },
              update: {
                regNoEnc: encrypt(regNo),
                regNoHash,
                roomId: room.id,
                status: 'VERIFIED',
                source: 'CSV',
                decidedBy: actorId,
              },
            });
          });
          updated++;
        }
      }
    } catch {
      skipped++;
    }
  }

  await prisma.auditLog.create({
    data: {
      actorId,
      action: 'STUDENTS_IMPORT',
      meta: { total: rows.length, created, updated, skipped },
    },
  });

  return { created, updated, skipped };
}
