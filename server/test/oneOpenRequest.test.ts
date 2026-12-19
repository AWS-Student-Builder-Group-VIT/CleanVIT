import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';

const tomorrow = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);

describe('One open request per student, across room, dustbin and corridor', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  let auth: string;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier: { notify: async () => {} }, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    const { room } = await createBlockAndRoom(prisma, 'A', '418');
    const student = await createStudent(prisma, { email: 'one.open2026@vitstudent.ac.in', roomId: room.id });
    auth = (await authHeadersForUser(prisma, student.id)).authorization;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const book = (serviceType: string, slotStart: string) =>
    app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: auth },
      payload: { serviceType, floor: 4, slotDate: tomorrow(), slotStart, slotEnd: slotStart.replace(':00', ':30'), note: 'Cleaning: test' },
    });

  it('refuses a corridor or dustbin request while a room request is open, then allows it after cancelling', async () => {
    const room = await book('ROOM_CLEANING', '10:00');
    expect(room.statusCode).toBe(201);

    const corridor = await book('CORRIDOR_CLEANING', '11:00');
    expect(corridor.statusCode).toBe(409);
    expect(corridor.json().error.code).toBe('OPEN_REQUEST_EXISTS');
    const dustbin = await book('DUSTBIN_CLEANING', '14:00');
    expect(dustbin.statusCode).toBe(409);

    await app.inject({ method: 'POST', url: `/requests/${room.json().id}/cancel`, headers: { authorization: auth } });
    expect((await book('CORRIDOR_CLEANING', '11:00')).statusCode).toBe(201);
    // And the other way round: an open corridor request blocks a room request.
    expect((await book('ROOM_CLEANING', '10:00')).statusCode).toBe(409);
  });
});
