import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

describe('Supervisor records the housekeeper sent (name + employee ID)', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let studentAuth: string;
  let supervisorAuth: string;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier: { notify: async () => {} }, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    const { block, room } = await createBlockAndRoom(prisma, 'A', '418');
    const student = await createStudent(prisma, { email: 'worker.test2026@vitstudent.ac.in', roomId: room.id });
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supa', blockId: block.id });
    studentAuth = (await authHeadersForUser(prisma, student.id)).authorization;
    supervisorAuth = (await authHeadersForUser(prisma, sup.id)).authorization;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  it('saves the housekeeper on assign; the student and the report see it', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: studentAuth },
      payload: { serviceType: 'ROOM_CLEANING', floor: 4, slotDate: tomorrow(), slotStart: '10:00', slotEnd: '10:15', note: 'Cleaning: Full room' },
    });
    const id = created.json().id;

    const assigned = await app.inject({
      method: 'POST',
      url: `/supervisor/requests/${id}/assign`,
      headers: { authorization: supervisorAuth },
      payload: { workerName: '  Ramesh Kumar ', workerEmpId: 'HK-0421' },
    });
    expect(assigned.statusCode).toBe(200);
    expect(assigned.json()).toMatchObject({ status: 'ASSIGNED', workerName: 'Ramesh Kumar', workerEmpId: 'HK-0421' });

    const mine = await app.inject({ method: 'GET', url: `/requests/${id}`, headers: { authorization: studentAuth } });
    expect(mine.json()).toMatchObject({ workerName: 'Ramesh Kumar', workerEmpId: 'HK-0421' });

    const report = await app.inject({ method: 'GET', url: '/supervisor/report?days=1', headers: { authorization: supervisorAuth } });
    expect(report.json().items[0]).toMatchObject({ roomNumber: '418', slotStart: '10:00', workerName: 'Ramesh Kumar', workerEmpId: 'HK-0421' });
  });

  it('still assigns with no housekeeper details (older app versions)', async () => {
    const created = await app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: studentAuth },
      payload: { serviceType: 'ROOM_CLEANING', floor: 4, slotDate: tomorrow(), slotStart: '11:00', slotEnd: '11:15', note: 'Cleaning: Full room' },
    });
    const res = await app.inject({ method: 'POST', url: `/supervisor/requests/${created.json().id}/assign`, headers: { authorization: supervisorAuth } });
    expect(res.statusCode).toBe(200);
    expect(res.json().workerName).toBeNull();
  });
});
