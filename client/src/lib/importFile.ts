import type { Api } from './api/types'
import { blockNameProblem, cleanBlockName } from './blocks'
import { t } from './i18n'
import type { Tab } from './readSheet'
import type { ImportSummary, NewPassword } from './types'
import type { Sheet } from './xlsx'

export type Kind = 'rooms' | 'supervisors' | 'staff' | 'students'

interface Column {
  key: string
  /** What the heading is called in our own sheet. */
  header: string
  /** Other headings that mean the same, without spaces or signs. The heading itself always counts. */
  also: string[]
  optional?: boolean
  width: number
  hint: string
}

/** The four lists, in the order they are saved: each may need the ones before it. */
export const LISTS: { kind: Kind; title: string; example: string; columns: Column[] }[] = [
  {
    kind: 'rooms',
    title: 'Rooms',
    example: 'MH J, 201, 1, 3, AC',
    columns: [
      { key: 'block', header: 'Block', also: ['hostelblock', 'hostel', 'blockname'], width: 12, hint: 'MH or LH, then the letter: MH J, LH S.' },
      { key: 'number', header: 'Room', also: ['roomno', 'roomnumber', 'number'], width: 12, hint: 'The number on the door.' },
      { key: 'floor', header: 'Floor', also: ['floorno', 'floornumber'], optional: true, width: 10, hint: 'The real floor: a number, or G for ground.' },
      { key: 'beds', header: 'Beds', also: ['bed', 'noofbeds', 'capacity', 'sharing', 'bedcapacity'], optional: true, width: 10, hint: 'How many students the room takes.' },
      { key: 'type', header: 'Room Type', also: ['type', 'typeofroom', 'category'], optional: true, width: 16, hint: 'AC, Non-AC or your own words.' },
    ],
  },
  {
    kind: 'supervisors',
    title: 'Supervisors',
    example: 'Ravi Shankar, supMHJ, (no email), "MH J, MH K"',
    columns: [
      { key: 'name', header: 'Name', also: ['supervisor', 'supervisorname', 'fullname'], width: 28, hint: 'Full name.' },
      { key: 'username', header: 'Username', also: ['userid', 'login', 'loginid'], width: 18, hint: 'What they sign in with. For a new block use supMHJ for MH J, so its button on the sign-in page works. Older blocks keep theirs, like supJ.' },
      { key: 'email', header: 'Email', also: ['emailid', 'mail', 'emailaddress'], optional: true, width: 34, hint: 'Their email, if they have one.' },
      { key: 'blocks', header: 'Blocks', also: ['block', 'assignedblocks', 'hostelblock'], width: 26, hint: 'One or more, with commas: MH J, MH K.' },
    ],
  },
  {
    kind: 'staff',
    title: 'Cleaning staff',
    example: 'Suresh Kumar, HK-0421, MH J, 2 to 4',
    columns: [
      { key: 'name', header: 'Name', also: ['staffname', 'fullname', 'employeename'], width: 28, hint: 'Full name.' },
      { key: 'empId', header: 'Employee ID', also: ['empid', 'employeeno', 'staffid', 'empno', 'employeecode'], width: 18, hint: 'Their ID at work. It has to be different for everyone.' },
      { key: 'block', header: 'Block', also: ['hostelblock', 'hostel', 'blockname'], optional: true, width: 14, hint: 'Where they work. Empty or All: every block.' },
      { key: 'floors', header: 'Floors', also: ['floor', 'floorgroup', 'floorrange'], optional: true, width: 14, hint: 'The floors they usually work on, like 2 to 4. Write "to": Excel turns 2-4 into a date.' },
    ],
  },
  {
    kind: 'students',
    title: 'Students',
    example: '23BCE1001, rahul.kumar2023@vitstudent.ac.in, Rahul Kumar, MH J, 201',
    columns: [
      { key: 'regNo', header: 'Reg No', also: ['registrationnumber', 'registrationno', 'registerno', 'registernumber', 'regnumber', 'reg'], width: 15, hint: 'Like 23BCE1001.' },
      { key: 'email', header: 'Email', also: ['emailid', 'mail', 'vitemail', 'emailaddress'], width: 38, hint: 'Their VIT email. They sign in with it.' },
      { key: 'name', header: 'Name', also: ['studentname', 'fullname', 'nameofthestudent'], width: 28, hint: 'Full name.' },
      { key: 'block', header: 'Block', also: ['hostelblock', 'hostel', 'blockname'], width: 12, hint: 'MH or LH, then the letter.' },
      { key: 'room', header: 'Room', also: ['roomno', 'roomnumber'], width: 12, hint: 'It has to be in the room list or in CleanVIT already.' },
    ],
  },
]
const listOf = (kind: Kind) => LISTS.find((l) => l.kind === kind)!

export interface Row {
  /** The row in the person's own file, as Excel numbers them. */
  row: number
  tab: string
  data: Record<string, string>
}
export interface Failure extends Row {
  reason: string
}
export type Lists = Record<Kind, { rows: Row[]; failed: Failure[] }>

