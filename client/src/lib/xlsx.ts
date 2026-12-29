// A tiny Excel (.xlsx) writer: enough for a report with bold headers, dates, column widths,
// a frozen header row and filters, plus designed pages with charts (lib/xlsxCharts.ts). An .xlsx file is a zip of XML files; this stores them
// uncompressed, which keeps the code short and needs no extra package.

import { chartXml, drawingXml, esc, type Chart } from '@/lib/xlsxCharts'

export type Cell = string | number | Date | null | undefined

export interface Sheet {
  name: string
  columns: { header: string; width: number; wrap?: boolean }[]
  rows: Cell[][]
  /** Add Excel's filter buttons to the header row. */
  filter?: boolean
  /** Kept out of sight, e.g. the numbers behind charts. Excel's Unhide shows it. */
  hidden?: boolean
}

/** A sheet laid out like a page: coloured rows, big numbers and charts instead of one plain table. */
export interface DesignedSheet {
  designed: true
  name: string
  widths: number[]
  /** Last column that is part of the page, counted from 0. */
  lastCol: number
  rows: DesignedRow[]
  charts: Chart[]
}

export interface DesignedRow {
  /** In points. */
  height: number
  fill?: 'banner'
  /** By column, counted from 0. */
  cells?: Record<number, { value: string | number; look: Look; /** A coloured dot before the text. */ dot?: string }>
}

export type Look = 'title' | 'subtitle' | 'heading' | 'cardLabel' | 'cardValue' | 'cardNote' | 'cardNoteOnPage'

export type AnySheet = Sheet | DesignedSheet
const isDesigned = (s: AnySheet): s is DesignedSheet => 'designed' in s

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'

// Cell styles (index into cellXfs below): plain, bold header, date-time, wrapped text.
const STYLE = { plain: 0, header: 1, date: 2, wrap: 3 } as const
const LOOK = { page: 4, banner: 5, title: 6, subtitle: 7, heading: 8, cardLabel: 9, cardValue: 10, cardNote: 11, cardNoteOnPage: 12 } as const

const colName = (i: number) => {
  let s = ''
  for (let n = i + 1; n > 0; n = Math.floor((n - 1) / 26)) s = String.fromCharCode(65 + ((n - 1) % 26)) + s
  return s
}

/** Excel stores dates as days since 1899-12-30, in local time (it has no time zones). */
const excelDate = (d: Date) => (d.getTime() - d.getTimezoneOffset() * 60_000) / 86_400_000 + 25569

function cellXml(value: Cell, ref: string, style: number): string {
  if (value === null || value === undefined || value === '') return ''
  if (value instanceof Date) return `<c r="${ref}" s="${STYLE.date}"><v>${excelDate(value)}</v></c>`
  if (typeof value === 'number') return Number.isFinite(value) ? `<c r="${ref}"${style ? ` s="${style}"` : ''}><v>${value}</v></c>` : ''
  return `<c r="${ref}" t="inlineStr"${style ? ` s="${style}"` : ''}><is><t xml:space="preserve">${esc(value)}</t></is></c>`
}

/** Sheet names: at most 31 characters, none of : \ / ? * [ ] */
const sheetName = (name: string, i: number) => name.replace(/[:\\/?*[\]]/g, ' ').slice(0, 31).trim() || `Sheet${i + 1}`

function sheetXml(sheet: Sheet): string {
  const header = `<row r="1">${sheet.columns.map((c, i) => cellXml(c.header, `${colName(i)}1`, STYLE.header)).join('')}</row>`
  const body = sheet.rows
    .map((row, r) => `<row r="${r + 2}">${row.map((v, i) => cellXml(v, `${colName(i)}${r + 2}`, sheet.columns[i]?.wrap ? STYLE.wrap : STYLE.plain)).join('')}</row>`)
    .join('')
  const cols = sheet.columns.map((c, i) => `<col min="${i + 1}" max="${i + 1}" width="${c.width}" customWidth="1"/>`).join('')
  const last = `${colName(Math.max(0, sheet.columns.length - 1))}${sheet.rows.length + 1}`
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetViews><sheetView workbookViewId="0"><pane ySplit="1" topLeftCell="A2" activePane="bottomLeft" state="frozen"/></sheetView></sheetViews>' +
    `<cols>${cols}</cols><sheetData>${header}${body}</sheetData>` +
    (sheet.filter ? `<autoFilter ref="A1:${last}"/>` : '') +
    '</worksheet>'
  )
}

