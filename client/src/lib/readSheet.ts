import { t } from './i18n'

/** One tab of a file, as the text in its cells. Row 1 of the file is `rows[0]`, empty rows included. */
export interface Tab {
  name: string
  rows: string[][]
}

const MAX_SIZE = 15 * 1024 * 1024
const clean = (s: string) => s.replace(/[\u00a0\u200b\ufeff]/g, ' ').trim()

/** Reads an Excel (.xlsx) or CSV file. Throws with a message for the person if it can't. */
export async function readSpreadsheet(file: File): Promise<Tab[]> {
  if (file.size > MAX_SIZE) throw new Error(t('This file is too big. The limit is 15 MB.'))
  const bytes = new Uint8Array(await file.arrayBuffer())
  if (bytes[0] === 0x50 && bytes[1] === 0x4b) {
    try {
      return await readXlsx(bytes)
    } catch {
      throw new Error(t('CleanVIT could not read this Excel file. Open it in Excel, save it again as .xlsx and try once more.'))
    }
  }
  // Old .xls files, and new ones with a password, start with these bytes.
  if (bytes[0] === 0xd0 && bytes[1] === 0xcf) throw new Error(t('This is an old Excel file, or it has a password. Save it as .xlsx without a password.'))
  return [{ name: '', rows: readCsv(decode(bytes)) }]
}

/** Excel's plain "CSV" is not UTF-8, so names with accents need the older reading. */
function decode(bytes: Uint8Array) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes)
  } catch {
    return new TextDecoder('windows-1252').decode(bytes)
  }
}

/** A CSV as Excel saves it, with optional quotes. Some countries use ; and copied cells have tabs. */
export function readCsv(text: string): string[][] {
  const src = text.replace(/^\uFEFF/, '')
  const first = src.slice(0, src.search(/[\r\n]|$/))
  const comma = [',', ';', '\t'].map((c) => [first.split(c).length, c] as const).sort((a, b) => b[0] - a[0])[0]![1]
  const rows: string[][] = []
  let row: string[] = []
  let cell = ''
  let quoted = false
  const endRow = () => {
    rows.push([...row, cell].map(clean))
    row = []
    cell = ''
  }
  for (let i = 0; i < src.length; i++) {
    const ch = src[i]!
    if (quoted) {
      if (ch === '"' && src[i + 1] === '"') {
        cell += '"'
        i++
      } else if (ch === '"') quoted = false
      else cell += ch
    } else if (ch === '"') quoted = true
    else if (ch === comma) {
      row.push(cell)
      cell = ''
    } else if (ch === '\n' || ch === '\r') {
      if (ch === '\r' && src[i + 1] === '\n') i++
      endRow()
    } else cell += ch
  }
  if (cell || row.length) endRow()
  return rows
}

// ---- Excel: a zip of XML files ----

type Files = Map<string, () => Promise<string>>

function unzip(bytes: Uint8Array): Files {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  let end = bytes.length - 22
  while (end >= 0 && view.getUint32(end, true) !== 0x06054b50) end--
  if (end < 0) throw new Error('not a zip')
  const files: Files = new Map()
  let at = view.getUint32(end + 16, true)
  for (let n = view.getUint16(end + 10, true); n > 0; n--) {
    if (view.getUint32(at, true) !== 0x02014b50) throw new Error('bad zip')
    const method = view.getUint16(at + 10, true)
    const size = view.getUint32(at + 20, true)
    const nameLength = view.getUint16(at + 28, true)
    const local = view.getUint32(at + 42, true)
    const name = new TextDecoder().decode(bytes.subarray(at + 46, at + 46 + nameLength))
    files.set(name.toLowerCase(), async () => {
      const start = local + 30 + view.getUint16(local + 26, true) + view.getUint16(local + 28, true)
      const data = bytes.subarray(start, start + size)
      if (method === 0) return new TextDecoder().decode(data)
      if (method !== 8) throw new Error('unknown compression')
      return new Response(new Blob([data as BlobPart]).stream().pipeThrough(new DecompressionStream('deflate-raw'))).text()
    })
    at += 46 + nameLength + view.getUint16(at + 30, true) + view.getUint16(at + 32, true)
  }
  return files
}

/** Tags by name, whatever prefix the program that made the file gave them. */
const tags = (node: Document | Element, name: string) => [...node.getElementsByTagNameNS('*', name)]

/** "C7" -> 2 */
const column = (ref: string) => [...ref.replace(/[^A-Z]/g, '')].reduce((n, c) => n * 26 + c.charCodeAt(0) - 64, 0) - 1

/** The text of a cell, without the reading help some Asian text carries. */
const textOf = (node: Element) => tags(node, 't').filter((x) => x.parentElement?.localName !== 'rPh').map((x) => x.textContent).join('')

async function readXlsx(bytes: Uint8Array): Promise<Tab[]> {
  const files = unzip(bytes)
  const xml = async (path: string) => {
    const read = files.get(path.toLowerCase())
    if (!read) return null
    const doc = new DOMParser().parseFromString(await read(), 'application/xml')
    if (tags(doc, 'parsererror').length) throw new Error('bad xml')
    return doc
  }
  const fullPath = (target: string) => (target.startsWith('/') ? target.slice(1) : `xl/${target}`)
  const [book, rels] = await Promise.all([xml('xl/workbook.xml'), xml('xl/_rels/workbook.xml.rels')])
  if (!book || !rels) throw new Error('no workbook')
  const links = tags(rels, 'Relationship')
  const paths = new Map(links.map((r) => [r.getAttribute('Id'), fullPath(r.getAttribute('Target') ?? '')]))
  const strings = links.find((r) => r.getAttribute('Type')?.endsWith('/sharedStrings'))
  const stringsDoc = strings ? await xml(fullPath(strings.getAttribute('Target') ?? '')) : null
  const shared = stringsDoc ? tags(stringsDoc, 'si').map(textOf) : []

  const tabs: Tab[] = []
  for (const sheet of tags(book, 'sheet')) {
    const id = [...sheet.attributes].find((a) => a.localName === 'id' && a.name !== 'id')?.value ?? null
    const doc = await xml(paths.get(id) ?? '')
    if (!doc) continue
    const rows: string[][] = []
    for (const row of tags(doc, 'row')) {
      const cells: string[] = []
      for (const c of tags(row, 'c')) {
        const ref = c.getAttribute('r')
        const type = c.getAttribute('t')
        const value = tags(c, 'v')[0]?.textContent ?? ''
        const text =
          type === 's' ? (shared[Number(value)] ?? '')
          : type === 'inlineStr' ? textOf(c)
          : type === 'e' ? ''
          : type === 'str' || type === 'b' || !value ? value
          // Excel can save 101 as 1.01E2.
          : String(Number(value))
        cells[ref ? column(ref) : cells.length] = clean(text)
      }
      rows[row.hasAttribute('r') ? Number(row.getAttribute('r')) - 1 : rows.length] = Array.from(cells, (x) => x ?? '')
    }
    tabs.push({ name: sheet.getAttribute('name') ?? '', rows: Array.from(rows, (r) => r ?? []) })
  }
  return tabs
}
