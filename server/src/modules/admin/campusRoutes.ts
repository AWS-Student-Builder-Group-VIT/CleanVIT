import type { FastifyInstance } from 'fastify';
import { Prisma, type PrismaClient } from '@prisma/client';
import type { ZodTypeProvider } from 'fastify-type-provider-zod';
import { z } from 'zod';
import { DIRECTOR_ROLES } from '../../guards/blockScope.js';
import { requireRole } from '../../guards/requireRole.js';
import { Errors } from '../../lib/errors.js';
import { check, empIdProblem, nameProblem } from '../../lib/limits.js';
import { revokeAllUserSessions } from '../../lib/session.js';
import {
  blockNameProblem,
  cleanBlockName,
  cleanRoomNumber,
  createBlock,
  floorFinder,
  lockOpenBlock,
  MAX_BEDS,
  MAX_FLOOR,
  oldBlockName,
  parseFloor,
  requireOpenBlock,
  roomChecker,
  roomNumberProblem,
  type SavedRoom,
} from '../blocks/campus.js';
import { IMPORT_BODY_LIMIT } from './bulkImport.js';
import {
  DEFAULT_MAX_CAPACITY,
  defaultFloorGroup,
  extractFloorFromRoom,
  floorGroupName,
  floorLabel,
  groupFor,
  regroupOpenRequests,
} from '../requests/allocation.js';

const idParams = z.object({ id: z.string().uuid() });

const blockName = z
  .string()
  .max(40)
  .transform(cleanBlockName)
  .superRefine((name, ctx) => {
    const message = blockNameProblem(name);
    if (message) ctx.addIssue({ code: 'custom', message });
  });

const roomNumber = z
  .string()
  .max(40)
  .transform(cleanRoomNumber)
  .pipe(z.string().regex(/^[A-Z0-9][A-Z0-9-]{0,19}$/, 'Room number: letters and numbers only'));

const beds = z.number().int().min(1).max(MAX_BEDS);
const floorNumber = z.number().int().min(0).max(MAX_FLOOR);
const MAX_TYPE = 30;
const roomType = z.string().trim().min(1).max(MAX_TYPE);
const MAX_ROOMS = 3000;