function designedXml(sheet: DesignedSheet, first: boolean): string {
  const rows = sheet.rows.map((row, r) => {
    const style = LOOK[row.fill ?? 'page']
    const cells = Object.entries(row.cells ?? {}).map(([col, { value, look, dot }]) => {
      const ref = `${colName(Number(col))}${r + 1}`
      if (!dot) return cellXml(value, ref, LOOK[look]) || `<c r="${ref}" s="${LOOK[look]}"/>`
      const font = (color: string) => `<rPr><sz val="11"/><color rgb="FF${color.replace('#', '').toUpperCase()}"/><rFont val="Calibri"/></rPr>`
      return `<c r="${ref}" s="${LOOK[look]}" t="inlineStr"><is><r>${font(dot)}<t xml:space="preserve">● </t></r><r>${font('#76665B')}<t xml:space="preserve">${esc(String(value))}</t></r></is></c>`
    })
    return `<row r="${r + 1}" ht="${row.height}" customHeight="1" s="${style}" customFormat="1">${cells.join('')}</row>`
  })
  const n = sheet.widths.length
  const cols =
    sheet.widths.map((w, i) => `<col min="${i + 1}" max="${i + 1}" width="${w}" style="${LOOK.page}" customWidth="1"/>`).join('') +
    `<col min="${n + 1}" max="16384" width="9" style="${LOOK.page}" customWidth="1"/>`
  return (
    '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
    '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
    '<sheetPr><tabColor rgb="FFC2410C"/><pageSetUpPr fitToPage="1"/></sheetPr>' +
    `<sheetViews><sheetView showGridLines="0"${first ? ' tabSelected="1"' : ''} workbookViewId="0"/></sheetViews>` +
    `<cols>${cols}</cols><sheetData>${rows.join('')}</sheetData>` +
    // Prints on one page.
    '<printOptions horizontalCentered="1"/><pageMargins left="0.3" right="0.3" top="0.3" bottom="0.3" header="0.2" footer="0.2"/><pageSetup paperSize="9" orientation="portrait" fitToWidth="1" fitToHeight="1"/>' +
    (sheet.charts.length ? '<drawing r:id="rId1"/>' : '') +
    '</worksheet>'
  )
}

const STYLES =
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
  '<styleSheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">' +
  '<numFmts count="1"><numFmt numFmtId="164" formatCode="dd mmm yyyy, hh:mm"/></numFmts>' +
  '<fonts count="8"><font><sz val="11"/><name val="Calibri"/></font><font><b/><sz val="11"/><name val="Calibri"/></font>' +
  // 2 title, 3 subtitle, 4 heading, 5 card label, 6 card number, 7 small note
  '<font><b/><sz val="22"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
  '<font><sz val="12"/><color rgb="FFFFFFFF"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="14"/><color rgb="FF33251D"/><name val="Calibri"/></font>' +
  '<font><sz val="11"/><color rgb="FF76665B"/><name val="Calibri"/></font>' +
  '<font><b/><sz val="26"/><color rgb="FF33251D"/><name val="Calibri"/></font>' +
  '<font><sz val="10"/><color rgb="FF76665B"/><name val="Calibri"/></font></fonts>' +
  '<fills count="5"><fill><patternFill patternType="none"/></fill><fill><patternFill patternType="gray125"/></fill>' +
  // 2 page, 3 banner, 4 card
  ['FFFFF7F0', 'FFC2410C', 'FFFFFFFF'].map((c) => `<fill><patternFill patternType="solid"><fgColor rgb="${c}"/><bgColor indexed="64"/></patternFill></fill>`).join('') +
  '</fills>' +
  '<borders count="1"><border><left/><right/><top/><bottom/><diagonal/></border></borders>' +
  '<cellStyleXfs count="1"><xf numFmtId="0" fontId="0" fillId="0" borderId="0"/></cellStyleXfs>' +
  '<cellXfs count="13">' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0"/>' +
  '<xf numFmtId="0" fontId="1" fillId="0" borderId="0" xfId="0" applyFont="1"/>' +
  '<xf numFmtId="164" fontId="0" fillId="0" borderId="0" xfId="0" applyNumberFormat="1"/>' +
  '<xf numFmtId="0" fontId="0" fillId="0" borderId="0" xfId="0" applyAlignment="1"><alignment wrapText="1" vertical="top"/></xf>' +
  // In the order of LOOK: [font, fill, number format, indent, vertical]. Text on cards shrinks to fit, as Tamil is long.
  (
    [
      [0, 2, 0, 0, 'center'],
      [0, 3, 0, 0, 'center'],
      [2, 3, 0, 0, 'center'],
      [3, 3, 0, 0, 'center'],
      [4, 2, 0, 0, 'center'],
      [5, 4, 0, 1, 'bottom'],
      [6, 4, 3, 1, 'center'],
      [7, 4, 0, 1, 'top'],
      [7, 2, 0, 0, 'center'],
    ] as const
  )
    .map(([font, fill, num, indent, vertical]) => `<xf numFmtId="${num}" fontId="${font}" fillId="${fill}" borderId="0" xfId="0" applyNumberFormat="1" applyFont="1" applyFill="1" applyAlignment="1"><alignment horizontal="left" vertical="${vertical}" indent="${indent}"${indent ? ' shrinkToFit="1"' : ''}/></xf>`)
    .join('') +
  '</cellXfs>' +
  '<cellStyles count="1"><cellStyle name="Normal" xfId="0" builtinId="0"/></cellStyles>' +
  '</styleSheet>'

