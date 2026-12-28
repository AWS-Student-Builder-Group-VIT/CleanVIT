import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { weekdayOf } from '../src/modules/timetable/roomBusy.js';

/** The next weekday at least a day ahead: weekends never clash with a class. */
function nextWeekday(): string {
  for (let ahead = 2; ; ahead++) {
    const date = new Date(Date.now() + ahead * 86_400_000).toISOString().slice(0, 10);
    if (weekdayOf(date) <= 5) return date;
  }
}

describe('Row Level Security: booking still looks at the whole room', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const date = nextWeekday();

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    app = await buildApp({ prisma, logger: false });
    await app.ready();
  });
  beforeEach(() => resetDb(prisma));
  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const addClass = (userId: string, startMinute: number, endMinute: number) =>
    prisma.studentTimetable.create({
      data: {
        userId,
        entries: {
          create: { courseCode: 'BCSE101', courseTitle: 'Test', classType: 'ETH', slotCode: 'A1', dayOfWeek: weekdayOf(date), startMinute, endMinute },
        },
      },
    });

  it('takes a slot in the student\'s own class when a roommate is free, and refuses one when nobody is', async () => {
    const { room } = await createBlockAndRoom(prisma, 'A', '418');
    const me = await createStudent(prisma, { email: 'me.rls2026@vitstudent.ac.in', roomId: room.id });
    const mate = await createStudent(prisma, { email: 'mate.rls2026@vitstudent.ac.in', roomId: room.id });
    const headers = { authorization: (await authHeadersForUser(prisma, me.id)).authorization };
    const book = (slotStart: string, slotEnd: string) =>
      app.inject({ method: 'POST', url: '/requests', headers, payload: { serviceType: 'ROOM_CLEANING', slotDate: date, slotStart, slotEnd } });

    await addClass(me.id, 600, 720); // 10:00-12:00
    await addClass(mate.id, 660, 780); // 11:00-13:00

    const nobodyFree = await book('11:15', '11:30');
    expect(nobodyFree.statusCode).toBe(409);
    expect(nobodyFree.json().error.code).toBe('ROOM_CLASS_CLASH');
    expect((await book('10:15', '10:30')).statusCode).toBe(201);
  });
});