/** "Reg No", "reg_no" and "regNo" all mean the same column. */
const plain = (heading: string) => heading.toLowerCase().replace(/[^a-z]/g, '')

/** Which column of the tab holds what, if these are the headings of this list. */
function match(headings: string[], columns: Column[]) {
  const names = headings.map(plain)
  const places = columns.map((c) => {
    const at = [plain(c.header), ...c.also].map((name) => names.indexOf(name)).find((i) => i >= 0) ?? -1
    return { ...c, at }
  })
  return places.every((c) => c.optional || c.at >= 0) ? places : null
}

/** Tabs CleanVIT writes itself that are not lists to import: the first tab of our sheets, and the reports in the Excel of a year. */
const NOT_LISTS = /(^|> )(read ?me|executive summary|(room|worker|category|time) analytics|hostels compared|request records|busy hours|things to check|assignment history|turned off students)$/i

/** Headings can have a title above them, but not much more. */
const LOOK_FOR_HEADINGS = 15
// A student list also has a room and a block, so what looks most like a list of people is tried first.
const TRY: Kind[] = ['students', 'supervisors', 'staff', 'rooms']

/**
 * Sorts tabs into the four lists by their headings. Tabs that are none of them are named in `ignored`.
 * With `only`, the person said which list they are importing: tabs of the other lists are left out and named in `others`.
 */
export function sortTabs(tabs: Tab[], only?: Kind): { lists: Lists; ignored: string[]; others: Kind[] } {
  // Rooms keep their place at the end, or a student list picked as rooms would be read as rooms.
  const order = only && only !== 'rooms' ? [only, ...TRY.filter((k) => k !== only)] : TRY
  const others = new Set<Kind>()
  const lists: Lists = { rooms: { rows: [], failed: [] }, supervisors: { rows: [], failed: [] }, staff: { rows: [], failed: [] }, students: { rows: [], failed: [] } }
  const ignored: string[] = []
  for (const tab of tabs) {
    if (NOT_LISTS.test(tab.name)) continue
    let found = false
    for (let h = 0; h < Math.min(tab.rows.length, LOOK_FOR_HEADINGS) && !found; h++) {
      for (const kind of order) {
        const columns = match(tab.rows[h]!, listOf(kind).columns)
        if (!columns) continue
        found = true
        if (only && kind !== only) {
          if (tab.rows.slice(h + 1).some((r) => r.some(Boolean))) others.add(kind)
          break
        }
        tab.rows.slice(h + 1).forEach((cells, i) => {
          const data = Object.fromEntries(columns.map((c) => [c.key, cells[c.at] ?? '']))
          if (!Object.values(data).some(Boolean)) return
          const row: Row = { row: h + 2 + i, tab: tab.name, data }
          const empty = columns.filter((c) => !c.optional && !data[c.key]).map((c) => t(c.header))
          if (empty.length) lists[kind].failed.push({ ...row, reason: t('{column} is empty', { column: empty.join(', ') }) })
          else lists[kind].rows.push(row)
        })
        break
      }
    }
    if (!found && tab.rows.some((r) => r.some(Boolean))) ignored.push(tab.name)
  }
  // Students go to the server in parts, so repeats across the whole file are looked for here.
  const seen = new Set<string>()
  lists.students.rows = lists.students.rows.filter((r) => {
    const [email, regNo] = [r.data.email!.toLowerCase(), r.data.regNo!.toUpperCase()]
    const reason = seen.has(email) ? t('This email is in the file twice') : seen.has(regNo) ? t('This registration number is in the file twice') : ''
    if (reason) lists.students.failed.push({ ...r, reason })
    else seen.add(email).add(regNo)
    return !reason
  })
  return { lists, ignored, others: [...others] }
}

/** Blocks the Rooms tab names that CleanVIT doesn't have. Names that can't be a block are left for the list of problems. */
export function newBlocksIn(lists: Lists, known: string[]) {
  const have = new Set(known.map(cleanBlockName))
  const named = new Set(lists.rooms.rows.map((r) => cleanBlockName(r.data.block!)))
  return [...named].filter((b) => !have.has(b) && !blockNameProblem(b) && !have.has(b.replace(/^(MH|LH) /, '')))
}

/** Rows sent per call: small enough to finish quickly, so a slow connection never times out. */
const CHUNK = 1000

/**
 * A block is never split between two calls. A new block's first rooms decide which rooms it can
 * have, and a room's students have to be counted together.
 */
function parts(rows: Row[]): Row[][] {
  const byBlock = new Map<string, Row[]>()
  for (const r of rows) {
    const name = cleanBlockName(r.data.block ?? '')
    const group = byBlock.get(name)
    if (group) group.push(r)
    else byBlock.set(name, [r])
  }
  const out: Row[][] = []
  for (const group of byBlock.values()) {
    const last = out.at(-1)
    if (last && last.length + group.length <= CHUNK) last.push(...group)
    else out.push([...group])
  }
  return out
}

