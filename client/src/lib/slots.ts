import type { CleaningRequest } from './types'

/** True once the request's booked slot has started: nobody can be newly assigned to it any more. */
export function slotEnded(r: CleaningRequest, now = Date.now()) {
  return !!(r.slotDate && r.slotStart && new Date(`${r.slotDate.slice(0, 10)}T${r.slotStart}:00+05:30`).getTime() <= now)
}

export function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return [...groups.entries()]
}
