import { t } from './i18n'

/** "A-block" -> "A": the short name people type and tap. */
export const blockCode = (name: string) => name.replace(/-block$/i, '')

/** The username a block's own supervisor account gets, e.g. A -> supA. The sign-in page uses the same rule. */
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

const TOP_FLOOR = 30
/** The floor in a room number: 418 is on floor 4, 1105 on 11, G04 on the ground. Same as the server. */
export function floorOf(number: string) {
  const digits = number.replace(/\D/g, '')
  if (number.startsWith('G')) return 0
  return digits ? Number(digits.slice(0, -2) || 0) : 1
}

/** "418" is room 18 of row "4", "G04" is room 4 of row "G". */
function splitRoom(number: string) {
  const m = /^(.*?)(\d{1,2})(\D*)$/.exec(number)
  return m ? { row: `${m[1]}|${m[2]!.length}|${m[3]}`, n: Number(m[2]) } : null
}

/**
 * Says why a room can't be in this block, or null when it can. Same rule as the server: the saved
 * rooms are the limit, so a new one must sit between the first and last room of a floor.
 */
export function roomChecker(saved: string[]): (number: string) => string | null {
  const known = new Set(saved)
  const rows = new Map<string, { first: string; last: string; min: number; max: number; floor: number }>()
  for (const number of saved) {
    const part = splitRoom(number)
    if (!part) continue
    const row = rows.get(part.row)
    if (!row) rows.set(part.row, { first: number, last: number, min: part.n, max: part.n, floor: floorOf(number) })
    else if (part.n < row.min) Object.assign(row, { min: part.n, first: number })
    else if (part.n > row.max) Object.assign(row, { max: part.n, last: number })
  }
  return (number) => {
    if (known.has(number)) return null
    const part = splitRoom(number)
    if (!saved.length) return part && part.n > 0 && floorOf(number) <= TOP_FLOOR ? null : t('{room} is not a room number. They look like 418 or G04, up to floor {n}.', { room: number, n: TOP_FLOOR })
    const row = part && rows.get(part.row)
    if (row && part.n >= row.min && part.n <= row.max) return null
    const near = row ?? (part && [...rows.values()].find((r) => r.floor === floorOf(number)))
    if (near) return t('This block has no room {room}. That floor has {first} to {last}.', { room: number, first: near.first, last: near.last })
    return t('This block has no room {room}. {floors}', { room: number, floors: floorsText(saved) })
  }
}

/** "Its floors are ground to 17." */
export function floorsText(rooms: string[]) {
  const floors = rooms.map(floorOf)
  const [low, high] = [Math.min(...floors), Math.max(...floors)].map((f) => (f === 0 ? t('ground') : String(f)))
  return low === high ? t('Its only floor is {floor}.', { floor: low! }) : t('Its floors are {from} to {to}.', { from: low!, to: high! })
}

/** The shortest way to type these rooms: "501-545", or the full list when a dash can't cover them. */
export function typeRooms(numbers: string[]) {
  const range = `${numbers[0]}-${numbers.at(-1)}`
  const covered = new Set(parseRooms(range).numbers)
  return numbers.length > 1 && numbers.every((n) => covered.has(n)) ? range : numbers.join(', ')
}
