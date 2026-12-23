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
