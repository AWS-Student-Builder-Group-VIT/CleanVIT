import { CheckCircle2, FileUp, Upload } from 'lucide-react'
import { useState, type ChangeEvent } from 'react'
import { blockCode } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { useBlocks, useCampusImportRooms, useImportFinished, useSuperadminImportStudents } from '@/lib/queries'
import { parseCsv } from '@/lib/csv'
import type { StudentImportRow } from '@/lib/types'
import { Button, Card, ErrorNote } from '@/components/ui'

/** Rows sent per call: small enough to finish quickly, so a slow connection never times out. */
const CHUNK = 1000
/** More failed rows than this are counted, not listed. */
const SHOW_FAILED = 100
const count = (n: number) => n.toLocaleString('en-IN')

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

const pick = (r: Record<string, string>, ...names: string[]) => names.map((n) => r[n]).find((v) => v) ?? ''

const toStudent = (r: Record<string, string>): StudentImportRow => ({
  regNo: pick(r, 'regno', 'registrationnumber', 'registerno', 'reg'),
  email: pick(r, 'email', 'emailid', 'mail'),
  name: pick(r, 'name', 'studentname', 'fullname'),
  block: pick(r, 'block', 'hostelblock', 'hostel'),
  room: pick(r, 'room', 'roomno', 'roomnumber'),
})

const toRoom = (r: Record<string, string>) => ({
  block: pick(r, 'block', 'hostelblock', 'hostel'),
  number: pick(r, 'room', 'roomno', 'roomnumber', 'number'),
  beds: pick(r, 'beds', 'bed', 'noofbeds', 'capacity', 'sharing'),
})

/**
 * A new block's first rooms decide which rooms it can have, so a block is never split between two
 * calls: the second half would be refused.
 */
function wholeBlocks<T extends { data: { block: string } }>(rows: T[], codeOf: (name: string) => string): T[][] {
  const byBlock = new Map<string, T[]>()
  for (const r of rows) {
    const code = codeOf(r.data.block)
    byBlock.set(code, [...(byBlock.get(code) ?? []), r])
  }
  const parts: T[][] = []
  for (const group of byBlock.values()) {
    const last = parts.at(-1)
    if (last && last.length + group.length <= CHUNK) last.push(...group)
    else parts.push([...group])
  }
  return parts
}

/** `row` is the row in the person's own file, counting the headings as row 1. */
type Row<T> = { row: number; data: T }
type Failure = { row: number; who?: string; reason: string }
interface Parsed {
  rooms: Row<ReturnType<typeof toRoom>>[]
  students: Row<StudentImportRow>[]
  /** Rows with an empty column, left out before sending. */
  incomplete: Failure[]
  twice: Failure[]
}
interface Result {
  added: number
  updated: number
  skipped: number
  failed: Failure[]
}

function sort<T extends object>(rows: T[]): { ready: Row<T>[]; incomplete: Failure[] } {
  const ready: Row<T>[] = []
  const incomplete: Failure[] = []
  rows.forEach((data, i) => {
    if (Object.entries(data).every(([column, value]) => value || column === 'beds')) ready.push({ row: i + 2, data })
    else incomplete.push({ row: i + 2, reason: t('A column is empty') })
  })
  return { ready, incomplete }
}

/** Load rooms, then students, from a spreadsheet saved as CSV. */
export default function ImportPanel() {
  return (
    <>
      <p className="max-w-3xl text-sm text-muted">{t('In Excel use File > Save As > CSV, then pick the file here. Running the same file again is safe: nothing is added twice.')}</p>
      <div className="mt-4 grid max-w-5xl grid-cols-1 gap-5 lg:grid-cols-2">
        <Importer title={t('Rooms')} help={t('Columns: Block, Room, Beds. Beds can be left empty. A new block needs all its rooms in one file: later, rooms outside its floors are refused.')} example={'Block,Room,Beds\nT,501,3\nT,502,2\nN,1104,8'} kind="rooms" />
        <Importer
          title={t('Students')}
          help={t('Columns: Reg No, Email, Name, Block, Room. The room must already exist. They are approved straight away, so they can request cleaning on first sign-in.')}
          example={'Reg No,Email,Name,Block,Room\n22BCE1001,rahul.kumar2022@vitstudent.ac.in,Rahul Kumar,A,418'}
          kind="students"
        />
      </div>
    </>
  )
}

