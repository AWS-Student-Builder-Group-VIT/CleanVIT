import type { Prisma, PrismaClient } from '@prisma/client';

type Db = PrismaClient | Prisma.TransactionClient;

export interface BusyWindow {
  dayOfWeek: number;
  startMinute: number;
  endMinute: number;
}

export interface RoomTimetableSummary {
  /** Approved students in the room (the asking student is always counted). */
  roommates: number;
  /** How many of them have uploaded a timetable. */
  uploaded: number;
  selfUploaded: boolean;
  /** One list of class times per person who uploaded, in no particular order: no names, no course details. */
  schedules: BusyWindow[][];
}

/** A cleaning slot may not sit this close to anyone's class. */
export const CLASS_BUFFER_MINUTES = 10;

/** Merges overlapping or touching windows on the same weekday. */
export function mergeWindows(windows: BusyWindow[]): BusyWindow[] {
  const sorted = [...windows].sort((a, b) => a.dayOfWeek - b.dayOfWeek || a.startMinute - b.startMinute);
  const out: BusyWindow[] = [];
  for (const w of sorted) {
    const last = out[out.length - 1];
    if (last && last.dayOfWeek === w.dayOfWeek && w.startMinute <= last.endMinute) {
      last.endMinute = Math.max(last.endMinute, w.endMinute);
    } else {
      out.push({ ...w });
    }
  }
  return out;
}

const toMinutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5));

/** Monday = 1 ... Sunday = 7, for a YYYY-MM-DD date. */
export function weekdayOf(date: string): number {
  const d = new Date(`${date}T12:00:00Z`).getUTCDay();
  return d === 0 ? 7 : d;
}

/** True when the slot overlaps (with a small buffer) one person's classes. Weekends are never busy. */
export function slotClashes(busy: BusyWindow[], date: string, start: string, end: string): boolean {
  const weekday = weekdayOf(date);
  if (weekday > 5) return false;
  const s = toMinutes(start);
  const e = toMinutes(end);
  return busy.some(
    (w) => w.dayOfWeek === weekday && s < w.endMinute + CLASS_BUFFER_MINUTES && e > w.startMinute - CLASS_BUFFER_MINUTES,
  );
}

/**
 * A slot is unavailable only when everyone in the room who uploaded a timetable has class then
 * ("none of them is available"). While nobody has uploaded, nothing is blocked.
 */
export function slotUnavailable(schedules: BusyWindow[][], date: string, start: string, end: string): boolean {
  return schedules.length > 0 && schedules.every((busy) => slotClashes(busy, date, start, end));
}

/** Who is in the room, who has uploaded, and the combined class times of everyone who has. */
export async function roomTimetableSummary(
  db: Db,
  userId: string,
  roomId: string | null,
): Promise<RoomTimetableSummary> {
  const ids = new Set<string>([userId]);
  if (roomId) {
    const mates = await db.studentProfile.findMany({
      where: { roomId, status: 'VERIFIED' },
      select: { userId: true },
    });
    for (const m of mates) ids.add(m.userId);
  }
  const timetables = await db.studentTimetable.findMany({
    where: { userId: { in: [...ids] } },
    select: { userId: true, entries: { select: { dayOfWeek: true, startMinute: true, endMinute: true } } },
  });
  return {
    roommates: ids.size,
    uploaded: timetables.length,
    selfUploaded: timetables.some((t) => t.userId === userId),
    schedules: timetables.map((t) => mergeWindows(t.entries)),
  };
}