const RELS = 'http://schemas.openxmlformats.org/officeDocument/2006/relationships'
const relsXml = (rels: [type: string, target: string][]) =>
  '<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
  rels.map(([type, target], i) => `<Relationship Id="rId${i + 1}" Type="${RELS}/${type}" Target="${target}"/>`).join('') +
  '</Relationships>'

function workbookFiles(sheets: AnySheet[]): [string, string][] {
  const names = sheets.map((s, i) => sheetName(s.name, i))
  const quoted = (i: number) => `'${esc(names[i]!.replace(/'/g, "''"))}'`
  const defined = sheets
    .map((s, i) => {
      if (isDesigned(s)) return `<definedName name="_xlnm.Print_Area" localSheetId="${i}">${quoted(i)}!$A$1:$${colName(s.lastCol)}$${s.rows.length}</definedName>`
      return s.filter
        ? `<definedName name="_xlnm._FilterDatabase" localSheetId="${i}" hidden="1">${quoted(i)}!$A$1:$${colName(Math.max(0, s.columns.length - 1))}$${s.rows.length + 1}</definedName>`
        : ''
    })
    .join('')
  // Drawing d belongs to one designed sheet; charts are numbered through the whole file.
  const drawings = sheets.flatMap((s, i) => (isDesigned(s) && s.charts.length ? [{ sheet: i + 1, charts: s.charts }] : []))
  const charts = drawings.flatMap((d) => d.charts)
  let chartNo = 0
  return [
    [
      '[Content_Types].xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">' +
        '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>' +
        '<Default Extension="xml" ContentType="application/xml"/>' +
        '<Override PartName="/xl/workbook.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml"/>' +
        '<Override PartName="/xl/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.styles+xml"/>' +
        sheets.map((_, i) => `<Override PartName="/xl/worksheets/sheet${i + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"/>`).join('') +
        drawings.map((_, d) => `<Override PartName="/xl/drawings/drawing${d + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawing+xml"/>`).join('') +
        charts.map((_, c) => `<Override PartName="/xl/charts/chart${c + 1}.xml" ContentType="application/vnd.openxmlformats-officedocument.drawingml.chart+xml"/>`).join('') +
        '</Types>',
    ],
    [
      '_rels/.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="xl/workbook.xml"/>' +
        '</Relationships>',
    ],
    [
      'xl/workbook.xml',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">' +
        `<sheets>${names.map((n, i) => `<sheet name="${esc(n)}" sheetId="${i + 1}"${'hidden' in sheets[i]! && sheets[i].hidden ? ' state="hidden"' : ''} r:id="rId${i + 1}"/>`).join('')}</sheets>` +
        (defined ? `<definedNames>${defined}</definedNames>` : '') +
        '</workbook>',
    ],
    [
      'xl/_rels/workbook.xml.rels',
      '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' +
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">' +
        sheets.map((_, i) => `<Relationship Id="rId${i + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet${i + 1}.xml"/>`).join('') +
        `<Relationship Id="rId${sheets.length + 1}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>` +
        '</Relationships>',
    ],
    ['xl/styles.xml', STYLES],
    ...sheets.map((s, i): [string, string] => [`xl/worksheets/sheet${i + 1}.xml`, isDesigned(s) ? designedXml(s, i === 0) : sheetXml(s)]),
    ...drawings.flatMap((d, n): [string, string][] => [
      [`xl/worksheets/_rels/sheet${d.sheet}.xml.rels`, relsXml([['drawing', `../drawings/drawing${n + 1}.xml`]])],
      [`xl/drawings/drawing${n + 1}.xml`, drawingXml(d.charts)],
      [`xl/drawings/_rels/drawing${n + 1}.xml.rels`, relsXml(d.charts.map(() => ['chart', `../charts/chart${++chartNo}.xml`]))],
    ]),
    ...charts.map((c, i): [string, string] => [`xl/charts/chart${i + 1}.xml`, chartXml(c)]),
  ]
}

