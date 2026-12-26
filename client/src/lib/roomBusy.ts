import type { RoomTimetable } from './types'

/** A cleaning slot may not sit this close to a class. */
const BUFFER_MINUTES = 10
const minutes = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))

/**
 * True when none of the people in the room who uploaded a timetable is free: everyone of them has a class
 * (plus a 10-minute buffer) overlapping the slot. Weekends are never busy, and nothing is blocked until someone uploads.
 */
export function slotClashes(schedules: RoomTimetable['schedules'] | undefined, date: string, slot: { startTime: string; endTime: string }): boolean {
  if (!schedules?.length) return false
  const jsDay = new Date(date + 'T12:00:00').getDay()
  const weekday = jsDay === 0 ? 7 : jsDay
  if (weekday > 5) return false
  const start = minutes(slot.startTime)
  const end = minutes(slot.endTime)
  return schedules.every((busy) => busy.some((w) => w.dayOfWeek === weekday && start < w.endMinute + BUFFER_MINUTES && end > w.startMinute - BUFFER_MINUTES))
}
