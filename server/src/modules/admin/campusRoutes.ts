import type { FastifyInstance } from 'fastify';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { DIRECTOR_ROLES } from '../../guards/blockScope.js';
import { requireRole } from '../../guards/requireRole.js';
import { Errors } from '../../lib/errors.js';
import { cleanBlockName, cleanRoomNumber, newRoom, requireOpenBlock } from '../blocks/campus.js';
import { IMPORT_BODY_LIMIT } from './bulkImport.js';
import { DEFAULT_MAX_CAPACITY, extractFloorFromRoom, getFloorGroupRange } from '../requests/allocation.js';

const idParams = z.object({ id: z.string().uuid() });

const blockName = z
  .string()
  .max(40)
  .transform(cleanBlockName)
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9 &-]{0,19}$/, 'Block name: up to 20 letters or numbers'));

const roomNumber = z
  .string()
  .max(40)
  .transform(cleanRoomNumber)
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Room number: letters and numbers only'));

const campusBlockSchema = z.object({
  id: z.string(),
  name: z.string(),
  closedAt: z.date().nullable(),
  rooms: z.number().int(),
  students: z.number().int(),
  supervisors: z.number().int(),
  openRequests: z.number().int(),
  /** Never used: deleting it removes it for good. Otherwise it is closed and its history kept. */
  neverUsed: z.boolean(),
});

/** Room numbers for whole floors: floor 2 with 3 rooms is 201, 202, 203; the ground floor is G01... */
export function roomsForFloors(firstFloor: number, lastFloor: number, roomsPerFloor: number): string[] {
  const numbers: string[] = [];
  for (let floor = firstFloor; floor <= lastFloor; floor++) {
    for (let n = 1; n <= roomsPerFloor; n++) {
      numbers.push(`${floor === 0 ? 'G' : floor}${String(n).padStart(2, '0')}`);
    }
  }
  return numbers;
}

async function countsForBlocks(db: PrismaClient | Prisma.TransactionClient, blockId?: string) {
  const only = blockId ? Prisma.sql`WHERE b.id = ${blockId}` : Prisma.empty;
  return db.$queryRaw<
    {
      id: string;
      name: string;
      closedAt: Date | null;
      rooms: number;
      students: number;
      supervisors: number;
      openRequests: number;
      history: number;
    }[]
  >`
    SELECT b.id, b.name, b."closedAt",
      (SELECT count(*)::int FROM "Room" r WHERE r."blockId" = b.id) AS rooms,
      (SELECT count(*)::int FROM "StudentProfile" p
         JOIN "Room" r ON r.id = p."roomId" JOIN "User" u ON u.id = p."userId"
        WHERE r."blockId" = b.id AND u."isActive") AS students,
      (SELECT count(*)::int FROM "User" u
        WHERE u.role = 'SUPERVISOR' AND u."isActive"
          AND (u."blockId" = b.id OR EXISTS (
            SELECT 1 FROM "SupervisorBlock" s WHERE s."userId" = u.id AND s."blockId" = b.id))) AS supervisors,
      (SELECT count(*)::int FROM "Request" q LEFT JOIN "Room" r ON r.id = q."roomId"
        WHERE (q."blockId" = b.id OR r."blockId" = b.id)
          AND q.status IN ('PENDING', 'ASSIGNED', 'CLEANING_PENDING')) AS "openRequests",
      (SELECT count(*)::int FROM "Request" q LEFT JOIN "Room" r ON r.id = q."roomId"
        WHERE q."blockId" = b.id OR r."blockId" = b.id)
      + (SELECT count(*)::int FROM "StudentProfile" p JOIN "Room" r ON r.id = p."roomId" WHERE r."blockId" = b.id)
      + (SELECT count(*)::int FROM "RoomChangeRequest" c JOIN "Room" r ON r.id = c."requestedRoomId" WHERE r."blockId" = b.id)
      + (SELECT count(*)::int FROM "User" u WHERE u."blockId" = b.id AND u.role <> 'SUPERVISOR') AS history
    FROM "Block" b ${only}
    ORDER BY b.name`;
}

const isDuplicate = (err: unknown) =>
  err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';

