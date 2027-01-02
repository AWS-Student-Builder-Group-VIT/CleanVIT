import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { PrismaClient } from '@prisma/client';
import type { FastifyInstance } from 'fastify';
import { setupTestEnv } from './helpers/testEnv.js';
import { authHeadersForUser, createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { buildApp } from '../src/app.js';
import { runAutoClose, runBackupSlots } from '../src/modules/jobs/autoClose.js';
import type { NotificationEvent, NotificationPayload, Notifier } from '../src/modules/notifications/notifier.js';

const DAY = 86_400_000;
/** YYYY-MM-DD, `offset` days from today (UTC is fine: these tests only need different days). */
const day = (offset: number) => new Date(Date.now() + offset * DAY).toISOString().slice(0, 10);

describe('Two slots (today + backup), the done check, and cancelling', () => {
  let prisma: PrismaClient;
  let app: FastifyInstance;
  const sent: { event: NotificationEvent; payload: NotificationPayload }[] = [];
  const notifier: Notifier = {
    async notify(event, payload) {
      sent.push({ event, payload });
    },
  };

  let studentAuth: string;
  let supervisorAuth: string;
  let otherSupervisorAuth: string;
  let blockId: string;

  beforeAll(async () => {
    setupTestEnv();
    prisma = new PrismaClient();
    await prisma.$connect();
    app = await buildApp({ prisma, notifier, logger: false });
    await app.ready();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    sent.length = 0;
    const { block, room } = await createBlockAndRoom(prisma, 'A', '418');
    // Room and dustbin requests use the room's saved floor, so give room 418 its real floor.
    await prisma.room.update({ where: { id: room.id }, data: { floor: 4 } });
    const other = await createBlockAndRoom(prisma, 'B', '101');
    blockId = block.id;
    const student = await createStudent(prisma, { email: 'two.slots2026@vitstudent.ac.in', roomId: room.id });
    const sup = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supa', blockId: block.id });
    const supB = await createStaff(prisma, { role: 'SUPERVISOR', username: 'supb', blockId: other.block.id });
    studentAuth = (await authHeadersForUser(prisma, student.id)).authorization;
    supervisorAuth = (await authHeadersForUser(prisma, sup.id)).authorization;
    otherSupervisorAuth = (await authHeadersForUser(prisma, supB.id)).authorization;
  });

  afterAll(async () => {
    await app.close();
    await prisma.$disconnect();
  });

  const book = (slot = { date: day(1), start: '10:00', end: '10:15' }, backup = { date: day(2), start: '14:00', end: '14:15' }) =>
    app.inject({
      method: 'POST',
      url: '/requests',
      headers: { authorization: studentAuth },
      payload: {
        serviceType: 'ROOM_CLEANING',
        floor: 4,
        slotDate: slot.date,
        slotStart: slot.start,
        slotEnd: slot.end,
        backupSlotDate: backup.date,
        backupSlotStart: backup.start,
        backupSlotEnd: backup.end,
        note: 'Cleaning: Full room',
      },
    });

  const occupied = async (date: string, start: string) => {
    const res = await app.inject({
      method: 'GET',
      url: `/slots/availability?blockId=${blockId}&floor=4&date=${date}`,
      headers: { authorization: studentAuth },
    });
    return res.json().slots.find((s: { startTime: string }) => s.startTime === start).occupied as number;
  };

  const assign = (id: string) =>
    app.inject({ method: 'POST', url: `/supervisor/requests/${id}/assign`, headers: { authorization: supervisorAuth }, payload: {} });

  it('holds both slots, and the backup must be on a later day', async () => {
    const res = await book();
    expect(res.statusCode).toBe(201);
    expect(res.json()).toMatchObject({ slotStart: '10:00', backupSlotStart: '14:00' });
    expect(await occupied(day(1), '10:00')).toBe(1);
    expect(await occupied(day(2), '14:00')).toBe(1);

    await prisma.requestEvent.deleteMany();
    await prisma.request.deleteMany();
    const sameDay = await book({ date: day(1), start: '10:00', end: '10:15' }, { date: day(1), start: '14:00', end: '14:15' });
    expect(sameDay.statusCode).toBe(400);
    expect(sameDay.json().error.code).toBe('BACKUP_SLOT_DAY');
  });

  it('supervisor marks done: the student is asked, and "yes" frees the backup slot', async () => {
    const { id } = (await book()).json();
    await assign(id);
    await startedAgo(id, 5);
    const done = await app.inject({ method: 'POST', url: `/supervisor/requests/${id}/complete`, headers: { authorization: supervisorAuth } });
    expect(done.json()).toMatchObject({ status: 'CLEANING_DONE', backupSlotStart: '14:00' });
    expect(done.json().doneCheckAt).not.toBeNull();
    expect(await occupied(day(2), '14:00')).toBe(1);

    const yes = await app.inject({ method: 'POST', url: `/requests/${id}/day-check`, headers: { authorization: studentAuth }, payload: { done: true } });
    expect(yes.statusCode).toBe(200);
    expect(yes.json()).toMatchObject({ status: 'CLEANING_DONE', backupSlotDate: null, backupSlotStart: null });
    expect(await occupied(day(2), '14:00')).toBe(0);
  });

  it('"no, not cleaned" moves it to the backup slot and back to Pending', async () => {
    const { id } = (await book()).json();
    await assign(id);
    const no = await app.inject({
      method: 'POST',
      url: `/requests/${id}/day-check`,
      headers: { authorization: studentAuth },
      payload: { done: false, reason: 'Nobody came' },
    });
    expect(no.statusCode).toBe(200);
    expect(no.json()).toMatchObject({ status: 'PENDING', slotStart: '14:00', backupSlotDate: null, assignedAt: null });
    expect(new Date(no.json().slotDate).toISOString().slice(0, 10)).toBe(day(2));
    expect(await occupied(day(1), '10:00')).toBe(0);
    expect(await occupied(day(2), '14:00')).toBe(1);
    expect(sent.at(-1)).toMatchObject({ event: 'moved-to-backup', payload: { fromRole: 'STUDENT' } });

    // No backup left now: a second "no" is refused (the app shows the normal "not cleaned" report).
    await assign(id);
    const again = await app.inject({ method: 'POST', url: `/requests/${id}/day-check`, headers: { authorization: studentAuth }, payload: { done: false } });
    expect(again.json().error.code).toBe('NO_BACKUP_SLOT');
  });

  it("can't make today: skip to the backup slot with a reason", async () => {
    const { id } = (await book()).json();
    const missing = await app.inject({ method: 'POST', url: `/requests/${id}/skip-today`, headers: { authorization: studentAuth }, payload: {} });
    expect(missing.statusCode).toBe(400);
    const skip = await app.inject({
      method: 'POST',
      url: `/requests/${id}/skip-today`,
      headers: { authorization: studentAuth },
      payload: { reason: 'I have a lab till 5' },
    });
    expect(skip.json()).toMatchObject({ status: 'PENDING', slotStart: '14:00', backupSlotStart: null });
    expect(sent.at(-1)).toMatchObject({ event: 'moved-to-backup', payload: { reason: 'I have a lab till 5' } });
    const events = await prisma.requestEvent.findMany({ where: { requestId: id }, orderBy: { at: 'asc' } });
    expect(events.at(-1)?.meta).toMatchObject({ reason: 'I have a lab till 5', by: 'STUDENT' });
  });

  it('the student can cancel a pending request, with a reason, and both slots are freed', async () => {
    const { id } = (await book()).json();
    const res = await app.inject({
      method: 'POST',
      url: `/requests/${id}/cancel`,
      headers: { authorization: studentAuth },
      payload: { reason: 'Going home for the weekend' },
    });
    expect(res.statusCode).toBe(200);
    expect(res.json()).toMatchObject({ status: 'CANCELLED', closeReason: 'Going home for the weekend', backupSlotDate: null });
    expect(await occupied(day(1), '10:00')).toBe(0);
    expect(await occupied(day(2), '14:00')).toBe(0);
    expect(sent.at(-1)).toMatchObject({ event: 'cancel', payload: { fromRole: 'STUDENT', reason: 'Going home for the weekend' } });
  });

  it('the student cannot cancel once a housekeeper is assigned', async () => {
    const { id } = (await book()).json();
    await assign(id);
    const res = await app.inject({
      method: 'POST',
      url: `/requests/${id}/cancel`,
      headers: { authorization: studentAuth },
      payload: { reason: 'Booked by mistake' },
    });
    expect(res.statusCode).toBe(409);
    expect(res.body).toContain('CANCEL_AFTER_ASSIGN');
    expect((await prisma.request.findUniqueOrThrow({ where: { id } })).status).toBe('ASSIGNED');
  });

  it('the block supervisor can cancel with a reason; another block cannot; no reason is refused', async () => {
    const { id } = (await book()).json();
    const other = await app.inject({
      method: 'POST',
      url: `/supervisor/requests/${id}/cancel`,
      headers: { authorization: otherSupervisorAuth },
      payload: { reason: 'x' },
    });
    expect(other.statusCode).toBe(404);
    const noReason = await app.inject({ method: 'POST', url: `/supervisor/requests/${id}/cancel`, headers: { authorization: supervisorAuth }, payload: {} });
    expect(noReason.statusCode).toBe(400);
    const res = await app.inject({
      method: 'POST',
      url: `/supervisor/requests/${id}/cancel`,
      headers: { authorization: supervisorAuth },
      payload: { reason: 'Water supply is off in A-block today' },
    });
    expect(res.json()).toMatchObject({ status: 'CANCELLED', closeReason: 'Water supply is off in A-block today' });
    expect(sent.at(-1)).toMatchObject({ event: 'cancel', payload: { fromRole: 'SUPERVISOR' } });
    // The student sees the reason and that their supervisor cancelled it.
    const mine = await app.inject({ method: 'GET', url: `/requests/${id}`, headers: { authorization: studentAuth } });
    expect(mine.json()).toMatchObject({ status: 'CANCELLED', closeReason: 'Water supply is off in A-block today', completedByRole: 'SUPERVISOR' });
  });

  // Puts the booked slot `minutes` in the past (India time).
  const startedAgo = (id: string, minutes: number) => {
    const ist = (ms: number) => new Date(Date.now() + 5.5 * 3_600_000 - ms).toISOString();
    const at = ist(minutes * 60_000);
    return prisma.request.update({
      where: { id },
      data: { slotDate: new Date(`${at.slice(0, 10)}T00:00:00.000Z`), slotStart: at.slice(11, 16), slotEnd: ist((minutes - 1) * 60_000).slice(11, 16) },
    });
  };
  const row = (id: string) => prisma.request.findUniqueOrThrow({ where: { id } });

  it('timer: unassigned at the start moves to the backup slot, and missing that cancels', async () => {
    const { id } = (await book()).json();
    await startedAgo(id, 5);
    await runAutoClose(prisma, notifier);
    expect(await row(id)).toMatchObject({ status: 'PENDING', slotStart: '14:00', backupSlotDate: null });
    await startedAgo(id, 5);
    await runAutoClose(prisma, notifier);
    expect(await row(id)).toMatchObject({ status: 'CANCELLED' });
    expect(sent.at(-1)).toMatchObject({ event: 'expire' });
    expect((await book()).statusCode).toBe(201);
  });

  it('timer: cancels an assigned backup slot that ends without the cleaning', async () => {
    const { id } = (await book()).json();
    await startedAgo(id, 5);
    await runAutoClose(prisma, notifier);
    await assign(id);
    await startedAgo(id, 5);
    await runAutoClose(prisma, notifier);
    expect(await row(id)).toMatchObject({ status: 'CANCELLED' });
  });

  it('timer: a request the supervisor marked done lets its backup go when the backup day starts', async () => {
    const { id } = (await book()).json();
    await assign(id);
    await startedAgo(id, 5);
    await app.inject({ method: 'POST', url: `/supervisor/requests/${id}/complete`, headers: { authorization: supervisorAuth } });
    await prisma.request.update({ where: { id }, data: { backupSlotDate: new Date(`${day(-1)}T00:00:00.000Z`) } });
    expect((await runBackupSlots(prisma, notifier)).released).toBe(1);
    expect(await prisma.request.findUniqueOrThrow({ where: { id } })).toMatchObject({ status: 'CLEANING_DONE', backupSlotDate: null });
  });
});
