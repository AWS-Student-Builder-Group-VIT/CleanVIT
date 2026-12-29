import { t } from './i18n'

/** "mh a", "MHA", "MH-A" and "MH A-block" all mean block MH A. Same as the server. */
export const cleanBlockName = (raw: string) =>
  raw
    .trim()
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .replace(/[\s-]*BLOCK$/, '')
    .trim()
    .replace(/^(MH|LH)[\s-]*(?=\S)/, '$1 ')

/** The men's and ladies' hostels both have an A block, so a name always starts with its hostel. */
export const HOSTELS = ['MH', 'LH'] as const
export type Hostel = (typeof HOSTELS)[number]
export const isHostel = (value: string | undefined): value is Hostel => value === 'MH' || value === 'LH'
/** The hostel in a block's name; null for one from before names said so. */
export const hostelOf = (name: string) => HOSTELS.find((h) => name.startsWith(`${h} `)) ?? null
/** What was typed next to the MH/LH choice, as a full name. Typing "LH A" there wins over the choice. */
export const fullBlockName = (hostel: Hostel, typed: string) => (hostelOf(cleanBlockName(typed)) ? cleanBlockName(typed) : cleanBlockName(`${hostel} ${typed}`))

export function blockNameProblem(name: string): string | null {
  if (/^(MH|LH) [A-Z0-9][A-Z0-9 &-]{0,9}$/.test(name)) return null
  if (/^[A-Z0-9][A-Z0-9 &-]{0,9}$/.test(name) && !/^(MH|LH)/.test(name)) return t('Write MH {name} or LH {name}', { name })
  return t('A block name is MH or LH, then up to 10 letters or numbers, like MH A.')
}

/** Short old names ("A") read better as "A-block"; "MH A" is shown as it is. */
export const blockLabel = (name: string) => (/^[A-Z0-9]{1,3}$/i.test(name) ? `${name.toUpperCase()}-block` : name)

/** "A-block" -> "A": the short name people type and tap. */
export const blockCode = (name: string) => name.replace(/-block$/i, '')

/** The username a block's own supervisor account gets, e.g. MH A -> supMHA. A renamed block keeps its old one. */
export const blockUsername = (code: string) => `sup${code.replace(/[^A-Za-z0-9]/g, '')}`

const MAX_ROOMS = 3000

/**
 * Reads typed room numbers: "101, 102, G04" and ranges like "301-320".
 * Returns the bits it could not read, so the person can fix them.
 */
export function parseRooms(text: string): { numbers: string[]; bad: string[] } {
  const numbers = new Set<string>()
  const bad: string[] = []
  const cleaned = text.toUpperCase().replace(/\s*[-–]\s*/g, '-')
  for (const part of cleaned.split(/[\s,;]+/).filter(Boolean)) {
    const range = /^([A-Z]*)(\d+)-([A-Z]*)(\d+)$/.exec(part)
    if (range) {
      const [, prefix = '', from = '', prefix2 = '', to = ''] = range
      const count = Number(to) - Number(from) + 1
      if ((prefix2 && prefix2 !== prefix) || count < 1 || count > 500) bad.push(part)
      else for (let n = Number(from); n <= Number(to); n++) numbers.add(prefix + String(n).padStart(from.length, '0'))
    } else if (/^[A-Z0-9][A-Z0-9-]{0,19}$/.test(part)) numbers.add(part)
    else bad.push(part)
  }
  if (numbers.size > MAX_ROOMS) return { numbers: [], bad: [text.slice(0, 30)] }
  return { numbers: [...numbers], bad }
}

/** The floor a room number suggests: 418 is on floor 4, 1105 on 11, G04 on the ground. The saved floor wins over it. */
export function floorOf(number: string) {
  const digits = number.replace(/\D/g, '')
  if (number.startsWith('G')) return 0
  return digits ? Number(digits.slice(0, -2) || 0) : 1
}

export const floorName = (floor: number) => (floor === 0 ? t('Ground floor') : t('Floor {n}', { n: floor }))
export const floorsName = (from: number, to: number) => (from === to ? floorName(from) : t('Floors {from} to {to}', { from, to }))

export const MAX_FLOOR = 99

/** "3", "Floor 3", "G", "Ground": a floor as people write it. Null when it isn't one. */
export function parseFloor(raw: string): number | null {
  const text = raw.trim().toUpperCase().replace(/\s*FLOOR\s*/, '')
  if (/^(G|GF|GROUND)$/.test(text)) return 0
  return /^\d{1,2}$/.test(text) ? Number(text) : null
}

