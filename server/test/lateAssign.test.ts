import { describe, expect, it, vi } from 'vitest';

// The Prisma client is generated at install time; the state machine only needs the error class here.
vi.mock('@prisma/client', () => ({ Prisma: { PrismaClientKnownRequestError: class extends Error {} } }));

import { transition } from '../src/modules/requests/stateMachine.js';
import { slotEndInstant } from '../src/modules/jobs/autoClose.js';

const istNow = () => new Date(Date.now() + 5.5 * 3600_000).toISOString();
const actor = { type: 'SUPERVISOR' as const, userId: 'sup', blockId: 'b1' };

function fake(slotDate: Date, slotEnd: string) {
  const updateMany = vi.fn().mockResolvedValue({ count: 1 });
  const tx = {
    request: {
      findUnique: vi.fn().mockResolvedValue({
        id: 'r1', status: 'PENDING', blockId: 'b1', roomId: 'room-1', room: { blockId: 'b1' },
        slotDate, slotStart: '00:00', slotEnd, backupSlotDate: null,
        assignedNote: null, workerName: null, workerEmpId: null, assignedCleanerId: null,
      }),
      updateMany,
    },
    requestEvent: { create: vi.fn() },
    assignmentHistory: { updateMany: vi.fn(), create: vi.fn() },
    user: { findUnique: vi.fn() },
  };
  return { prisma: { $transaction: async (cb: (t: unknown) => unknown) => cb(tx) }, updateMany };
}

describe('assigning a request whose slot has ended', () => {
  it('is refused, and nothing is saved', async () => {
    const { prisma, updateMany } = fake(new Date('2020-01-01T00:00:00Z'), '00:15');
    await expect(transition(prisma as never, 'r1', 'assign', actor, { workerName: 'A', workerEmpId: 'HK1' })).rejects.toMatchObject({ code: 'SLOT_PASSED' });
    expect(updateMany).not.toHaveBeenCalled();
  });

  it('is refused for a slot that ended earlier today', async () => {
    const day = istNow().slice(0, 10);
    const { prisma } = fake(new Date(`${day}T00:00:00Z`), '00:00');
    await expect(transition(prisma as never, 'r1', 'assign', actor, {})).rejects.toMatchObject({ code: 'SLOT_PASSED' });
  });

  it('still works while the slot has not ended', async () => {
    const day = new Date(Date.now() + 5.5 * 3600_000 + 86_400_000).toISOString().slice(0, 10);
    const { prisma, updateMany } = fake(new Date(`${day}T00:00:00Z`), '10:15');
    await transition(prisma as never, 'r1', 'assign', actor, { workerName: 'A', workerEmpId: 'HK1' }).catch(() => undefined);
    expect(updateMany).toHaveBeenCalled();
  });

  it('computes slotEndInstant in IST for expiration checks', () => {
    const ended = slotEndInstant(new Date('2026-12-22T00:00:00.000Z'), '11:00');
    expect(ended.toISOString()).toBe('2026-12-22T05:30:00.000Z');
  });
});
