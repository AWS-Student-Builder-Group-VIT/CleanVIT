import { CheckCircle2, FileUp, Upload } from 'lucide-react'
import { useState, type ChangeEvent } from 'react'
import { t } from '@/lib/i18n'
import { useCampusImportRooms, useSuperadminImportStudents } from '@/lib/queries'
import { parseCsv } from '@/lib/csv'
import type { StudentImportRow } from '@/lib/types'
import { Button, Card, ErrorNote } from '@/components/ui'

/** The server takes up to 5000 rows per call; bigger files go in parts. */
const CHUNK = 5000

const pick = (r: Record<string, string>, ...names: string[]) => names.map((n) => r[n]).find((v) => v) ?? ''

const toStudent = (r: Record<string, string>): StudentImportRow => ({
  regNo: pick(r, 'regno', 'registrationnumber', 'registerno', 'reg'),
  email: pick(r, 'email', 'emailid', 'mail'),
  name: pick(r, 'name', 'studentname', 'fullname'),
  block: pick(r, 'block', 'hostelblock', 'hostel'),
  room: pick(r, 'room', 'roomno', 'roomnumber'),
})

const toRoom = (r: Record<string, string>) => ({ block: pick(r, 'block', 'hostelblock', 'hostel'), number: pick(r, 'room', 'roomno', 'roomnumber', 'number') })

/** `row` is the row in the person's own file, counting the headings as row 1. */
type Row<T> = { row: number; data: T }
type Failure = { row: number; who?: string; reason: string }
interface Parsed {
  rooms: Row<ReturnType<typeof toRoom>>[]
  students: Row<StudentImportRow>[]
  /** Rows with an empty column, left out before sending. */
  incomplete: Failure[]
}
interface Result {
  added: number
  skipped: number
  failed: Failure[]
}

function sort<T extends object>(rows: T[]): { ready: Row<T>[]; incomplete: Failure[] } {
  const ready: Row<T>[] = []
  const incomplete: Failure[] = []
  rows.forEach((data, i) => {
    if (Object.values(data).every(Boolean)) ready.push({ row: i + 2, data })
    else incomplete.push({ row: i + 2, reason: t('A column is empty') })
  })
  return { ready, incomplete }
}

/** Load rooms, then students, from a spreadsheet saved as CSV. */
export default function ImportPanel() {
  return (
    <>
      <p className="max-w-3xl text-sm text-muted">{t('In Excel use File > Save As > CSV, then pick the file here. Running the same file again is safe: nothing is added twice.')}</p>
      <div className="mt-4 grid max-w-5xl gap-5 lg:grid-cols-2">
        <Importer title={t('Rooms')} help={t('Columns: Block, Room. The block must already exist. Add rooms before students.')} example={'Block,Room\nA,101\nA,102\nB,1104'} kind="rooms" />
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
  const [file, setFile] = useState('')
  const [parsed, setParsed] = useState<Parsed | null>(null)
  const [error, setError] = useState('')
  const [result, setResult] = useState<Result | null>(null)
  const [busy, setBusy] = useState(false)
  const ready = parsed ? (kind === 'rooms' ? parsed.rooms.length : parsed.students.length) : 0

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setResult(null)
    setError('')
    setParsed(null)
    setFile('')
    if (/\.xlsx?$/i.test(f.name)) return setError(t('That is an Excel file. Save it as CSV first (File > Save As > CSV).'))
    const raw = parseCsv(await f.text())
    const r = sort(kind === 'rooms' ? raw.map(toRoom) : [])
    const s = sort(kind === 'students' ? raw.map(toStudent) : [])
    if (!r.ready.length && !s.ready.length) return setError(t('No rows with the right columns. Check the first row has the column names above.'))
    setFile(f.name)
    setParsed({ rooms: r.ready, students: s.ready, incomplete: [...r.incomplete, ...s.incomplete] })
  }

  const run = async () => {
    if (!parsed) return
    setBusy(true)
    setError('')
    const total: Result = { added: 0, skipped: 0, failed: [...parsed.incomplete] }
    try {
      if (kind === 'rooms') {
        for (let i = 0; i < parsed.rooms.length; i += CHUNK) {
          const part = parsed.rooms.slice(i, i + CHUNK)
          const res = await rooms.mutateAsync(part.map((r) => r.data))
          total.added += res.created
          total.skipped += res.skipped
          total.failed.push(...res.failed.map((f) => ({ row: part[f.row - 1]!.row, reason: f.reason })))
        }
      } else {
        for (let i = 0; i < parsed.students.length; i += CHUNK) {
          const part = parsed.students.slice(i, i + CHUNK)
          const res = await students.mutateAsync(part.map((r) => r.data))
          total.added += res.succeeded
          total.failed.push(...res.failed.map((f) => ({ row: part[f.row - 1]!.row, who: f.email, reason: f.reason })))
        }
      }
      total.failed.sort((a, b) => a.row - b.row)
      setResult(total)
      setParsed(null)
      setFile('')
    } catch (err) {
      setError((err as Error).message)
    } finally {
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
        <input type="file" accept=".csv,text/csv,.txt" className="sr-only" onChange={onFile} />
      </label>
      {parsed && (
        <div className="mt-3 rounded-2xl bg-brand-50 p-3 text-sm text-brand-900">
          {t('{file}: {n} rows ready', { file, n: ready })}
          {parsed.incomplete.length > 0 && ` · ${t('{n} rows missing a column will be left out', { n: parsed.incomplete.length })}`}
        </div>
      )}
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      {parsed && (
        <Button className="mt-3 w-full" loading={busy} onClick={run}>
          {t('Import {n} rows', { n: ready })}
        </Button>
      )}
      {result && (
        <div className="mt-3 space-y-2 rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden />
            {kind === 'rooms'
              ? t('{n} added, {skipped} already there, {failed} failed', { n: result.added, skipped: result.skipped, failed: result.failed.length })
              : t('{succeeded} imported, {failed} failed', { succeeded: result.added, failed: result.failed.length })}
          </p>
          {result.failed.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded-xl bg-white/80 p-2 text-xs text-red-700">
              {result.failed.map((f, i) => (
                <li key={i}>
                  {t('Row {n}', { n: f.row })}
                  {f.who ? ` (${f.who})` : ''}: {f.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  )
}
