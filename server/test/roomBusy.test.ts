import { describe, expect, it } from 'vitest';
import { mergeWindows, roomTimetableSummary, slotClashes, slotUnavailable } from '../src/modules/timetable/roomBusy.js';

// 2026-12-28 is a Monday, 2026-12-26 a Saturday.
const busy = [{ dayOfWeek: 1, startMinute: 9 * 60, endMinute: 10 * 60 }];

describe('slotClashes', () => {
  it('blocks a slot that overlaps a class, including the 10-minute buffer', () => {
    expect(slotClashes(busy, '2026-12-28', '09:30', '09:45')).toBe(true);
    expect(slotClashes(busy, '2026-12-28', '10:00', '10:15')).toBe(true);
    expect(slotClashes(busy, '2026-12-28', '08:45', '08:55')).toBe(true);
  });
  it('allows a slot clear of every class, and other weekdays and weekends', () => {
    expect(slotClashes(busy, '2026-12-28', '10:15', '10:30')).toBe(false);
    expect(slotClashes(busy, '2026-12-29', '09:30', '09:45')).toBe(false);
    expect(slotClashes([{ dayOfWeek: 6, startMinute: 0, endMinute: 1440 }], '2026-12-26', '09:30', '09:45')).toBe(false);
  });
});

describe('mergeWindows', () => {
  it('merges overlapping windows on the same day only', () => {
    expect(mergeWindows([
      { dayOfWeek: 1, startMinute: 540, endMinute: 600 },
      { dayOfWeek: 1, startMinute: 590, endMinute: 660 },
      { dayOfWeek: 2, startMinute: 540, endMinute: 600 },
    ])).toEqual([
      { dayOfWeek: 1, startMinute: 540, endMinute: 660 },
      { dayOfWeek: 2, startMinute: 540, endMinute: 600 },
    ]);
  });
});

describe('roomTimetableSummary', () => {
  it('counts approved roommates, who uploaded, and merges their classes', async () => {
    let asked: unknown;
    const db = {
      studentProfile: { findMany: async (a: unknown) => { asked = a; return [{ userId: 'me' }, { userId: 'b' }, { userId: 'c' }]; } },
      studentTimetable: {
        findMany: async () => [
          { userId: 'b', entries: [{ dayOfWeek: 1, startMinute: 540, endMinute: 600 }] },
          { userId: 'me', entries: [{ dayOfWeek: 1, startMinute: 580, endMinute: 640 }] },
        ],
      },
    };
    const out = await roomTimetableSummary(db as never, 'me', 'room-1');
    expect(asked).toEqual({ where: { roomId: 'room-1', status: 'VERIFIED' }, select: { userId: true } });
    expect(out).toEqual({
      roommates: 3,
      uploaded: 2,
      selfUploaded: true,
      schedules: [[{ dayOfWeek: 1, startMinute: 540, endMinute: 600 }], [{ dayOfWeek: 1, startMinute: 580, endMinute: 640 }]],
    });
  });
});

describe('slotUnavailable', () => {
  const a = [{ dayOfWeek: 1, startMinute: 540, endMinute: 600 }];
  const b = [{ dayOfWeek: 1, startMinute: 540, endMinute: 660 }];
  it('blocks a slot only when everyone who uploaded has class then', () => {
    expect(slotUnavailable([a, b], '2026-12-28', '09:15', '09:30')).toBe(true);
  });
  it('keeps the slot open if any uploader is free', () => {
    expect(slotUnavailable([a, b], '2026-12-28', '10:30', '10:45')).toBe(false);
  });
  it('blocks nothing while nobody has uploaded', () => {
    expect(slotUnavailable([], '2026-12-28', '09:15', '09:30')).toBe(false);
  });
});
