import type { Block, StudentRow } from './api'

/**
 * Reads one student's allotment out of the plain text of a letter.
 * VIT's letters vary, so this looks for the usual labels and patterns; every field
 * stays editable on screen before a QR is made.
 */
export function parseAllotment(text: string): StudentRow {
  const flat = text.replace(/\u00a0/g, ' ')
  const lines = flat.split(/\n+/).map((l) => l.replace(/\s+/g, ' ').trim()).filter(Boolean)

  const regNo = flat.match(/\b(\d{2}[A-Z]{3}\d{4,5})\b/i)?.[1]?.toUpperCase() ?? ''
  const email = flat.match(/[A-Za-z0-9._%+-]+@(?:vitstudent\.ac\.in|vit\.ac\.in)/i)?.[0]?.toLowerCase() ?? ''

  // "Label : value" on one line, or the label alone with the value on the next line.
  // Labels are tried most specific first, and must start the line or a column of it.
  const labelled = (...labels: RegExp[]): string => {
    for (const label of labels) {
      for (let i = 0; i < lines.length; i++) {
        const line = lines[i]!
        const m = line.match(new RegExp(`(?:^|\\s{2,}|\\|\\s*)(?:${label.source})\\s*[:：\\-–]\\s*(.+)$`, 'i'))
        if (m?.[1]) return m[1].trim()
        if (new RegExp(`^(?:${label.source})\\s*[:：\\-–]?$`, 'i').test(line) && lines[i + 1]) return lines[i + 1]!.trim()
      }
    }
    return ''
  }

  let name = labelled(/student'?s? name|name of the student|name of student|candidate name/, /name/)
  // Drop anything that ran on into the next label on the same line.
  name = name.replace(/\s+(reg(istration)?\.?\s*no|register number|block|room|programme|email|gender)\b.*$/i, '').replace(/^(mr|ms|mrs|miss)\.?\s+/i, '')
  if (/\d/.test(name) || name.length > 60) name = ''

  let block = labelled(/hostel block|block name/, /block/, /hostel/)
  let room = labelled(/room no\.?|room number/, /room/)
  block = block.replace(/\s+(room|bed|floor|mess|type)\b.*$/i, '')
  room = room.replace(/\s+(bed|floor|block|mess|type)\b.*$/i, '')

  // "A-418", "A 418" or "A/418" written as one value.
  const combined = (room || block).match(/^([A-Z]{1,2})\s*[-/ ]\s*(\d{1,4}[A-Z]?)$/i)
  if (combined) {
    block = combined[1]!
    room = combined[2]!
  }
  room = room.match(/\d{1,4}[A-Z]?/i)?.[0] ?? ''

  return { regNo, email, name: titleCase(name), block: block.trim(), room }
}

function titleCase(s: string): string {
  if (!s || s !== s.toUpperCase()) return s
  return s.toLowerCase().replace(/\b\p{L}/gu, (c) => c.toUpperCase())
}

/** Picks the CleanVIT block a letter means: "A", "A Block", "Block A", "MH-A" all find "A-block". */
export function matchBlock(raw: string, blocks: Block[]): string {
  const want = raw.trim().toLowerCase()
  if (!want) return ''
  const exact = blocks.find((b) => b.name.toLowerCase() === want)
  if (exact) return exact.name
  const key = (s: string) => s.toLowerCase().replace(/\b(mh|lh|men'?s|ladies|hostel|block)\b/g, '').replace(/[^a-z0-9]/g, '')
  const k = key(raw)
  return (k && blocks.find((b) => key(b.name) === k)?.name) || ''
}