/** A dropped connection is tried once more; that is safe, as nothing is ever added twice. */
async function withRetry<T>(send: () => Promise<T>): Promise<T> {
  try {
    return await send()
  } catch (err) {
    const status = (err as { status?: number }).status ?? 0
    if (status >= 400 && status < 500 && status !== 429) throw err
    // 429: too many calls this minute, so wait for the next one.
    await new Promise((r) => setTimeout(r, status === 429 ? 60_000 : 2000))
    return send()
  }
}

export interface Outcome {
  created: number
  updated: number
  unchanged: number
  failed: Failure[]
}
export type Outcomes = Partial<Record<Kind, Outcome>>

export interface Options {
  addBlocks: boolean
  extendBlocks: boolean
}

interface Send {
  api: Api
  token: string
  lists: Lists
  options: Options
  /** Only look: nothing is saved, and each list is checked as if the ones before it were. */
  check?: { newBlocks: string[] }
  onProgress?: (done: number) => void
  /** Called after each list, so what is already saved can be shown even if a later one stops. */
  onList?: (outcomes: Outcomes) => void
  onPasswords?: (passwords: NewPassword[]) => void
}

export async function sendLists({ api, token, lists, options, check, onProgress, onList, onPasswords }: Send): Promise<Outcomes> {
  const outcomes: Outcomes = {}
  let done = 0
  // Rooms this file would add or change, for checking the students against.
  let usableRooms: Row[] = []
  const blocks = check && { blocks: options.addBlocks ? check.newBlocks : [] }

  for (const { kind } of LISTS) {
    const { rows, failed } = lists[kind]
    if (!rows.length && !failed.length) continue
    const total: Outcome = { created: 0, updated: 0, unchanged: 0, failed: [...failed] }
    outcomes[kind] = total
    for (const part of parts(rows)) {
      const data = part.map((r) => r.data)
      let res: ImportSummary
      if (kind === 'rooms') res = await withRetry(() => api.campusImportRooms(token, data as never, options, !!check))
      else if (kind === 'staff') res = await withRetry(() => api.importStaff(token, data as never, blocks))
      else if (kind === 'supervisors') {
        const send = () => api.importSupervisors(token, data as never, blocks)
        // Sent only once: if the answer got lost, a second try would find them saved and have no passwords.
        const made = await (check ? withRetry(send) : send())
        if (made.passwords.length) onPasswords?.(made.passwords)
        res = made
      } else {
        const here = new Set(part.map((r) => cleanBlockName(r.data.block!)))
        const rooms = usableRooms.filter((r) => here.has(cleanBlockName(r.data.block!))).map(({ data: { block, number, beds } }) => ({ block: block!, number: number!, beds: beds! }))
        res = await withRetry(() => api.superadminImportStudents(token, data as never, check && { rooms }))
      }
      total.created += res.created
      total.updated += res.updated
      total.unchanged += res.unchanged
      total.failed.push(...res.failed.map((f) => ({ ...part[f.row - 1]!, reason: f.reason })))
      onProgress?.((done += part.length))
      onList?.({ ...outcomes })
    }
    total.failed.sort((a, b) => a.tab.localeCompare(b.tab) || a.row - b.row)
    if (kind === 'rooms') {
      const bad = new Set(total.failed.map((f) => `${f.tab}|${f.row}`))
      usableRooms = rows.filter((r) => !bad.has(`${r.tab}|${r.row}`))
    }
  }
  return outcomes
}

/** The rows that didn't go in, in the same shape as the import sheet, so they can be fixed and picked again. */
export const failedSheets = (outcomes: Outcomes): Sheet[] =>
  LISTS.filter(({ kind }) => outcomes[kind]?.failed.length).map(({ kind, title, columns }) => ({
    name: title,
    filter: true,
    columns: [...columns.map((c) => ({ header: c.header, width: c.width })), { header: t('What is wrong'), width: 60 }, { header: t('Row in your file'), width: 16 }],
    rows: outcomes[kind]!.failed.map((f) => [...columns.map((c) => f.data[c.key]), f.reason, f.row]),
  }))

/** An empty import sheet, for one list or all four: only headings, and a first tab that explains them. */
export const blankSheets = (only?: Kind): Sheet[] => [
  {
    name: 'Read me',
    columns: [{ header: t('Tab'), width: 18 }, { header: t('Heading'), width: 16 }, { header: t('What goes in it'), width: 80, wrap: true }],
    rows: [
      ['', '', only ? t('Fill in the next tab and keep the headings as they are. Then pick this file in Campus setup > Import.') : t('Fill in the tabs you need and leave the rest empty. Keep the headings as they are. Then pick this file in Campus setup > Import.')],
      ['', '', t('Never write passwords here. CleanVIT makes a first password for each new supervisor.')],
      ...LISTS.filter((l) => !only || l.kind === only).flatMap(({ title, example, columns }) => [
        ...columns.map((c, i) => [i ? '' : title, c.header, `${c.optional ? `${t('Can be empty.')} ` : ''}${t(c.hint)}`]),
        ['', '', t('Example: {row}', { row: example })],
      ]),
    ],
  },
  ...LISTS.filter((l) => !only || l.kind === only).map(({ title, columns }) => ({ name: title, columns: columns.map((c) => ({ header: c.header, width: c.width })), rows: [] })),
]
