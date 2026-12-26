import { extractFloorFromRoom } from '../src/modules/requests/allocation.js';
import type { Prisma, PrismaClient, RequestStatus } from '@prisma/client';
import { blindIndex, encrypt } from '../src/lib/crypto.js';
import { hashPassword } from '../src/lib/password.js';

/* -------------------------------------------------------------------------- */
/*  Demo logins (development / demo only - NEVER used in production)           */
/* -------------------------------------------------------------------------- */

export const BLOCK_NAMES = ['A', 'B', 'C', 'D', 'G', 'J', 'M', 'Q', 'R', 'T'] as const;
export type BlockName = (typeof BLOCK_NAMES)[number];

export const DEMO_ADMIN_USERNAME = 'admin';
export const DEMO_ADMIN_PASSWORD = 'AdminDevPass123!';
export const DEMO_SUPERVISOR_PASSWORD = 'SupDevPass123!';

export function supervisorUsername(block: BlockName): string {
  return `sup${block}`;
}

/* -------------------------------------------------------------------------- */
/*  Sample students (16 students across 10 blocks)                             */
/* -------------------------------------------------------------------------- */

interface DemoStudent {
  name: string;
  emailLocal: string; // email = emailLocal@<allowed domain>
  regNo: string;
  block: BlockName;
  room: string;
}

const DEMO_STUDENTS: DemoStudent[] = [
  // Block A
  { name: 'Aarav Sharma', emailLocal: 'aarav.2024', regNo: '24BCE0001', block: 'A', room: '101' },
  { name: 'Vivaan Patel', emailLocal: 'vivaan.2024', regNo: '24BCE0002', block: 'A', room: '101' },
  { name: 'Aditya Nair', emailLocal: 'aditya.2024', regNo: '24BCE0003', block: 'A', room: '102' },
  { name: 'Rohan Verma', emailLocal: 'rohan.2024', regNo: '24BCE0004', block: 'A', room: '201' },
  // Block B
  { name: 'Kabir Mehta', emailLocal: 'kabir.2024', regNo: '24BCE0005', block: 'B', room: '101' },
  {
    name: 'Siddharth Rao',
    emailLocal: 'siddharth.2024',
    regNo: '24BCE0006',
    block: 'B',
    room: '102',
  },
  // Block C
  { name: 'Ishaan Kapoor', emailLocal: 'ishaan.2024', regNo: '24BCE0007', block: 'C', room: '101' },
  { name: 'Arjun Iyer', emailLocal: 'arjun.2024', regNo: '24BCE0008', block: 'C', room: '102' },
  { name: 'Neel Gupta', emailLocal: 'neel.2024', regNo: '24BCE0009', block: 'C', room: '103' },
  { name: 'Dev Malhotra', emailLocal: 'dev.2024', regNo: '24BCE0010', block: 'C', room: '104' },
  // Blocks D, G, J, M, Q, R, T: one student each in room 101, so every block has data
  // to show and the isolation check's room-101 search finds something in every block
  { name: 'Manav Pillai', emailLocal: 'manav.2024', regNo: '24BCE0011', block: 'D', room: '101' },
  { name: 'Tushar Joshi', emailLocal: 'tushar.2024', regNo: '24BCE0012', block: 'G', room: '101' },
  { name: 'Karan Bhatia', emailLocal: 'karan.2024', regNo: '24BCE0013', block: 'J', room: '101' },
  { name: 'Rohit Desai', emailLocal: 'rohit.2024', regNo: '24BCE0014', block: 'M', room: '101' },
  { name: 'Aryan Chawla', emailLocal: 'aryan.2024', regNo: '24BCE0015', block: 'Q', room: '101' },
  { name: 'Nikhil Reddy', emailLocal: 'nikhil.2024', regNo: '24BCE0016', block: 'R', room: '101' },
  { name: 'Yuvraj Sethi', emailLocal: 'yuvraj.2024', regNo: '24BCE0017', block: 'T', room: '101' },
];

/* -------------------------------------------------------------------------- */
/*  Sample requests (every status appears at least once)                       */
/*                                                                            */
/*  Block A: 1 pending, 1 assigned   Block B: 1 pending, 0 assigned            */
/*  Block C: 2 pending, 1 assigned                                             */
/*  Blocks D, G, J, M, Q, R, T: 1 request each                                 */
/*                                                                            */
/*  The app keeps what to clean in the first line of the note, e.g.            */
/*  "Cleaning: Full room, Washroom (left wing)". Each floor has two wings.     */
/*  (counts differ on purpose, so a leak between blocks is easy to spot)       */
/* -------------------------------------------------------------------------- */

interface DemoFeedback {
  from: 'STUDENT' | 'SUPERVISOR';
  body: string;
  minutesAgo: number;
}