/** "2 to 4", "G-2" or just "3": the floors someone works on. Null when it isn't that. */
export function parseFloors(raw: string): { minFloor: number; maxFloor: number } | null {
  const [from = '', to = from, more] = raw.replace(/floors?/gi, '').split(/-|–|\bto\b/i)
  const [minFloor, maxFloor] = [parseFloor(from), parseFloor(to)]
  return more === undefined && minFloor !== null && maxFloor !== null && minFloor <= maxFloor ? { minFloor, maxFloor } : null
}

export interface SavedRoom {
  number: string
  floor: number
}

/** "418" is room 18 of row "4", "G04" is room 4 of row "G". */
function splitRoom(number: string) {
  const m = /^(.*?)(\d{1,2})(\D*)$/.exec(number)
  return m ? { row: `${m[1]}|${m[2]!.length}|${m[3]}`, n: Number(m[2]) } : null
}

/** The floor of a room nobody gave one for, worked out from the rooms next to it. Same rule as the server. */
export function floorFinder(saved: SavedRoom[]): (number: string) => number {
  const rows = new Map<string, { guess: number; floor: number }>()
  for (const r of saved) {
    const part = splitRoom(r.number)
    if (part && !rows.has(part.row)) rows.set(part.row, { guess: floorOf(r.number), floor: r.floor })
  }
  return (number) => {
    const same = rows.get(splitRoom(number)?.row ?? '')
    if (same) return same.floor
    const guess = floorOf(number)
    if (guess === 0) return 0
    const near = [...rows.values()].filter((r) => r.guess > 0).sort((a, b) => Math.abs(a.guess - guess) - Math.abs(b.guess - guess))[0]
    return Math.max(0, near ? guess + near.floor - near.guess : guess)
  }
}

/** Why this can't be a room number at all, in any block. */
export function roomNumberProblem(number: string): string | null {
  const part = splitRoom(number)
  return part && part.n > 0 && floorOf(number) <= MAX_FLOOR ? null : t('{room} is not a room number. They look like 418 or G04.', { room: number })
}

/**
 * Says why a room isn't in this block, or null when it can be. Same rule as the server: the saved
 * rooms are the limit, so another one must sit between the first and last room of a row.
 */
export function roomChecker(saved: SavedRoom[]): (number: string) => string | null {
  const known = new Set(saved.map((r) => r.number))
  const rows = new Map<string, { first: string; last: string; min: number; max: number; floor: number }>()
  for (const { number, floor } of saved) {
    const part = splitRoom(number)
    if (!part) continue
    const row = rows.get(part.row)
    if (!row) rows.set(part.row, { first: number, last: number, min: part.n, max: part.n, floor })
    else if (part.n < row.min) Object.assign(row, { min: part.n, first: number })
    else if (part.n > row.max) Object.assign(row, { max: part.n, last: number })
  }
  const floorFor = floorFinder(saved)
  return (number) => {
    if (known.has(number)) return null
    if (!saved.length) return roomNumberProblem(number)
    const part = splitRoom(number)
    const row = part && rows.get(part.row)
    if (row && part.n >= row.min && part.n <= row.max) return null
    const near = row ?? (part && [...rows.values()].find((r) => r.floor === floorFor(number)))
    if (near) return t('This block has no room {room}. That floor has {first} to {last}.', { room: number, first: near.first, last: near.last })
    return t('This block has no room {room}. {floors}', { room: number, floors: floorsText(saved.map((r) => r.floor)) })
  }
}

/** "Its floors are ground to 17." */
function floorsText(floors: number[]) {
  const [low, high] = [Math.min(...floors), Math.max(...floors)].map((f) => (f === 0 ? t('ground') : String(f)))
  return low === high ? t('Its only floor is {floor}.', { floor: low! }) : t('Its floors are {from} to {to}.', { from: low!, to: high! })
}

/** The shortest way to type these rooms: "501-545", or the full list when a dash can't cover them. */
export function typeRooms(numbers: string[]) {
  const range = `${numbers[0]}-${numbers.at(-1)}`
  const covered = new Set(parseRooms(range).numbers)
  return numbers.length > 1 && numbers.every((n) => covered.has(n)) ? range : numbers.join(', ')
}
