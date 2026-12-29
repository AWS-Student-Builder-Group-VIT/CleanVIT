import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

const sendNotification = vi.hoisted(() => vi.fn().mockResolvedValue({}));
const sendMail = vi.hoisted(() => vi.fn().mockResolvedValue({}));
vi.mock('web-push', () => ({ default: { setVapidDetails: () => undefined, sendNotification } }));
vi.mock('nodemailer', () => ({ default: { createTransport: () => ({ sendMail }) } }));

import { PrismaClient } from '@prisma/client';
import { resetEnvCache } from '../src/config/env.js';
import { encrypt } from '../src/lib/crypto.js';
import { EmailNotifier } from '../src/modules/notifications/email.js';
import { PushNotifier } from '../src/modules/notifications/push.js';
import { createBlockAndRoom, createStaff, createStudent, resetDb } from './helpers/factories.js';
import { setupTestEnv } from './helpers/testEnv.js';

describe('Supervisors hear about every block they look after', () => {
  let prisma: PrismaClient;
  /** One request in each of the blocks A, B and C. */
  const requests: Record<string, string> = {};

  /** Names of the phones a new request in `block` was sent to. */
  const phonesFor = async (block: string, event: 'new-request' | 'follow-up-request' = 'new-request') => {
    sendNotification.mockClear();
    await new PushNotifier(prisma).notify(event, { requestId: requests[block]! });
    return sendNotification.mock.calls.map(([sub]) => (sub as { endpoint: string }).endpoint.split('/').pop()).sort();
  };

  beforeAll(async () => {
    setupTestEnv();
    process.env.VAPID_PUBLIC_KEY = 'test-public';
    process.env.VAPID_PRIVATE_KEY = 'test-private';
    process.env.SMTP_HOST = 'smtp.test';
    resetEnvCache();
    prisma = new PrismaClient();
    await prisma.$connect();
  });

  beforeEach(async () => {
    await resetDb(prisma);
    const blocks: Record<string, string> = {};
    for (const name of ['A', 'B', 'C']) {
      const { block, room } = await createBlockAndRoom(prisma, name, '201');
      blocks[name] = block.id;
      const student = await createStudent(prisma, { email: `student.${name.toLowerCase()}2026@vitstudent.ac.in`, roomId: room.id });
      const request = await prisma.request.create({
        data: { serviceType: 'ROOM_CLEANING', floor: 2, blockId: block.id, roomId: room.id, createdById: student.id },
      });
      requests[name] = request.id;
    }

    const staff = async (username: string, main: string, extra: string[], isActive = true) => {
      const user = await createStaff(prisma, { role: 'SUPERVISOR', username, blockId: blocks[main], isActive });
      await prisma.user.update({ where: { id: user.id }, data: { emailEnc: encrypt(`${username}@vit.ac.in`) } });
      await prisma.supervisorBlock.createMany({ data: extra.map((b) => ({ userId: user.id, blockId: blocks[b]! })) });
      await prisma.pushSubscription.create({
        data: { userId: user.id, endpoint: `https://fcm.googleapis.com/${username}`, p256dh: 'k', auth: 'a' },
      });
    };
    // The app also lists the main block among a supervisor's blocks, so A is there twice for ravi.
    await staff('ravi', 'A', ['A', 'B']);
    await staff('mani', 'C', ['C']);
    await staff('left', 'A', ['A', 'B', 'C'], false);
  });

  afterAll(async () => {
    delete process.env.VAPID_PUBLIC_KEY;
    delete process.env.VAPID_PRIVATE_KEY;
    delete process.env.SMTP_HOST;
    resetEnvCache();
    await prisma.$disconnect();
  });

  it('sends one phone notification for the main block and for an extra block', async () => {
    expect(await phonesFor('A')).toEqual(['ravi']);
    expect(await phonesFor('B')).toEqual(['ravi']);
  });

  it('sends one for a follow-up after "not cleaned" too', async () => {
    expect(await phonesFor('B', 'follow-up-request')).toEqual(['ravi']);
  });

  it('leaves out blocks they do not look after, and supervisors who are turned off', async () => {
    expect(await phonesFor('C')).toEqual(['mani']);
  });

  it('emails them about a room reported not clean in an extra block', async () => {
    sendMail.mockClear();
    await new EmailNotifier(prisma).notify('report-uncleaned', { requestId: requests.B! });
    const to = JSON.stringify(sendMail.mock.calls);
    expect(to).toContain('ravi@vit.ac.in');
    expect(to).not.toContain('mani@vit.ac.in');
    expect(to).not.toContain('left@vit.ac.in');
  });
});
