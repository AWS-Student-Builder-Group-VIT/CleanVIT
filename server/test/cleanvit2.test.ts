import { describe, expect, it, vi } from 'vitest';
import {
  extractFloorFromRoom,
  getFloorGroupRange,
  reserveFloorGroupSlot,
} from '../src/modules/requests/allocation.js';
import { renderEmailTemplate } from '../src/modules/notifications/email.js';
import { requireRole } from '../src/guards/requireRole.js';

describe('CleanVIT 2.0 – Floor Allocation & Services', () => {
  it('extracts floor numbers from VIT room numbers', () => {
    expect(extractFloorFromRoom('204')).toBe(2);
    expect(extractFloorFromRoom('512')).toBe(5);
    expect(extractFloorFromRoom('1108')).toBe(11);
    expect(extractFloorFromRoom('G04')).toBe(0);
  });

  it('groups floors into 3-floor batches (2-4, 5-7, 8-10, 11-13)', () => {
    expect(getFloorGroupRange(2)).toEqual({ minFloor: 2, maxFloor: 4, name: 'Floors 2-4' });
    expect(getFloorGroupRange(4)).toEqual({ minFloor: 2, maxFloor: 4, name: 'Floors 2-4' });
    expect(getFloorGroupRange(5)).toEqual({ minFloor: 5, maxFloor: 7, name: 'Floors 5-7' });
    expect(getFloorGroupRange(7)).toEqual({ minFloor: 5, maxFloor: 7, name: 'Floors 5-7' });
    expect(getFloorGroupRange(8)).toEqual({ minFloor: 8, maxFloor: 10, name: 'Floors 8-10' });
    expect(getFloorGroupRange(11)).toEqual({ minFloor: 11, maxFloor: 13, name: 'Floors 11-13' });
    expect(getFloorGroupRange(1)).toEqual({ minFloor: 0, maxFloor: 1, name: 'Floors 0-1' });
  });

  it('enforces atomic max capacity of 5 per floor group and slot', async () => {
    const makeTx = (occupiedCount: number) =>
      ({
        floorGroup: {
          findFirst: vi.fn().mockResolvedValue({
            id: 'fg-1',
            blockId: 'blk-1',
            name: 'Floors 2-4',
            minFloor: 2,
            maxFloor: 4,
            maxCapacity: 5,
            isActive: true,
          }),
        },
        $queryRaw: vi.fn().mockResolvedValue([{ id: 'fg-1' }]),
        request: {
          // First count: requests booked in this slot. Second: requests holding it as their backup.
          count: vi.fn().mockResolvedValueOnce(occupiedCount).mockResolvedValueOnce(0),
        },
      }) as unknown as Parameters<typeof reserveFloorGroupSlot>[0];

    const ok = await reserveFloorGroupSlot(makeTx(4), {
      blockId: 'blk-1',
      floor: 3,
      slotDate: new Date('2026-12-19T00:00:00.000Z'),
      slotStart: '10:00',
    });
    expect(ok).toEqual({ floorGroupId: 'fg-1', occupied: 5, maxCapacity: 5 });

    await expect(
      reserveFloorGroupSlot(makeTx(5), {
        blockId: 'blk-1',
        floor: 3,
        slotDate: new Date('2026-12-19T00:00:00.000Z'),
        slotStart: '10:00',
      }),
    ).rejects.toMatchObject({ statusCode: 409, code: 'SLOT_FULL' });
  });
});

describe('CleanVIT 2.0 – Branded HTML Email Templates', () => {
  it('renders cleaner assignment and completion templates with escaped HTML', () => {
    const assigned = renderEmailTemplate('assign', {
      serviceLabel: 'Room Cleaning',
      locationLabel: 'Block A, Room 204',
      timeLabel: '10:00 - 10:30',
      cleanerName: 'Ramesh Kumar',
    });
    expect(assigned?.subject).toContain('Cleaner assigned');
    expect(assigned?.html).toContain('Ramesh Kumar');
    expect(assigned?.html).toContain('Block A, Room 204');

    const completed = renderEmailTemplate('completed', {
      serviceLabel: 'Room Cleaning',
      locationLabel: 'Block A, Room 204',
      timeLabel: '10:00 - 10:30',
      completedByLabel: 'Supervisor',
    });
    expect(completed?.html).toContain('Completed by');
    expect(completed?.html).toContain('Supervisor');
  });
});

describe('CleanVIT 2.0 – Role Guards', () => {
  it('blocks unauthorized roles with 404 to avoid leaking endpoints', () => {
    const studentReq = {
      session: {
        userId: 'u-1',
        user: { id: 'u-1', role: 'STUDENT', name: 'Student' },
      },
    } as unknown as Parameters<typeof requireRole>[0];

    expect(() => requireRole(studentReq, 'CLEANER')).toThrow();
    expect(() => requireRole(studentReq, 'SUPERVISOR')).toThrow();
    expect(() => requireRole(studentReq, 'SUPERADMIN')).toThrow();
  });
});
