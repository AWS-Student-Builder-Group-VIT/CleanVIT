import type { CleaningRequest } from './types'

/** When the request's booked slot starts (slots are in India time). Null without a slot. */
export function slotStartAt(r: Pick<CleaningRequest, 'slotDate' | 'slotStart'>) {
  return r.slotDate && r.slotStart ? `${r.slotDate.slice(0, 10)}T${r.slotStart}:00+05:30` : null
}

/** True once the request's booked slot has started: nobody can be newly assigned to it any more. */
export function slotEnded(r: CleaningRequest, now = Date.now()) {
  const at = slotStartAt(r)
  return !!at && Date.parse(at) <= now
}

/** True while the booked slot is still ahead: nobody can say yet whether the room was cleaned. Same rule as the server. */
export function slotAhead(r: Pick<CleaningRequest, 'slotDate' | 'slotStart'>, now = Date.now()) {
  const at = slotStartAt(r)
  return !!at && Date.parse(at) > now
}

export function groupBy<T>(items: T[], key: (item: T) => string): [string, T[]][] {
  const groups = new Map<string, T[]>()
  for (const item of items) groups.set(key(item), [...(groups.get(key(item)) ?? []), item])
  return [...groups.entries()]
}