function Importer({ title, help, example, kind }: { title: string; help: string; example: string; kind: 'rooms' | 'students' }) {
  const students = useSuperadminImportStudents()
  const rooms = useCampusImportRooms()
  const finished = useImportFinished()
  const [file, setFile] = useState('')
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const [done, setDone] = useState(0)
  const [addBlocks, setAddBlocks] = useState(false)
  const blocks = useBlocks().data ?? []
  const ready = parsed ? (kind === 'rooms' ? parsed.rooms.length : parsed.students.length) : 0
  // Spelled like the server does it: "k", "K-block" and "K block" are all block K.
  const code = (name: string) => blockCode(name.trim().replace(/\s+block$/i, '')).toUpperCase()
  const known = new Set(blocks.map((b) => code(b.name)))
  const newBlocks = [...new Set((parsed?.rooms ?? []).map((r) => code(r.data.block)))].filter((b) => !known.has(b))

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setResult(null)
    setError('')
    setParsed(null)
    setAddBlocks(false)
    setFile('')
    if (/\.xlsx?$/i.test(f.name)) return setError(t('That is an Excel file. Save it as CSV first (File > Save As > CSV).'))
    const raw = parseCsv(await f.text())
    const r = sort(kind === 'rooms' ? raw.map(toRoom) : [])
    const s = sort(kind === 'students' ? raw.map(toStudent) : [])
    if (!r.ready.length && !s.ready.length) return setError(t('No rows with the right columns. Check the first row has the column names above.'))
    setFile(f.name)
    // Each part is checked by itself on the server, so look for repeats across the whole file here.
    const seen = new Set<string>()
    const twice: Failure[] = []
    const unique = s.ready.filter(({ row, data }) => {
      const email = data.email.toLowerCase()
      if (!seen.has(email)) return seen.add(email)
      twice.push({ row, who: email, reason: t('This email is in the file twice') })
      return false
    })
    setParsed({ rooms: r.ready, students: unique, incomplete: [...r.incomplete, ...s.incomplete], twice })
  }

  const run = async () => {
    if (!parsed) return
    setBusy(true)
    setError('')
    setDone(0)
    const total: Result = { added: 0, updated: 0, skipped: 0, failed: [...parsed.incomplete, ...parsed.twice] }
    try {
      if (kind === 'rooms') {
        let sent = 0
        for (const part of wholeBlocks(parsed.rooms, code)) {
          const res = await withRetry(() => rooms.mutateAsync({ rows: part.map((r) => r.data), addBlocks }))
          total.added += res.created
          total.updated += res.updated
          total.skipped += res.skipped
          total.failed.push(...res.failed.map((f) => ({ row: part[f.row - 1]!.row, reason: f.reason })))
          setDone((sent += part.length))
        }
      } else {
        for (let i = 0; i < parsed.students.length; i += CHUNK) {
          const part = parsed.students.slice(i, i + CHUNK)
          const res = await withRetry(() => students.mutateAsync(part.map((r) => r.data)))
          total.added += res.created
          total.updated += res.updated
          total.skipped += res.unchanged
          total.failed.push(...res.failed.map((f) => ({ row: part[f.row - 1]!.row, who: f.email, reason: f.reason })))
          setDone(i + part.length)
        }
      }
      total.failed.sort((a, b) => a.row - b.row)
      setResult(total)
      setParsed(null)
      setFile('')
    } catch (err) {
      setError(`${(err as Error).message} ${t('Rows sent so far are saved. Press Import again to finish.')}`)
    } finally {
      finished()
      setBusy(false)
    }
  }

  return (
    <Card>
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <FileUp className="size-5 text-brand-600" aria-hidden />
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted">{help}</p>
      <pre className="mt-3 overflow-x-auto rounded-2xl bg-sand p-3 text-xs text-ink/80">{example}</pre>
      <label className="mt-4 flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-white px-5 text-[15px] font-semibold ring-1 ring-line focus-within:ring-2 focus-within:ring-brand-400 hover:bg-brand-50">
        <Upload className="size-4" aria-hidden />
        {file ? t('Pick another file') : t('Pick CSV file')}
        <input type="file" accept=".csv,text/csv,.txt" className="sr-only" disabled={busy} onChange={onFile} />
      </label>
      {parsed && (
        <div className="mt-3 rounded-2xl bg-brand-50 p-3 text-sm text-brand-900">
          {t('{file}: {n} rows ready', { file, n: count(ready) })}
          {parsed.incomplete.length > 0 && ` · ${t('{n} rows missing a column will be left out', { n: parsed.incomplete.length })}`}
        </div>
      )}
      {newBlocks.length > 0 && (
        <label className="mt-3 flex cursor-pointer items-start gap-3 rounded-2xl p-3 text-sm ring-1 ring-line">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand-600" checked={addBlocks} disabled={busy} onChange={(e) => setAddBlocks(e.target.checked)} />
          <span>
            <span className="font-semibold">{newBlocks.length === 1 ? t('Add 1 new block') : t('Add {n} new blocks', { n: newBlocks.length })}</span>
            <span className="block text-muted">{t('Not in CleanVIT yet: {list}. Without the tick, their rooms are left out.', { list: newBlocks.slice(0, 30).join(', ') })}</span>
          </span>
        </label>
      )}
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      {parsed && (
        <Button className="mt-3 w-full" loading={busy} onClick={run}>
          {t('Import {n} rows', { n: count(ready) })}
        </Button>
      )}
      {busy && (
        <div className="mt-3">
          <div className="h-2 overflow-hidden rounded-full bg-sand" role="progressbar" aria-label={t('Import progress')} aria-valuemin={0} aria-valuemax={ready} aria-valuenow={done}>
            <div className="h-full rounded-full bg-brand-500 transition-[width]" style={{ width: `${ready ? (done / ready) * 100 : 0}%` }} />
          </div>
          <p className="mt-1.5 text-sm text-muted">{t('{done} of {n} done. Keep this page open.', { done: count(done), n: count(ready) })}</p>
        </div>
      )}
      {result && (
        <div className="mt-3 space-y-2 rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden />
            {kind === 'rooms'
              ? t('{n} added, {updated} bed counts changed, {skipped} already there, {failed} failed', { n: count(result.added), updated: count(result.updated), skipped: count(result.skipped), failed: count(result.failed.length) })
              : t('{created} added, {updated} updated, {same} already correct, {failed} failed', { created: count(result.added), updated: count(result.updated), same: count(result.skipped), failed: count(result.failed.length) })}
          </p>
          {result.failed.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded-xl bg-white/80 p-2 text-xs text-red-700">
              {result.failed.slice(0, SHOW_FAILED).map((f, i) => (
                <li key={i}>
                  {t('Row {n}', { n: f.row })}
                  {f.who ? ` (${f.who})` : ''}: {f.reason}
                </li>
              ))}
              {result.failed.length > SHOW_FAILED && <li>{t('and {n} more', { n: count(result.failed.length - SHOW_FAILED) })}</li>}
            </ul>
          )}
        </div>
      )}
    </Card>
  )
}