interface DemoRequest {
  block: BlockName;
  room: string;
  studentRegNo: string;
  status: RequestStatus;
  note?: string;
  assignedNote?: string;
  closeReason?: string;
  createdMinutesAgo: number;
  assignedMinutesAgo?: number;
  closedMinutesAgo?: number;
  feedback?: DemoFeedback[];
}

const DEMO_REQUESTS: DemoRequest[] = [
  // ---------------- Block A ----------------
  {
    block: 'A',
    room: '101',
    studentRegNo: '24BCE0001',
    status: 'PENDING',
    note: 'Please clean before 2 PM',
    createdMinutesAgo: 30,
  },
  {
    block: 'A',
    room: '101',
    studentRegNo: '24BCE0002',
    status: 'CANCELLED',
    note: 'Raised by mistake',
    createdMinutesAgo: 1500,
    closedMinutesAgo: 1490,
  },
  {
    block: 'A',
    room: '102',
    studentRegNo: '24BCE0003',
    status: 'ASSIGNED',
    assignedNote: 'Housekeeper Ramesh assigned',
    createdMinutesAgo: 90,
    assignedMinutesAgo: 45,
  },
  {
    block: 'A',
    room: '201',
    studentRegNo: '24BCE0004',
    status: 'COULD_NOT_COMPLETE',
    note: 'Bathroom needs cleaning',
    assignedNote: 'Housekeeper Ramesh assigned',
    closeReason: 'Room was locked',
    createdMinutesAgo: 300,
    assignedMinutesAgo: 240,
    closedMinutesAgo: 200,
    feedback: [
      {
        from: 'SUPERVISOR',
        body: 'The room was locked when the housekeeper came. Please raise a new request when you are in.',
        minutesAgo: 195,
      },
      {
        from: 'STUDENT',
        body: 'Sorry, I was in class. I will raise it again tomorrow.',
        minutesAgo: 150,
      },
    ],
  },
  // ---------------- Block B ----------------
  {
    block: 'B',
    room: '101',
    studentRegNo: '24BCE0005',
    status: 'CLEANING_DONE',
    createdMinutesAgo: 180,
    assignedMinutesAgo: 120,
    closedMinutesAgo: 60,
    feedback: [{ from: 'STUDENT', body: 'Thanks, the room looks great!', minutesAgo: 55 }],
  },
  {
    block: 'B',
    room: '102',
    studentRegNo: '24BCE0006',
    status: 'PENDING',
    note: 'Washroom needs deep cleaning',
    createdMinutesAgo: 15,
  },
  // ---------------- Block C ----------------
  {
    block: 'C',
    room: '101',
    studentRegNo: '24BCE0007',
    status: 'ASSIGNED',
    assignedNote: 'Housekeeper Suresh assigned',
    createdMinutesAgo: 120,
    assignedMinutesAgo: 60,
    feedback: [
      { from: 'SUPERVISOR', body: 'Housekeeper will come between 3 and 4 PM.', minutesAgo: 58 },
      { from: 'STUDENT', body: 'Okay, I will be in the room.', minutesAgo: 50 },
    ],
  },
  {
    block: 'C',
    room: '102',
    studentRegNo: '24BCE0008',
    status: 'PENDING',
    note: 'Window sill and fan are dusty',
    createdMinutesAgo: 20,
  },
  {
    block: 'C',
    room: '103',
    studentRegNo: '24BCE0009',
    status: 'UNCONFIRMED',
    assignedNote: 'Housekeeper Suresh assigned',
    createdMinutesAgo: 3200,
    assignedMinutesAgo: 3100,
    closedMinutesAgo: 200,
  },
  {
    block: 'C',
    room: '104',
    studentRegNo: '24BCE0010',
    status: 'PENDING',
    createdMinutesAgo: 5,
  },
  // ---------------- Blocks D, G, J, M, Q, R, T ----------------
  {
    block: 'D',
    room: '101',
    studentRegNo: '24BCE0011',
    status: 'PENDING',
    note: 'Cleaning: Full room',
    createdMinutesAgo: 25,
  },
  {
    block: 'G',
    room: '101',
    studentRegNo: '24BCE0012',
    status: 'PENDING',
    note: 'Cleaning: Washroom (left wing)',
    createdMinutesAgo: 40,
  },
  {
    block: 'J',
    room: '101',
    studentRegNo: '24BCE0013',
    status: 'ASSIGNED',
    note: 'Cleaning: Full room, Washroom (right wing)',
    assignedNote: 'Housekeeper Mahesh assigned',
    createdMinutesAgo: 100,
    assignedMinutesAgo: 70,
  },
  {
    block: 'M',
    room: '101',
    studentRegNo: '24BCE0014',
    status: 'PENDING',
    note: 'Cleaning: Washroom (right wing)',
    createdMinutesAgo: 10,
  },
  {
    block: 'Q',
    room: '101',
    studentRegNo: '24BCE0015',
    status: 'CLEANING_DONE',
    note: 'Cleaning: Full room',
    assignedNote: 'Housekeeper Mahesh assigned',
    createdMinutesAgo: 240,
    assignedMinutesAgo: 200,
    closedMinutesAgo: 150,
  },
  {
    block: 'R',
    room: '101',
    studentRegNo: '24BCE0016',
    status: 'PENDING',
    note: 'Cleaning: Full room, Washroom (left wing)',
    createdMinutesAgo: 35,
  },
  {
    block: 'T',
    room: '101',
    studentRegNo: '24BCE0017',
    status: 'PENDING',
    note: 'Cleaning: Washroom (left wing)',
    createdMinutesAgo: 8,
  },
];

