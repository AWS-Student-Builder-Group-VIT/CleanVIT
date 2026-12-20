import { beforeEach, describe, expect, it, vi } from 'vitest';

const sendMail = vi.fn().mockResolvedValue({});
vi.mock('nodemailer', () => ({
  default: { createTransport: () => ({ sendMail }) },
}));

import { resetEnvCache } from '../src/config/env.js';
import { encrypt } from '../src/lib/crypto.js';
import { EmailNotifier, renderEmailTemplate } from '../src/modules/notifications/email.js';

function setEnv() {
  process.env.DATABASE_URL = 'postgresql://u:p@localhost:5432/x';
  process.env.CORS_ORIGINS = 'http://localhost:5173';
  process.env.FIELD_ENCRYPTION_KEY = Buffer.alloc(32, 1).toString('base64');
  process.env.BLIND_INDEX_KEY = Buffer.alloc(32, 2).toString('base64');
  process.env.SMTP_HOST = 'smtp.test';
  resetEnvCache();
}
setEnv();

const ctx = {
  serviceLabel: 'Room Cleaning',
  locationLabel: 'Block A, Room 204',
  timeLabel: '10:00 - 10:30',
  cleanerName: 'Ramesh Kumar',
  completedByLabel: 'Cleaner',
  completedAtLabel: '19 Dec, 11:05 am',
};

describe('status emails: Created, Assigned, Completed', () => {
  it('marks the right stage in each email', () => {
    const created = renderEmailTemplate('new-request', ctx)!;
    expect(created.subject).toBe('CleanVIT: Cleaning request created (Block A, Room 204)');
    expect(created.html).toContain('Status: Created');
    expect(created.html).toContain('&#9679; Created');
    expect(created.html).not.toContain('&#9679; Assigned');

    const assigned = renderEmailTemplate('assign', ctx)!;
    expect(assigned.html).toContain('Status: Assigned');
    expect(assigned.html).toContain('&#9679; Assigned');
    expect(assigned.html).toContain('Ramesh Kumar');

    const completed = renderEmailTemplate('completed', ctx)!;
    expect(completed.subject).toBe('CleanVIT: Cleaning completed (Block A, Room 204)');
    expect(completed.html).toContain('Status: Completed');
    expect(completed.html).toContain('&#9679; Completed');
    expect(completed.html).toContain('19 Dec, 11:05 am');
  });

  it('leaves other emails without the three-step strip', () => {
    const reported = renderEmailTemplate('report-uncleaned', ctx)!;
    expect(reported.html).not.toContain('&#9679;');
  });
});

describe('EmailNotifier sends to the student', () => {
  const logs = new Map<string, { status: string }>();
  const prisma = {
    request: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'req-1',
        roomId: 'room-1',
        blockId: 'blk-1',
        createdById: 'stu-1',
        floor: 2,
        serviceType: 'ROOM_CLEANING',
        slotStart: '10:00',
        slotEnd: '10:30',
        closeReason: null,
        completedByRole: 'CLEANER',
        completedAt: new Date('2026-12-19T05:35:00Z'),
        room: { id: 'room-1', number: '204', block: { name: 'A' } },
        block: { name: 'A' },
        assignedCleaner: { name: 'Ramesh Kumar' },
      }),
    },
    studentProfile: {
      findMany: vi.fn().mockResolvedValue([
        { user: { emailEnc: encrypt('rahul@vitstudent.ac.in'), isActive: true } },
      ]),
    },
    user: { findUnique: vi.fn(), findMany: vi.fn().mockResolvedValue([]) },
    notificationLog: {
      findUnique: vi.fn(async ({ where }: { where: { dedupeKey: string } }) => logs.get(where.dedupeKey) ?? null),
      upsert: vi.fn(async ({ where, create }: { where: { dedupeKey: string }; create: { status: string } }) => {
        logs.set(where.dedupeKey, { status: create.status });
      }),
    },
  };

  beforeEach(() => {
    logs.clear();
    sendMail.mockClear();
    setEnv();
  });

  it('emails only when completed, and never twice', async () => {
    const notifier = new EmailNotifier(prisma as never);
    await notifier.notify('new-request', { requestId: 'req-1', roomId: 'room-1' });
    await notifier.notify('assign', { requestId: 'req-1', roomId: 'room-1' });
    expect(sendMail).not.toHaveBeenCalled();

    await notifier.notify('completed', { requestId: 'req-1', roomId: 'room-1' });
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe('rahul@vitstudent.ac.in');
    expect(sendMail.mock.calls[0][0].subject).toBe('CleanVIT: Cleaning completed (Block A, Room 204)');

    // The cleaner marks it done and the student then confirms: still one completed email.
    await notifier.notify('completed', { requestId: 'req-1', roomId: 'room-1' });
    expect(sendMail).toHaveBeenCalledTimes(1);
  });

  it('sends to the student, from the configured sender address', async () => {
    process.env.EMAIL_FROM = 'CleanVIT <meenatchisundaram.s2026@vitstudent.ac.in>';
    resetEnvCache();
    await new EmailNotifier(prisma as never).notify('completed', { requestId: 'req-1', roomId: 'room-1' });
    expect(sendMail).toHaveBeenCalledTimes(1);
    expect(sendMail.mock.calls[0][0].to).toBe('rahul@vitstudent.ac.in');
    expect(sendMail.mock.calls[0][0].from).toBe('CleanVIT <meenatchisundaram.s2026@vitstudent.ac.in>');
    delete process.env.EMAIL_FROM;
  });

  it('logs instead of sending when SMTP is not set up', async () => {
    process.env.SMTP_HOST = '';
    resetEnvCache();
    await new EmailNotifier(prisma as never).notify('completed', { requestId: 'req-1', roomId: 'room-1' });
    expect(sendMail).not.toHaveBeenCalled();
    expect([...logs.values()][0]).toEqual({ status: 'SKIPPED' });
  });
});