/** Campus setup: the Superadmin adds, renames, closes and deletes hostel blocks and their rooms. */
export function registerCampusRoutes(app: FastifyInstance, prisma: PrismaClient): void {
  const typedApp = app.withTypeProvider<ZodTypeProvider>();

  async function nameIsTaken(name: string, exceptId?: string) {
    const found = await prisma.block.findFirst({
      where: {
        name: { in: [name, `${name}-BLOCK`, `${name} BLOCK`], mode: 'insensitive' },
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { closedAt: true },
    });
    if (!found) return;
    throw found.closedAt
      ? Errors.conflict('BLOCK_EXISTS_CLOSED', `Block ${name} already exists but is closed. Reopen it instead.`)
      : Errors.conflict('BLOCK_EXISTS', `Block ${name} already exists`);
  }

  typedApp.get(
    '/superadmin/campus',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Every block (open and closed) with its counts, and students with no room',
        response: {
          200: z.object({ blocks: z.array(campusBlockSchema), studentsWithoutRoom: z.number().int() }),
        },
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const [rows, studentsWithoutRoom] = await Promise.all([
        countsForBlocks(prisma),
        prisma.user.count({ where: { role: 'STUDENT', isActive: true, profile: null } }),
      ]);
      return {
        blocks: rows.map(({ history, ...b }) => ({ ...b, neverUsed: history === 0 })),
        studentsWithoutRoom,
      };
    },
  );

  typedApp.post(
    '/superadmin/blocks',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Add a block, optionally with its floors of rooms and a supervisor',
        body: z.object({
          name: blockName,
          floors: z
            .object({
              first: z.number().int().min(0).max(30),
              last: z.number().int().min(0).max(30),
              roomsPerFloor: z.number().int().min(1).max(99),
            })
            .refine((f) => f.first <= f.last, 'The first floor cannot be above the last floor')
            .optional(),
          supervisorId: z.string().uuid().optional(),
        }),
        response: { 201: z.object({ id: z.string(), name: z.string(), rooms: z.number().int() }) },
      },
    },
    async (request, reply) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { name, floors, supervisorId } = request.body;
      await nameIsTaken(name);
      const numbers = floors ? roomsForFloors(floors.first, floors.last, floors.roomsPerFloor) : [];

      try {
        const block = await prisma.$transaction(async (tx) => {
          const created = await tx.block.create({ data: { name }, select: { id: true, name: true } });
          if (numbers.length) {
            await tx.room.createMany({ data: numbers.map((n) => newRoom(created.id, n)) });
          }
          if (supervisorId) {
            const sup = await tx.user.findFirst({
              where: { id: supervisorId, role: 'SUPERVISOR' },
              select: { id: true, blockId: true },
            });
            if (!sup) throw Errors.badRequest('INVALID_SUPERVISOR', 'Supervisor not found');
            await tx.supervisorBlock.create({ data: { userId: sup.id, blockId: created.id } });
            if (!sup.blockId) {
              await tx.user.update({ where: { id: sup.id }, data: { blockId: created.id } });
            }
          }
          await tx.auditLog.create({
            data: {
              actorId: session.userId,
              action: 'BLOCK_CREATE',
              target: created.id,
              meta: { name, rooms: numbers.length },
            },
          });
          return created;
        });
        return reply.status(201).send({ ...block, rooms: numbers.length });
      } catch (err) {
        if (isDuplicate(err)) throw Errors.conflict('BLOCK_EXISTS', `Block ${name} already exists`);
        throw err;
      }
    },
  );

  typedApp.patch(
    '/superadmin/blocks/:id',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Rename a block',
        params: idParams,
        body: z.object({ name: blockName }),
        response: { 200: z.object({ id: z.string(), name: z.string() }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { name } = request.body;
      const before = await prisma.block.findUnique({ where: { id: request.params.id } });
      if (!before) throw Errors.notFound('Block not found');
      await nameIsTaken(name, before.id);
      try {
        const [block] = await prisma.$transaction([
          prisma.block.update({ where: { id: before.id }, data: { name }, select: { id: true, name: true } }),
          prisma.auditLog.create({
            data: {
              actorId: session.userId,
              action: 'BLOCK_RENAME',
              target: before.id,
              meta: { name, from: before.name },
            },
          }),
        ]);
        return block;
      } catch (err) {
        if (isDuplicate(err)) throw Errors.conflict('BLOCK_EXISTS', `Block ${name} already exists`);
        throw err;
      }
    },
  );

  typedApp.delete(
    '/superadmin/blocks/:id',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Delete a never-used block, or close one that has history. Refused while it has students or open requests.',
        params: idParams,
        response: { 200: z.object({ outcome: z.enum(['deleted', 'closed']) }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { id } = request.params;

      const outcome = await prisma.$transaction(async (tx) => {
        // Nobody can book in, or be moved into, the block while we look at it.
        await tx.$queryRaw`SELECT id FROM "Block" WHERE id = ${id} FOR UPDATE`;
        const [block] = await countsForBlocks(tx, id);
        if (!block) throw Errors.notFound('Block not found');
        if (block.closedAt) throw Errors.conflict('BLOCK_CLOSED', 'This block is already closed');
        if (block.students > 0 || block.openRequests > 0) {
          throw Errors.conflict('BLOCK_IN_USE', 'Move the students and finish the open requests first', {
            students: block.students,
            openRequests: block.openRequests,
          });
        }

        // Its supervisors keep their accounts and their other blocks.
        await tx.supervisorBlock.deleteMany({ where: { blockId: id } });
        const supervisors = await tx.user.findMany({
          where: { role: 'SUPERVISOR', blockId: id },
          select: { id: true, supervisorBlocks: { select: { blockId: true }, take: 1 } },
        });
        for (const s of supervisors) {
          await tx.user.update({
            where: { id: s.id },
            data: { blockId: s.supervisorBlocks[0]?.blockId ?? null },
          });
        }

        const result = block.history === 0 ? ('deleted' as const) : ('closed' as const);
        if (result === 'deleted') {
          await tx.room.deleteMany({ where: { blockId: id } });
          await tx.floorGroup.deleteMany({ where: { blockId: id } });
          await tx.block.delete({ where: { id } });
        } else {
          await tx.block.update({ where: { id }, data: { closedAt: new Date() } });
        }
        await tx.auditLog.create({
          data: {
            actorId: session.userId,
            action: result === 'deleted' ? 'BLOCK_DELETE' : 'BLOCK_CLOSE',
            target: id,
            meta: { name: block.name },
          },
        });
        return result;
      });

      return { outcome };
    },
  );

  typedApp.post(
    '/superadmin/blocks/:id/reopen',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Reopen a closed block',
        params: idParams,
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const block = await prisma.block.findUnique({ where: { id: request.params.id } });
      if (!block) throw Errors.notFound('Block not found');
      if (block.closedAt) {
        await prisma.$transaction([
          prisma.block.update({ where: { id: block.id }, data: { closedAt: null } }),
          prisma.auditLog.create({
            data: { actorId: session.userId, action: 'BLOCK_REOPEN', target: block.id, meta: { name: block.name } },
          }),
        ]);
      }
      return { ok: true as const };
    },
  );

  // ---------- Rooms ----------

  typedApp.get(
    '/superadmin/blocks/:id/rooms',
    {
      schema: {
        tags: ['Superadmin'],
        summary: "A block's rooms with how many students live in each, and its booking limits by floor",
        params: idParams,
        response: {
          200: z.object({
            rooms: z.array(
              z.object({
                id: z.string(),
                number: z.string(),
                floor: z.number().int(),
                students: z.number().int(),
                /** Has a student or past requests, so it can't be deleted. */
                used: z.boolean(),
              }),
            ),
            limits: z.array(
              z.object({
                name: z.string(),
                minFloor: z.number().int(),
                maxFloor: z.number().int(),
                maxCapacity: z.number().int(),
              }),
            ),
          }),
        },
      },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const block = await prisma.block.findUnique({
        where: { id: request.params.id },
        select: { id: true, floorGroups: { where: { isActive: true }, orderBy: { minFloor: 'asc' } } },
      });
      if (!block) throw Errors.notFound('Block not found');
      const rows = await prisma.room.findMany({
        where: { blockId: block.id },
        select: {
          id: true,
          number: true,
          profiles: { select: { user: { select: { isActive: true } } } },
          _count: { select: { requests: true, roomChangeRequests: true } },
        },
      });
      const rooms = rows
        .map((r) => ({
          id: r.id,
          number: r.number,
          floor: extractFloorFromRoom(r.number),
          students: r.profiles.filter((p) => p.user.isActive).length,
          used: r.profiles.length + r._count.requests + r._count.roomChangeRequests > 0,
        }))
        .sort((a, b) => a.floor - b.floor || a.number.localeCompare(b.number, 'en', { numeric: true }));

      // Saved limits, plus the default for floors nobody has booked on yet.
      const limits = block.floorGroups.map(({ name, minFloor, maxFloor, maxCapacity }) => ({
        name,
        minFloor,
        maxFloor,
        maxCapacity,
      }));
      for (const floor of new Set(rooms.map((r) => r.floor))) {
        if (limits.some((l) => l.minFloor <= floor && l.maxFloor >= floor)) continue;
        limits.push({ ...getFloorGroupRange(floor), maxCapacity: DEFAULT_MAX_CAPACITY });
      }
      limits.sort((a, b) => a.minFloor - b.minFloor);
      return { rooms, limits };
    },
  );

  typedApp.post(
    '/superadmin/blocks/:id/rooms',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Add rooms to a block. Rooms it already has are left alone.',
        params: idParams,
        body: z.object({ numbers: z.array(roomNumber).min(1).max(3000) }),
        response: { 200: z.object({ created: z.number().int(), skipped: z.number().int() }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const numbers = [...new Set(request.body.numbers)];
      return prisma.$transaction(async (tx) => {
        await requireOpenBlock(tx, request.params.id);
        const { count } = await tx.room.createMany({
          data: numbers.map((n) => newRoom(request.params.id, n)),
          skipDuplicates: true,
        });
        if (count) {
          await tx.auditLog.create({
            data: {
              actorId: session.userId,
              action: 'ROOMS_ADD',
              target: request.params.id,
              meta: { count },
            },
          });
        }
        return { created: count, skipped: request.body.numbers.length - count };
      });
    },
  );

  typedApp.delete(
    '/superadmin/rooms/:id',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Delete a room nobody lives in and nobody has booked for',
        params: idParams,
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      await prisma.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Room" WHERE id = ${request.params.id} FOR UPDATE`;
        const room = await tx.room.findUnique({
          where: { id: request.params.id },
          include: {
            block: { select: { id: true, name: true } },
            _count: { select: { profiles: true, requests: true, roomChangeRequests: true } },
          },
        });
        if (!room) throw Errors.notFound('Room not found');
        if (room._count.profiles + room._count.requests + room._count.roomChangeRequests > 0) {
          throw Errors.conflict('ROOM_IN_USE', 'This room has a student or past requests, so it has to stay');
        }
        await tx.room.delete({ where: { id: room.id } });
        await tx.auditLog.create({
          data: {
            actorId: session.userId,
            action: 'ROOM_DELETE',
            target: room.block.id,
            meta: { room: room.number, name: room.block.name },
          },
        });
      });
      return { ok: true as const };
    },
  );

  typedApp.post(
    '/superadmin/rooms/import',
    {
      bodyLimit: IMPORT_BODY_LIMIT,
      schema: {
        tags: ['Superadmin'],
        summary: 'Add rooms from a file. New blocks are added only when asked. Says which rows failed and why.',
        body: z.object({
          rows: z.array(z.object({ block: z.string().default(''), number: z.string().default('') })).min(1).max(5000),
          addBlocks: z.boolean().default(false),
        }),
        response: {
          200: z.object({
            created: z.number().int(),
            skipped: z.number().int(),
            failed: z.array(z.object({ row: z.number().int(), reason: z.string() })),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      if (request.body.addBlocks) {
        const taken = new Set((await prisma.block.findMany({ select: { name: true } })).map((b) => cleanBlockName(b.name)));
        const names = new Set(request.body.rows.map((r) => blockName.safeParse(r.block)).flatMap((r) => (r.success ? [r.data] : [])));
        const added = [...names].filter((name) => !taken.has(name));
        await prisma.block.createMany({ data: added.map((name) => ({ name })), skipDuplicates: true });
        for (const name of added) {
          const { id } = await prisma.block.findUniqueOrThrow({ where: { name }, select: { id: true } });
          await prisma.auditLog.create({ data: { actorId: session.userId, action: 'BLOCK_CREATE', target: id, meta: { name, rooms: 0 } } });
        }
      }
      const blocks = await prisma.block.findMany({ where: { closedAt: null }, select: { id: true, name: true } });
      const byName = new Map(blocks.map((b) => [cleanBlockName(b.name), b.id]));
      const failed: { row: number; reason: string }[] = [];
      const rooms: ReturnType<typeof newRoom>[] = [];

      request.body.rows.forEach((raw, i) => {
        const name = cleanBlockName(raw.block);
        const number = roomNumber.safeParse(raw.number);
        const blockId = byName.get(name);
        if (!name) failed.push({ row: i + 1, reason: 'Missing block' });
        else if (!blockId) failed.push({ row: i + 1, reason: `There is no open block ${name}` });
        else if (!number.success) failed.push({ row: i + 1, reason: 'Missing or invalid room number' });
        else rooms.push(newRoom(blockId, number.data));
      });

      const { count } = await prisma.room.createMany({ data: rooms, skipDuplicates: true });
      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: 'ROOMS_IMPORT',
          meta: { total: request.body.rows.length, created: count, failedCount: failed.length },
        },
      });
      return { created: count, skipped: rooms.length - count, failed };
    },
  );
}