// ---- Minimal zip (stored, no compression) ----

const CRC_TABLE = (() => {
  const t = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    t[n] = c >>> 0
  }
  return t
})()

function crc32(data: Uint8Array) {
  let c = 0xffffffff
  for (let i = 0; i < data.length; i++) c = CRC_TABLE[(c ^ data[i]!) & 0xff]! ^ (c >>> 8)
  return (c ^ 0xffffffff) >>> 0
}

function zip(files: [string, Uint8Array][]): Uint8Array {
  const enc = new TextEncoder()
  const now = new Date()
  const time = (now.getHours() << 11) | (now.getMinutes() << 5) | (now.getSeconds() >> 1)
  const date = ((now.getFullYear() - 1980) << 9) | ((now.getMonth() + 1) << 5) | now.getDate()
  const locals: Uint8Array[] = []
  const centrals: Uint8Array[] = []
  let offset = 0
  for (const [name, data] of files) {
    const nameBytes = enc.encode(name)
    const crc = crc32(data)
    const local = new Uint8Array(30 + nameBytes.length)
    const lv = new DataView(local.buffer)
    lv.setUint32(0, 0x04034b50, true)
    lv.setUint16(4, 20, true)
    lv.setUint16(6, 0x0800, true) // file names are UTF-8
    lv.setUint16(8, 0, true) // stored
    lv.setUint16(10, time, true)
    lv.setUint16(12, date, true)
    lv.setUint32(14, crc, true)
    lv.setUint32(18, data.length, true)
    lv.setUint32(22, data.length, true)
    lv.setUint16(26, nameBytes.length, true)
    local.set(nameBytes, 30)
    const central = new Uint8Array(46 + nameBytes.length)
    const cv = new DataView(central.buffer)
    cv.setUint32(0, 0x02014b50, true)
    cv.setUint16(4, 20, true)
    cv.setUint16(6, 20, true)
    cv.setUint16(8, 0x0800, true)
    cv.setUint16(10, 0, true)
    cv.setUint16(12, time, true)
    cv.setUint16(14, date, true)
    cv.setUint32(16, crc, true)
    cv.setUint32(20, data.length, true)
    cv.setUint32(24, data.length, true)
    cv.setUint16(28, nameBytes.length, true)
    cv.setUint32(42, offset, true)
    central.set(nameBytes, 46)
    locals.push(local, data)
    centrals.push(central)
    offset += local.length + data.length
  }
  const cdSize = centrals.reduce((a, c) => a + c.length, 0)
  const end = new Uint8Array(22)
  const ev = new DataView(end.buffer)
  ev.setUint32(0, 0x06054b50, true)
  ev.setUint16(8, files.length, true)
  ev.setUint16(10, files.length, true)
  ev.setUint32(12, cdSize, true)
  ev.setUint32(16, offset, true)
  const out = new Uint8Array(offset + cdSize + 22)
  let p = 0
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, p)
    p += part.length
  }
  return out
}

/** The .xlsx file's bytes. */
export function xlsxBytes(sheets: AnySheet[]): Uint8Array {
  const enc = new TextEncoder()
  return zip(workbookFiles(sheets).map(([name, xml]) => [name, enc.encode(xml)]))
}

/** Builds the workbook and starts the download in the browser. */
export function downloadXlsx(fileName: string, sheets: AnySheet[]) {
  const blob = new Blob([xlsxBytes(sheets) as BlobPart], { type: XLSX_TYPE })
  const url = URL.createObjectURL(blob)
  const a = document.createElement('a')
  a.href = url
  a.download = fileName
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 10_000)
}