const campusBlockSchema = z.object({
  id: z.string(),
  name: z.string(),
  closedAt: z.date().nullable(),
  /** What its supervisor signs in with from the block's button. */
  supervisorUsername: z.string().nullable(),
  rooms: z.number().int(),
  /** Rooms nobody has filled the beds in for yet: they have no limit. */
  roomsWithoutBeds: z.number().int(),
  /** Rooms with more students than beds. */
  overfullRooms: z.number().int(),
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
      supervisorUsername: string | null;
      rooms: number;
      roomsWithoutBeds: number;
      overfullRooms: number;
      students: number;
      supervisors: number;
      openRequests: number;
      history: number;
    }[]
  >`
    WITH per_room AS (
      SELECT r.id, r."blockId", r.beds, count(p."userId")::int AS profiles,
        count(u.id) FILTER (WHERE u."isActive")::int AS students
      FROM "Room" r
      LEFT JOIN "StudentProfile" p ON p."roomId" = r.id
      LEFT JOIN "User" u ON u.id = p."userId"
      GROUP BY r.id
    ), rooms AS (
      SELECT "blockId", count(*)::int AS rooms,
        (count(*) FILTER (WHERE beds IS NULL))::int AS "roomsWithoutBeds",
        (count(*) FILTER (WHERE beds < students))::int AS "overfullRooms",
        sum(students)::int AS students, sum(profiles)::int AS profiles
      FROM per_room GROUP BY "blockId"
    ), request_blocks AS (
      SELECT q.id, q.status, q."blockId" FROM "Request" q WHERE q."blockId" IS NOT NULL
      UNION
      SELECT q.id, q.status, r."blockId" FROM "Request" q JOIN "Room" r ON r.id = q."roomId"
    ), requests AS (
      SELECT "blockId", count(*)::int AS total,
        (count(*) FILTER (WHERE status IN ('PENDING', 'ASSIGNED', 'CLEANING_PENDING')))::int AS open
      FROM request_blocks GROUP BY "blockId"
    ), moves AS (
      SELECT r."blockId", count(*)::int AS total
      FROM "RoomChangeRequest" c JOIN "Room" r ON r.id = c."requestedRoomId" GROUP BY r."blockId"
    ), people AS (
      SELECT "blockId", count(*)::int AS total FROM "User"
      WHERE "blockId" IS NOT NULL AND role <> 'SUPERVISOR' GROUP BY "blockId"
    )
    SELECT b.id, b.name, b."closedAt", b."supervisorUsername",
      COALESCE(rooms.rooms, 0) AS rooms,
      COALESCE(rooms."roomsWithoutBeds", 0) AS "roomsWithoutBeds",
      COALESCE(rooms."overfullRooms", 0) AS "overfullRooms",
      COALESCE(rooms.students, 0) AS students,
      (SELECT count(*)::int FROM "User" u
        WHERE u.role = 'SUPERVISOR' AND u."isActive"
          AND (u."blockId" = b.id OR EXISTS (
            SELECT 1 FROM "SupervisorBlock" s WHERE s."userId" = u.id AND s."blockId" = b.id))) AS supervisors,
      COALESCE(requests.open, 0) AS "openRequests",
      COALESCE(requests.total, 0) + COALESCE(rooms.profiles, 0) + COALESCE(moves.total, 0) + COALESCE(people.total, 0) AS history
    FROM "Block" b
    LEFT JOIN rooms ON rooms."blockId" = b.id
    LEFT JOIN requests ON requests."blockId" = b.id
    LEFT JOIN moves ON moves."blockId" = b.id
    LEFT JOIN people ON people."blockId" = b.id
    ${only}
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
    if (found) {
      throw found.closedAt
        ? Errors.conflict('BLOCK_EXISTS_CLOSED', `Block ${name} already exists but is closed. Reopen it instead.`)
        : Errors.conflict('BLOCK_EXISTS', `Block ${name} already exists`);
    }
    // An open block still called just "A" would be the same building as MH A or LH A.
    const old = oldBlockName(name);
    const twin = await prisma.block.findFirst({
      where: {
        name: { in: [old, `${old}-BLOCK`, `${old} BLOCK`], mode: 'insensitive' },
        closedAt: null,
        ...(exceptId ? { id: { not: exceptId } } : {}),
      },
      select: { id: true },
    });
    if (twin) throw Errors.conflict('BLOCK_NEEDS_HOSTEL', `Block ${old} does not say MH or LH yet. Rename it first.`);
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
              first: floorNumber,
              last: floorNumber,
              roomsPerFloor: z.number().int().min(1).max(99),
              /** 101 is on the ground floor here, 201 on the first and so on. */
              groundIs1: z.boolean().default(false),
            })
            .refine((f) => f.first <= f.last, 'The first floor cannot be above the last floor')
            .refine((f) => (f.last - f.first + 1) * f.roomsPerFloor <= MAX_ROOMS, `A block can have at most ${MAX_ROOMS} rooms`)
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
          const created = await createBlock(tx, name);
          if (numbers.length) {
            await tx.room.createMany({
              data: numbers.map((number) => ({
                blockId: created.id,
                number,
                floor: Math.max(0, extractFloorFromRoom(number) - (floors?.groundIs1 ? 1 : 0)),
              })),
            });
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
                type: z.string().nullable(),
                beds: z.number().int().nullable(),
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
          floor: true,
          type: true,
          beds: true,
          profiles: { select: { user: { select: { isActive: true } } } },
          _count: { select: { requests: true, roomChangeRequests: true } },
        },
      });
      const rooms = rows
        .map((r) => ({
          id: r.id,
          number: r.number,
          floor: r.floor,
          type: r.type,
          beds: r.beds,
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
        if (groupFor(limits, floor)) continue;
        limits.push({ ...defaultFloorGroup(limits, floor), maxCapacity: DEFAULT_MAX_CAPACITY });
      }
      limits.sort((a, b) => a.minFloor - b.minFloor);
      return { rooms, limits };
    },
  );

  typedApp.put(
    '/superadmin/blocks/:id/layout',
    {
      schema: {
        tags: ['Superadmin'],
        summary:
          'Set the floor, beds or type of these rooms. Rooms the block does not have are refused, unless addRooms says to add them. Nobody is moved out if a room has more students than beds.',
        params: idParams,
        body: z
          .object({
            numbers: z.array(roomNumber).min(1).max(MAX_ROOMS),
            floor: floorNumber.optional(),
            beds: beds.nullable().optional(),
            type: roomType.nullable().optional(),
            addRooms: z.boolean().default(false),
          })
          .refine((b) => b.addRooms || b.floor !== undefined || b.beds !== undefined || b.type !== undefined, 'Nothing to change'),
        response: { 200: z.object({ created: z.number().int(), updated: z.number().int() }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { id } = request.params;
      const { floor, beds, type, addRooms } = request.body;
      const numbers = [...new Set(request.body.numbers)];
      return prisma.$transaction(async (tx) => {
        await lockOpenBlock(tx, id);
        const block = await tx.block.findUniqueOrThrow({
          where: { id },
          select: { name: true, rooms: { select: { number: true, floor: true } } },
        });
        const name = cleanBlockName(block.name);
        const saved = new Set(block.rooms.map((r) => r.number));
        const missing = numbers.filter((n) => !saved.has(n));
        const problem = roomChecker(name, block.rooms);
        const impossible = missing.map(addRooms ? roomNumberProblem : problem).filter((reason) => reason !== null);
        const notYet = addRooms ? [] : missing.filter((n) => !problem(n)).map((n) => `Block ${name} has no room ${n}`);
        const wrong = [...impossible, ...notYet];
        if (wrong.length) {
          throw Errors.badRequest('ROOM_OUT_OF_RANGE', wrong.length === 1 ? wrong[0]! : `${wrong[0]} (and ${wrong.length - 1} more that do not exist)`);
        }

        const change = { floor, beds, type };
        const log = (action: string, count: number) =>
          tx.auditLog.create({ data: { actorId: session.userId, action, target: id, meta: { count, ...change } } });
        let updated = 0;
        if (missing.length < numbers.length && Object.values(change).some((v) => v !== undefined)) {
          updated = (await tx.room.updateMany({ where: { blockId: id, number: { in: numbers } }, data: change })).count;
          await log('ROOMS_LAYOUT', updated);
        }
        if (missing.length) {
          const floorOf = floorFinder(block.rooms);
          await tx.room.createMany({
            data: missing.map((number) => ({ blockId: id, number, beds, type, floor: floor ?? floorOf(number) })),
          });
          await log('ROOMS_ADD', missing.length);
        }
        if (floor !== undefined) await regroupOpenRequests(tx, id);
        return { created: missing.length, updated };
      });
    },
  );

  typedApp.put(
    '/superadmin/blocks/:id/ground-floor',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Say which floor 101 is on, ground (0) or first (1). Every other floor of the block follows. G rooms stay on the ground floor.',
        params: idParams,
        body: z.object({ floorOf101: z.union([z.literal(0), z.literal(1)]) }),
        response: { 200: z.object({ updated: z.number().int() }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { id } = request.params;
      const down = 1 - request.body.floorOf101;
      return prisma.$transaction(async (tx) => {
        await lockOpenBlock(tx, id);
        const moved = new Map<number, string[]>();
        for (const r of await tx.room.findMany({ where: { blockId: id }, select: { id: true, number: true, floor: true } })) {
          const floor = Math.max(0, extractFloorFromRoom(r.number) - down);
          if (floor !== r.floor) moved.set(floor, [...(moved.get(floor) ?? []), r.id]);
        }
        let updated = 0;
        for (const [floor, ids] of moved) {
          updated += (await tx.room.updateMany({ where: { id: { in: ids } }, data: { floor } })).count;
        }
        if (updated) {
          await regroupOpenRequests(tx, id);
          await tx.auditLog.create({ data: { actorId: session.userId, action: 'ROOMS_LAYOUT', target: id, meta: { count: updated, ...request.body } } });
        }
        return { updated };
      });
    },
  );

  typedApp.put(
    '/superadmin/blocks/:id/floor-groups',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Replace the block\'s booking groups: which floors share booking places, and how many each slot has',
        params: idParams,
        body: z.object({
          groups: z
            .array(z.object({ minFloor: floorNumber, maxFloor: floorNumber, maxCapacity: z.number().int().min(1).max(100) }))
            .min(1)
            .max(MAX_FLOOR + 1),
        }),
        response: { 200: z.object({ ok: z.literal(true) }) },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { id } = request.params;
      const groups = [...request.body.groups].sort((a, b) => a.minFloor - b.minFloor);
      groups.forEach((g, i) => {
        if (g.minFloor > g.maxFloor) throw Errors.badRequest('INVALID_FLOOR_RANGE', 'The first floor of a group cannot be above its last');
        if (i && groups[i - 1]!.maxFloor >= g.minFloor) {
          throw Errors.badRequest('INVALID_FLOOR_RANGE', `${floorLabel(g.minFloor)} is in two groups`);
        }
      });
      await prisma.$transaction(async (tx) => {
        await lockOpenBlock(tx, id);
        const floors = await tx.room.findMany({ where: { blockId: id }, distinct: ['floor'], select: { floor: true }, orderBy: { floor: 'asc' } });
        const left = floors.find((r) => !groupFor(groups, r.floor));
        if (left) throw Errors.badRequest('FLOOR_NOT_COVERED', `${floorLabel(left.floor)} has rooms but is in no group`);
        await tx.floorGroup.updateMany({ where: { blockId: id }, data: { isActive: false } });
        for (const g of groups) {
          const data = { name: floorGroupName(g.minFloor, g.maxFloor), maxCapacity: g.maxCapacity, isActive: true };
          await tx.floorGroup.upsert({
            where: { blockId_minFloor_maxFloor: { blockId: id, minFloor: g.minFloor, maxFloor: g.maxFloor } },
            update: data,
            create: { ...data, blockId: id, minFloor: g.minFloor, maxFloor: g.maxFloor },
          });
        }
        await regroupOpenRequests(tx, id);
        await tx.auditLog.create({ data: { actorId: session.userId, action: 'UPSERT_FLOOR_GROUP', target: id, meta: { groups } } });
      });
      return { ok: true as const };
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

  // ---------- Cleaning staff: a list supervisors pick from. They have no sign-in. ----------

  const staffSchema = z.object({
    id: z.string(),
    name: z.string(),
    /** Kept as the username, which is already unique across staff. */
    empId: z.string().nullable(),
    /** Null: they work in every block. */
    blockId: z.string().nullable(),
    blockName: z.string().nullable(),
    /** The floors they usually work on, or null. Supervisors see them first for those floors, but can pick anyone. */
    minFloor: z.number().int().nullable(),
    maxFloor: z.number().int().nullable(),
    isActive: z.boolean(),
  });
  const staffFloors = z
    .object({ minFloor: floorNumber, maxFloor: floorNumber })
    .refine((f) => f.minFloor <= f.maxFloor, 'The lowest floor comes first')
    .nullable()
    .optional();
  /** Undefined leaves the floors as they are, null clears them. */
  const floorData = (floors: { minFloor: number; maxFloor: number } | null | undefined) => (floors === null ? { minFloor: null, maxFloor: null } : (floors ?? {}));
  const staffSelect = { id: true, name: true, username: true, blockId: true, minFloor: true, maxFloor: true, isActive: true, block: { select: { name: true } } } as const;
  const toStaff = ({ username, block, ...u }: Prisma.UserGetPayload<{ select: typeof staffSelect }>) => ({
    ...u,
    empId: username,
    blockName: block?.name ?? null,
  });
  const staffDuplicate = (err: unknown) =>
    isDuplicate(err) ? Errors.conflict('EMP_ID_EXISTS', 'Someone already has this employee ID') : err;

  async function empIdFree(tx: Prisma.TransactionClient, empId: string, exceptId?: string) {
    const taken = await tx.user.findFirst({
      where: { username: { equals: empId, mode: 'insensitive' }, ...(exceptId ? { id: { not: exceptId } } : {}) },
      select: { id: true },
    });
    if (taken) throw Errors.conflict('EMP_ID_EXISTS', 'Someone already has this employee ID');
  }

  typedApp.get(
    '/superadmin/staff',
    {
      schema: { tags: ['Superadmin'], summary: 'Everyone on the cleaning staff list', response: { 200: z.object({ items: z.array(staffSchema) }) } },
    },
    async (request) => {
      requireRole(request, ...DIRECTOR_ROLES);
      const rows = await prisma.user.findMany({ where: { role: 'CLEANER' }, select: staffSelect, orderBy: { name: 'asc' } });
      return { items: rows.map(toStaff) };
    },
  );

  typedApp.post(
    '/superadmin/staff',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Add someone to the cleaning staff list',
        body: z.object({ name: z.string().trim(), empId: z.string().trim().toUpperCase(), blockId: z.string().uuid().nullable(), floors: staffFloors }),
        response: { 201: staffSchema },
      },
    },
    async (request, reply) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { name, empId, blockId, floors } = request.body;
      if (nameProblem(name)) throw Errors.badRequest('INVALID_VALUE', nameProblem(name)!);
      if (empIdProblem(empId)) throw Errors.badRequest('INVALID_VALUE', empIdProblem(empId)!);
      const made = await prisma
        .$transaction(async (tx) => {
          if (blockId) await requireOpenBlock(tx, blockId);
          await empIdFree(tx, empId);
          const user = await tx.user.create({ data: { role: 'CLEANER', name, username: empId, blockId, ...floorData(floors) }, select: staffSelect });
          await tx.auditLog.create({ data: { actorId: session.userId, action: 'STAFF_CREATE', target: user.id, meta: { name } } });
          return user;
        })
        .catch((err: unknown) => {
          throw staffDuplicate(err);
        });
      return reply.status(201).send(toStaff(made));
    },
  );

  typedApp.patch(
    '/superadmin/staff/:id',
    {
      schema: {
        tags: ['Superadmin'],
        summary: 'Change someone on the cleaning staff list, or turn them off. Past requests keep the name they were assigned with.',
        params: idParams,
        body: z.object({
          name: z.string().trim().min(1).optional(),
          empId: z.string().trim().min(1).toUpperCase().optional(),
          blockId: z.string().uuid().nullable().optional(),
          floors: staffFloors,
          isActive: z.boolean().optional(),
        }),
        response: { 200: staffSchema },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { name, empId, blockId, floors, isActive } = request.body;
      const saved = await prisma.user.findFirst({ where: { id: request.params.id, role: 'CLEANER' }, select: staffSelect });
      if (!saved) throw Errors.notFound('This person is not on the staff list');
      const newEmpId = empId === saved.username?.toUpperCase() ? undefined : empId;
      check(nameProblem, name, saved.name);
      check(empIdProblem, newEmpId);
      const user = await prisma
        .$transaction(async (tx) => {
          if (blockId && blockId !== saved.blockId) await requireOpenBlock(tx, blockId);
          if (newEmpId) await empIdFree(tx, newEmpId, saved.id);
          const next = await tx.user.update({
            where: { id: saved.id },
            data: { name, username: newEmpId, blockId, ...floorData(floors), isActive },
            select: staffSelect,
          });
          const action = isActive === undefined || isActive === saved.isActive ? 'STAFF_UPDATE' : isActive ? 'USER_ACTIVATE' : 'USER_DEACTIVATE';
          await tx.auditLog.create({ data: { actorId: session.userId, action, target: saved.id, meta: { name: next.name } } });
          return next;
        })
        .catch((err: unknown) => {
          throw staffDuplicate(err);
        });
      if (isActive === false) await revokeAllUserSessions(prisma, saved.id);
      return toStaff(user);
    },
  );

  // The second one only says what would happen, and saves nothing.
  for (const preview of [false, true]) typedApp.post(
    preview ? '/superadmin/rooms/import/check' : '/superadmin/rooms/import',
    {
      bodyLimit: IMPORT_BODY_LIMIT,
      schema: {
        tags: ['Superadmin'],
        summary: `${preview ? 'What this would do, saving nothing: ' : ''}Add rooms, and their floors, beds and types, from a file. New blocks, and rooms outside the floors a block has, are added only when asked. Says which rows failed and why. Send all rows of a new block together: its first list sets which rooms it can have.`,
        body: z.object({
          rows: z
            .array(
              z.object({
                block: z.string().default(''),
                number: z.string().default(''),
                beds: z.string().default(''),
                floor: z.string().default(''),
                type: z.string().default(''),
              }),
            )
            .min(1)
            .max(5000),
          addBlocks: z.boolean().default(false),
          /** This sheet is the full, correct list: it may add rooms outside the floors a block has. */
          extendBlocks: z.boolean().default(false),
        }),
        response: {
          200: z.object({
            created: z.number().int(),
            updated: z.number().int(),
            skipped: z.number().int(),
            failed: z.array(z.object({ row: z.number().int(), reason: z.string() })),
          }),
        },
      },
    },
    async (request) => {
      const session = requireRole(request, ...DIRECTOR_ROLES);
      const { rows, addBlocks, extendBlocks } = request.body;
      const everyName = new Map((await prisma.block.findMany({ select: { name: true, closedAt: true } })).map((b) => [cleanBlockName(b.name), b.closedAt]));
      const hasOldTwin = (name: string) => oldBlockName(name) !== name && everyName.get(oldBlockName(name)) === null;
      const newNames = addBlocks
        ? [...new Set(rows.map((r) => blockName.safeParse(r.block)).flatMap((r) => (r.success ? [r.data] : [])))].filter((name) => !everyName.has(name) && !hasOldTwin(name))
        : [];
      if (!preview) {
        for (const name of newNames) {
          await prisma.$transaction(async (tx) => {
            const { id } = await createBlock(tx, name);
            await tx.auditLog.create({ data: { actorId: session.userId, action: 'BLOCK_CREATE', target: id, meta: { name, rooms: 0 } } });
          });
        }
      }
      const wanted = new Set(rows.map((r) => cleanBlockName(r.block)));
      const open = await prisma.block.findMany({ where: { closedAt: null }, select: { id: true, name: true } });
      if (preview) open.push(...newNames.map((name) => ({ id: `new ${name}`, name })));
      const used = open.filter((b) => wanted.has(cleanBlockName(b.name)));
      const saved = await prisma.room.findMany({
        where: { blockId: { in: used.map((b) => b.id) } },
        select: { id: true, blockId: true, number: true, floor: true, beds: true, type: true },
      });
      const savedByKey = new Map(saved.map((r) => [`${r.blockId}|${r.number}`, r]));
      const inBlock = new Map<string, SavedRoom[]>(used.map((b) => [cleanBlockName(b.name), []]));
      const idOf = new Map(used.map((b) => [cleanBlockName(b.name), b.id]));
      for (const b of used) inBlock.get(cleanBlockName(b.name))!.push(...saved.filter((r) => r.blockId === b.id));
      const problems = new Map(used.map((b) => [cleanBlockName(b.name), roomChecker(cleanBlockName(b.name), [...inBlock.get(cleanBlockName(b.name))!])]));
      // Floors the sheet does give also help place the rooms it gives none for.
      for (const r of rows) {
        const floor = parseFloor(r.floor);
        if (floor !== null) inBlock.get(cleanBlockName(r.block))?.unshift({ number: cleanRoomNumber(r.number), floor });
      }
      const floorOf = new Map([...inBlock].map(([name, list]) => [name, floorFinder(list)]));

      const failed: { row: number; reason: string }[] = [];
      const fresh = new Map<string, { blockId: string; number: string; floor: number; beds: number | null; type: string | null }>();
      const changes = new Map<string, { data: { floor?: number; beds?: number; type?: string }; ids: string[] }>();
      const refloored = new Set<string>();
      let skipped = 0;

      rows.forEach((raw, i) => {
        const fail = (reason: string) => failed.push({ row: i + 1, reason });
        const name = cleanBlockName(raw.block);
        const blockId = idOf.get(name);
        if (!name) return fail('Missing block');
        if (!blockId) {
          return fail(hasOldTwin(name) ? `Rename block ${oldBlockName(name)} to ${name} first` : (blockNameProblem(name) ?? `There is no open block ${name}`));
        }
        const parsed = roomNumber.safeParse(raw.number);
        if (!parsed.success) return fail('Missing or invalid room number');
        const number = parsed.data;
        const size = raw.beds.trim() ? beds.safeParse(Number(raw.beds)) : null;
        if (size && !size.success) return fail(`Beds must be a number from 1 to ${MAX_BEDS}`);
        const floor = parseFloor(raw.floor);
        if (raw.floor.trim() && floor === null) return fail('Floor must be a number, or G for the ground floor');
        const type = raw.type.trim() || null;
        if (type && type.length > MAX_TYPE) return fail(`Room type: up to ${MAX_TYPE} letters`);

        const key = `${blockId}|${number}`;
        const room = savedByKey.get(key);
        if (!room) {
          const reason = extendBlocks ? roomNumberProblem(number) : problems.get(name)!(number);
          if (reason) return fail(reason);
          if (fresh.has(key)) return void skipped++;
          return void fresh.set(key, { blockId, number, floor: floor ?? floorOf.get(name)!(number), beds: size?.data ?? null, type });
        }
        // An empty column leaves what is saved.
        const data = {
          ...(floor !== null && floor !== room.floor ? { floor } : {}),
          ...(size && size.data !== room.beds ? { beds: size.data } : {}),
          ...(type && type !== room.type ? { type } : {}),
        };
        if (!Object.keys(data).length) return void skipped++;
        if (data.floor !== undefined) refloored.add(blockId);
        Object.assign(room, data);
        const same = JSON.stringify(data);
        const change = changes.get(same) ?? { data, ids: [] };
        change.ids.push(room.id);
        changes.set(same, change);
      });

      if (preview) {
        return { created: fresh.size, updated: [...changes.values()].reduce((n, c) => n + c.ids.length, 0), skipped, failed };
      }
      const { count } = await prisma.room.createMany({ data: [...fresh.values()], skipDuplicates: true });
      let updated = 0;
      for (const { data, ids } of changes.values()) {
        updated += (await prisma.room.updateMany({ where: { id: { in: ids } }, data })).count;
      }
      for (const blockId of refloored) {
        await prisma.$transaction(async (tx) => {
          await lockOpenBlock(tx, blockId);
          await regroupOpenRequests(tx, blockId);
        });
      }
      await prisma.auditLog.create({
        data: {
          actorId: session.userId,
          action: 'ROOMS_IMPORT',
          meta: { total: rows.length, created: count, updated, failedCount: failed.length },
        },
      });
      return { created: count, updated, skipped: skipped + fresh.size - count, failed };
    },
  );
}