/* -------------------------------------------------------------------------- */
/*  The seeding function                                                       */
/* -------------------------------------------------------------------------- */

export interface SeedOptions {
  emailDomain: string;
}

export interface SeedSummary {
  blocks: number;
  rooms: number;
  users: number;
  students: number;
  requests: number;
  feedback: number;
}

const minutesAgo = (m: number): Date => new Date(Date.now() - m * 60_000);

/**
 * Inserts the demo data. Safe to run more than once:
 * blocks, rooms, users and profiles use upsert, and sample requests are only
 * created when the Request table is empty.
 */
export async function seedDemoData(
  prisma: PrismaClient,
  options: SeedOptions,
): Promise<SeedSummary> {
  /* ---- 1. Blocks and rooms: floors 1..18 x rooms 01..40 per block --------- */
  /*  Covers numbers like 101, 1705 and 1840. Rooms are added in bulk (one    */
  /*  query per block), so this stays fast against a remote database.         */
  const blockIds = new Map<BlockName, string>();
  const roomIds = new Map<string, string>(); // key: "A-101"
  const ROOM_NUMBERS: string[] = [];
  for (let floor = 1; floor <= 18; floor++) {
    for (let num = 1; num <= 40; num++) {
      ROOM_NUMBERS.push(`${floor}${String(num).padStart(2, '0')}`);
    }
  }

  for (const name of BLOCK_NAMES) {
    // Demo blocks are in the men's hostel. One seeded before names said so is still just "A".
    const block =
      (await prisma.block.findFirst({ where: { name: { in: [`MH ${name}`, name] } } })) ??
      (await prisma.block.create({ data: { name: `MH ${name}`, supervisorUsername: supervisorUsername(name) } }));
    blockIds.set(name, block.id);

    await prisma.room.createMany({
      data: ROOM_NUMBERS.map((number) => ({ blockId: block.id, number, floor: extractFloorFromRoom(number) })),
      skipDuplicates: true,
    });
    const rooms = await prisma.room.findMany({
      where: { blockId: block.id },
      select: { id: true, number: true },
    });
    for (const room of rooms) roomIds.set(`${name}-${room.number}`, room.id);
  }

  /* ---- 2. Admin + one supervisor per block ---- */
  await prisma.user.upsert({
    where: { username: DEMO_ADMIN_USERNAME },
    create: {
      role: 'ADMIN',
      name: 'Hostel Admin',
      username: DEMO_ADMIN_USERNAME,
      passwordHash: await hashPassword(DEMO_ADMIN_PASSWORD),
      mustChangePassword: false,
    },
    update: {},
  });

  const supervisorIds = new Map<BlockName, string>();
  for (const name of BLOCK_NAMES) {
    const username = supervisorUsername(name);
    const sup = await prisma.user.upsert({
      where: { username },
      create: {
        role: 'SUPERVISOR',
        name: `Block ${name} Supervisor`,
        username,
        passwordHash: await hashPassword(DEMO_SUPERVISOR_PASSWORD),
        mustChangePassword: false,
        blockId: blockIds.get(name)!,
      },
      update: {},
    });
    supervisorIds.set(name, sup.id);
  }

  /* ---- 3. Students with verified profiles ---- */
  const studentIds = new Map<string, string>(); // key: regNo
  for (const s of DEMO_STUDENTS) {
    const email = `${s.emailLocal}@${options.emailDomain}`;
    const emailHash = blindIndex(email);
    const user = await prisma.user.upsert({
      where: { emailHash },
      create: {
        role: 'STUDENT',
        name: s.name,
        emailEnc: encrypt(email),
        emailHash,
      },
      update: {},
    });
    await prisma.studentProfile.upsert({
      where: { userId: user.id },
      create: {
        userId: user.id,
        regNoEnc: encrypt(s.regNo),
        regNoHash: blindIndex(s.regNo),
        roomId: roomIds.get(`${s.block}-${s.room}`)!,
        status: 'VERIFIED',
        source: 'CSV',
      },
      update: {},
    });
    studentIds.set(s.regNo, user.id);
  }

  /* ---- 4. Sample requests, status history and feedback ---- */
  let requestCount = await prisma.request.count();
  let feedbackCount = await prisma.feedback.count();

  if (requestCount === 0) {
    for (const r of DEMO_REQUESTS) {
      const studentId = studentIds.get(r.studentRegNo)!;
      const supervisorId = supervisorIds.get(r.block)!;
      const createdAt = minutesAgo(r.createdMinutesAgo);
      const assignedAt =
        r.assignedMinutesAgo !== undefined ? minutesAgo(r.assignedMinutesAgo) : null;
      const closedAt = r.closedMinutesAgo !== undefined ? minutesAgo(r.closedMinutesAgo) : null;

      const request = await prisma.request.create({
        data: {
          roomId: roomIds.get(`${r.block}-${r.room}`)!,
          createdById: studentId,
          status: r.status,
          note: r.note ?? null,
          assignedNote: r.assignedNote ?? null,
          closeReason: r.closeReason ?? null,
          createdAt,
          assignedAt,
          closedAt,
        },
      });

      // Status history: PENDING -> (ASSIGNED) -> (final status)
      const events: Prisma.RequestEventCreateManyInput[] = [
        {
          requestId: request.id,
          actorId: studentId,
          fromStatus: null,
          toStatus: 'PENDING',
          at: createdAt,
        },
      ];
      if (assignedAt) {
        events.push({
          requestId: request.id,
          actorId: supervisorId,
          fromStatus: 'PENDING',
          toStatus: 'ASSIGNED',
          at: assignedAt,
          meta: r.assignedNote ? { note: r.assignedNote } : undefined,
        });
      }
      if (closedAt) {
        if (r.status === 'CLEANING_DONE') {
          events.push({
            requestId: request.id,
            actorId: studentId,
            fromStatus: 'ASSIGNED',
            toStatus: 'CLEANING_DONE',
            at: closedAt,
          });
        } else if (r.status === 'COULD_NOT_COMPLETE') {
          events.push({
            requestId: request.id,
            actorId: supervisorId,
            fromStatus: 'ASSIGNED',
            toStatus: 'COULD_NOT_COMPLETE',
            at: closedAt,
            meta: r.closeReason ? { reason: r.closeReason } : undefined,
          });
        } else if (r.status === 'UNCONFIRMED') {
          events.push({
            requestId: request.id,
            actorId: null, // closed automatically by the system
            fromStatus: 'ASSIGNED',
            toStatus: 'UNCONFIRMED',
            at: closedAt,
          });
        } else if (r.status === 'CANCELLED') {
          events.push({
            requestId: request.id,
            actorId: studentId,
            fromStatus: 'PENDING',
            toStatus: 'CANCELLED',
            at: closedAt,
          });
        }
      }
      await prisma.requestEvent.createMany({ data: events });

      if (r.feedback?.length) {
        await prisma.feedback.createMany({
          data: r.feedback.map((f) => ({
            requestId: request.id,
            authorId: f.from === 'STUDENT' ? studentId : supervisorId,
            authorRole: f.from,
            body: f.body,
            createdAt: minutesAgo(f.minutesAgo),
          })),
        });
      }
    }
    requestCount = await prisma.request.count();
    feedbackCount = await prisma.feedback.count();
  }

  return {
    blocks: BLOCK_NAMES.length,
    rooms: roomIds.size,
    users: await prisma.user.count(),
    students: DEMO_STUDENTS.length,
    requests: requestCount,
    feedback: feedbackCount,
  };
}

export function printDemoSummary(summary: SeedSummary, emailDomain: string): void {
  console.log('');
  console.log(
    `Data in database: ${summary.blocks} blocks, ${summary.rooms} rooms, ${summary.users} users, ` +
      `${summary.requests} requests, ${summary.feedback} feedback messages.`,
  );
  console.log('');
  console.log('Demo credentials (development / demo only):');
  console.log(`  Admin:       ${DEMO_ADMIN_USERNAME} / ${DEMO_ADMIN_PASSWORD}`);
  console.log(
    `  Supervisors: ${BLOCK_NAMES.map(supervisorUsername).join(', ')} / ${DEMO_SUPERVISOR_PASSWORD}`,
  );
  console.log(
    `  Students:    ${DEMO_STUDENTS.map((s) => `${s.emailLocal}@${emailDomain}`).join(', ')}`,
  );
}