describe('EmailNotifier sends to every roommate', () => {
  const logs = new Map<string, { status: string }>();
  const mkUser = (email: string) => ({ emailEnc: encrypt(email), isActive: true });
  const profiles = [
    { roomId: 'room-1', status: 'VERIFIED', user: mkUser('rahul@vitstudent.ac.in') },
    { roomId: 'room-1', status: 'VERIFIED', user: mkUser('amit@vitstudent.ac.in') },
    { roomId: 'room-1', status: 'PENDING_APPROVAL', user: mkUser('pending@vitstudent.ac.in') },
    { roomId: 'room-1', status: 'REJECTED', user: mkUser('rejected@vitstudent.ac.in') },
    { roomId: 'room-1', status: 'VERIFIED', user: { emailEnc: encrypt('gone@vitstudent.ac.in'), isActive: false } },
    { roomId: 'room-2', status: 'VERIFIED', user: mkUser('other@vitstudent.ac.in') },
  ];
  const prisma = {
    request: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'req-2', roomId: 'room-1', blockId: 'blk-1', createdById: 'stu-1', floor: 2,
        serviceType: 'ROOM_CLEANING', slotStart: '10:00', slotEnd: '10:30', closeReason: null,
        completedByRole: 'CLEANER', completedAt: new Date('2026-12-19T05:35:00Z'),
        room: { id: 'room-1', number: '232', block: { name: 'M' } }, block: { name: 'M' },
        assignedCleaner: { name: 'Ramesh Kumar' },
      }),
    },
    studentProfile: {
      findMany: vi.fn(async ({ where }: { where: { roomId: string; status: string } }) =>
        profiles.filter((p) => p.roomId === where.roomId && p.status === where.status)),
    },
    user: { findUnique: vi.fn().mockResolvedValue(mkUser('rahul@vitstudent.ac.in')), findMany: vi.fn().mockResolvedValue([]) },
    notificationLog: {
      findUnique: vi.fn(async ({ where }: { where: { dedupeKey: string } }) => logs.get(where.dedupeKey) ?? null),
      upsert: vi.fn(async ({ where, create }: { where: { dedupeKey: string }; create: { status: string } }) => {
        logs.set(where.dedupeKey, { status: create.status });
      }),
    },
  };

  beforeEach(() => {
    logs.clear();
    sendMail.mockClear();
    setEnv();
  });

  it('emails every approved student in the same block and room, once each, and nobody else', async () => {
    const notifier = new EmailNotifier(prisma as never);
    await notifier.notify('completed', { requestId: 'req-2', roomId: 'room-1' });
    const to = sendMail.mock.calls.map((c) => c[0].to).sort();
    expect(to).toEqual(['amit@vitstudent.ac.in', 'rahul@vitstudent.ac.in']);

    await notifier.notify('completed', { requestId: 'req-2', roomId: 'room-1' });
    expect(sendMail).toHaveBeenCalledTimes(2);
  });
});
