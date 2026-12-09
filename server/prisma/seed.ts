import 'dotenv/config';
import { PrismaClient } from '@prisma/client';
import { getEnv } from '../src/config/env.js';
import { blindIndex, encrypt } from '../src/lib/crypto.js';
import { hashPassword } from '../src/lib/password.js';

async function main(): Promise<void> {
  const env = getEnv();
  if (env.NODE_ENV === 'production') {
    console.error('Refusing to run seed script in production!');
    process.exit(1);
  }

  const prisma = new PrismaClient();

  try {
    console.log('Seeding CleanVIT database...');

    const blockNames = ['A', 'B', 'C'] as const;
    const blocks: Record<string, { id: string; name: string }> = {};

    for (const name of blockNames) {
      const block = await prisma.block.upsert({
        where: { name },
        create: { name },
        update: {},
      });
      blocks[name] = block;

      for (let floor = 1; floor <= 5; floor++) {
        for (let num = 1; num <= 10; num++) {
          const roomNumber = `${floor}${String(num).padStart(2, '0')}`;
          await prisma.room.upsert({
            where: {
              blockId_number: { blockId: block.id, number: roomNumber },
            },
            create: { blockId: block.id, number: roomNumber },
            update: {},
          });
        }
      }
    }

    const devAdminPass = 'AdminDevPass123!';
    const devSupPass = 'SupDevPass123!';

    await prisma.user.upsert({
      where: { username: 'admin' },
      create: {
        role: 'ADMIN',
        name: 'Hostel Admin',
        username: 'admin',
        passwordHash: await hashPassword(devAdminPass),
        mustChangePassword: false,
      },
      update: {},
    });

    for (const name of blockNames) {
      const username = `sup${name}`;
      await prisma.user.upsert({
        where: { username },
        create: {
          role: 'SUPERVISOR',
          name: `Block ${name} Supervisor`,
          username,
          passwordHash: await hashPassword(devSupPass),
          mustChangePassword: false,
          blockId: blocks[name]!.id,
        },
        update: {},
      });
    }

    const domain = env.ALLOWED_EMAIL_DOMAINS[0] ?? 'vitstudent.ac.in';
    const roomA101 = await prisma.room.findUniqueOrThrow({
      where: { blockId_number: { blockId: blocks['A']!.id, number: '101' } },
    });
    const roomA102 = await prisma.room.findUniqueOrThrow({
      where: { blockId_number: { blockId: blocks['A']!.id, number: '102' } },
    });
    const roomA201 = await prisma.room.findUniqueOrThrow({
      where: { blockId_number: { blockId: blocks['A']!.id, number: '201' } },
    });
    const roomB101 = await prisma.room.findUniqueOrThrow({
      where: { blockId_number: { blockId: blocks['B']!.id, number: '101' } },
    });
    const roomB102 = await prisma.room.findUniqueOrThrow({
      where: { blockId_number: { blockId: blocks['B']!.id, number: '102' } },
    });

    const seededStudents = [
      { name: 'Aarav Sharma', email: `aarav.2024@${domain}`, regNo: '24BCE0001', roomId: roomA101.id },
      { name: 'Vivaan Patel', email: `vivaan.2024@${domain}`, regNo: '24BCE0002', roomId: roomA101.id },
      { name: 'Aditya Nair', email: `aditya.2024@${domain}`, regNo: '24BCE0003', roomId: roomA102.id },
      { name: 'Rohan Verma', email: `rohan.2024@${domain}`, regNo: '24BCE0004', roomId: roomA201.id },
      { name: 'Kabir Mehta', email: `kabir.2024@${domain}`, regNo: '24BCE0005', roomId: roomB101.id },
      { name: 'Siddharth Rao', email: `siddharth.2024@${domain}`, regNo: '24BCE0006', roomId: roomB102.id },
    ];

    const studentUsers: Array<{ id: string; roomId: string; email: string }> = [];
    for (const s of seededStudents) {
      const emailHash = blindIndex(s.email);
      const user = await prisma.user.upsert({
        where: { emailHash },
        create: {
          role: 'STUDENT',
          name: s.name,
          emailEnc: encrypt(s.email),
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
          roomId: s.roomId,
          status: 'VERIFIED',
          source: 'CSV',
        },
        update: {},
      });
      studentUsers.push({ id: user.id, roomId: s.roomId, email: s.email });
    }

    // Create sample requests if none exist yet
    const existingReqCount = await prisma.request.count();
    if (existingReqCount === 0) {
      const req1 = await prisma.request.create({
        data: {
          roomId: roomA101.id,
          createdById: studentUsers[0]!.id,
          status: 'PENDING',
          note: 'Please clean before 2 PM',
        },
      });
      await prisma.requestEvent.create({
        data: {
          requestId: req1.id,
          actorId: studentUsers[0]!.id,
          fromStatus: null,
          toStatus: 'PENDING',
        },
      });

      const req2 = await prisma.request.create({
        data: {
          roomId: roomA102.id,
          createdById: studentUsers[2]!.id,
          status: 'ASSIGNED',
          assignedNote: 'Housekeeper Ramesh assigned',
          assignedAt: new Date(),
        },
      });
      await prisma.requestEvent.createMany({
        data: [
          {
            requestId: req2.id,
            actorId: studentUsers[2]!.id,
            fromStatus: null,
            toStatus: 'PENDING',
          },
          {
            requestId: req2.id,
            actorId: null,
            fromStatus: 'PENDING',
            toStatus: 'ASSIGNED',
          },
        ],
      });

      const now = new Date();
      const req3 = await prisma.request.create({
        data: {
          roomId: roomB101.id,
          createdById: studentUsers[4]!.id,
          status: 'CLEANING_DONE',
          assignedAt: new Date(now.getTime() - 2 * 3600 * 1000),
          closedAt: new Date(now.getTime() - 1 * 3600 * 1000),
        },
      });
      await prisma.requestEvent.createMany({
        data: [
          {
            requestId: req3.id,
            actorId: studentUsers[4]!.id,
            fromStatus: null,
            toStatus: 'PENDING',
          },
          {
            requestId: req3.id,
            actorId: null,
            fromStatus: 'PENDING',
            toStatus: 'ASSIGNED',
          },
          {
            requestId: req3.id,
            actorId: studentUsers[4]!.id,
            fromStatus: 'ASSIGNED',
            toStatus: 'CLEANING_DONE',
          },
        ],
      });
    }

    console.log('Seed completed successfully.');
    console.log('Dev credentials (development only):');
    console.log(`  Admin:      admin / ${devAdminPass}`);
    console.log(`  Supervisor: supA, supB, supC / ${devSupPass}`);
    console.log(`  Students:   ${seededStudents.map((s) => s.email).join(', ')}`);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((err) => {
  console.error('Seed failed:', err);
  process.exit(1);
});
