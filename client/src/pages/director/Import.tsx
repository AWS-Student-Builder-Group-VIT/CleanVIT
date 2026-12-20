import { CheckCircle2, FileUp, Upload } from 'lucide-react'
import { useState, type ChangeEvent } from 'react'
import { t } from '@/lib/i18n'
import { useImportRooms, useSuperadminImportStudents } from '@/lib/queries'
import { parseCsv } from '@/lib/csv'
import type { ImportResult, StudentImportRow, StudentImportSummary } from '@/lib/types'
import { Button, Card, ErrorNote, Page } from '@/components/ui'

/** The server takes up to 5000 rows per call; bigger files go in parts. */
const CHUNK = 5000

const pick = (r: Record<string, string>, ...names: string[]) => names.map((n) => r[n]).find((v) => v) ?? ''

function toStudents(rows: Record<string, string>[]): StudentImportRow[] {
  return rows.map((r) => ({
    regNo: pick(r, 'regno', 'registrationnumber', 'registerno', 'reg'),
    email: pick(r, 'email', 'emailid', 'mail'),
    name: pick(r, 'name', 'studentname', 'fullname'),
    block: pick(r, 'block', 'hostelblock', 'hostel'),
    room: pick(r, 'room', 'roomno', 'roomnumber'),
  }))
}

function toRooms(rows: Record<string, string>[]) {
  return rows.map((r) => ({ block: pick(r, 'block', 'hostelblock', 'hostel'), number: pick(r, 'room', 'roomno', 'roomnumber', 'number') }))
}

/** Superadmin: load the hostel's room list and students (pre-approved) from Excel. */
export default function Import() {
  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="pt-6 md:pt-10">
        <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('Import')}</h1>
        <p className="text-sm text-muted">{t('In Excel use File > Save As > CSV, then pick the file here. Running the same file again is safe: nothing is added twice.')}</p>
      </header>
      <div className="mt-6 grid max-w-5xl gap-5 lg:grid-cols-2">
        <Importer
          title={t('Rooms')}
          help={t('Columns: Block, Room. Add rooms before students.')}
          example={'Block,Room\nA,101\nA,102\nB,1104'}
          kind="rooms"
        />
        <Importer
          title={t('Students')}
          help={t("Columns: Reg No, Email, Name, Block, Room. They are approved straight away, so they can request cleaning on first sign-in.")}
          example={'Reg No,Email,Name,Block,Room\n22BCE1001,rahul.kumar2022@vitstudent.ac.in,Rahul Kumar,A,418'}
          kind="students"
        />
      </div>
    </Page>
  )
}

function Importer({ title, help, example, kind }: { title: string; help: string; example: string; kind: 'rooms' | 'students' }) {
  const students = useSuperadminImportStudents()
  const rooms = useImportRooms()
  const [file, setFile] = useState('')
  const [rows, setRows] = useState<Record<string, string>[]>([])
  const [error, setError] = useState('')
  const [result, setResult] = useState<ImportResult | null>(null)
  const [studentSummary, setStudentSummary] = useState<StudentImportSummary | null>(null)
  const [busy, setBusy] = useState(false)

  const onFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const f = e.target.files?.[0]
    e.target.value = ''
    if (!f) return
    setResult(null)
    setStudentSummary(null)
    setError('')
    if (/\.xlsx?$/i.test(f.name)) return setError(t('That is an Excel file. Save it as CSV first (File > Save As > CSV).'))
    const parsed = parseCsv(await f.text())
    const usable = kind === 'rooms' ? toRooms(parsed).filter((r) => r.block && r.number) : toStudents(parsed).filter((r) => r.email && r.name && r.block && r.room)
    if (!usable.length) return setError(t("No rows with the right columns. Check the first row has the column names above."))
    setFile(f.name)
    setRows(parsed)
  }

  const run = async () => {
    setBusy(true)
    setError('')
    const total: ImportResult = { created: 0, updated: 0, skipped: 0 }
    const stuTotal: StudentImportSummary = { succeeded: 0, failed: [] }
    try {
      if (kind === 'rooms') {
        const all = toRooms(rows).filter((r) => r.block && r.number)
        for (let i = 0; i < all.length; i += CHUNK) add(total, await rooms.mutateAsync(all.slice(i, i + CHUNK)))
        setResult(total)
      } else {
        const all = toStudents(rows).filter((r) => r.email && r.name && r.block && r.room).map((r) => ({ ...r, regNo: r.regNo || r.email.split('@')[0]! }))
        for (let i = 0; i < all.length; i += CHUNK) {
          const part = await students.mutateAsync(all.slice(i, i + CHUNK))
          stuTotal.succeeded += part.succeeded
          stuTotal.failed.push(...part.failed.map((f) => ({ ...f, row: f.row + i })))
        }
        setStudentSummary(stuTotal)
      }
      setRows([])
      setFile('')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const ready = kind === 'rooms' ? toRooms(rows).filter((r) => r.block && r.number).length : toStudents(rows).filter((r) => r.email && r.name && r.block && r.room).length

  return (
    <Card>
      <h2 className="flex items-center gap-2 text-lg font-bold">
        <FileUp className="size-5 text-brand-600" aria-hidden />
        {title}
      </h2>
      <p className="mt-1 text-sm text-muted">{help}</p>
      <pre className="mt-3 overflow-x-auto rounded-2xl bg-sand p-3 text-xs text-ink/80">{example}</pre>
      <label className="mt-4 flex h-11 cursor-pointer items-center justify-center gap-2 rounded-full bg-white px-5 text-[15px] font-semibold ring-1 ring-line hover:bg-brand-50">
        <Upload className="size-4" aria-hidden />
        {file ? t('Pick another file') : t('Pick CSV file')}
        <input type="file" accept=".csv,text/csv,.txt" className="sr-only" onChange={onFile} />
      </label>
      {file && (
        <div className="mt-3 rounded-2xl bg-brand-50 p-3 text-sm text-brand-900">
          {t('{file}: {n} rows ready', { file, n: ready })}
          {rows.length > ready && ` · ${t('{n} rows missing a column will be left out', { n: rows.length - ready })}`}
        </div>
      )}
      {error && <ErrorNote message={error} />}
      {file && (
        <Button className="mt-3 w-full" loading={busy} onClick={run}>
          {t('Import {n} rows', { n: ready })}
        </Button>
      )}
      {result && (
        <p className="mt-3 flex items-center gap-2 rounded-2xl bg-emerald-50 p-3 text-sm font-semibold text-emerald-800">
          <CheckCircle2 className="size-4 shrink-0" aria-hidden />
          {t('Done: {created} added, {updated} updated, {skipped} skipped', { created: result.created, updated: result.updated, skipped: result.skipped })}
        </p>
      )}
      {studentSummary && (
        <div className="mt-3 space-y-2 rounded-2xl bg-emerald-50 p-3 text-sm text-emerald-900">
          <p className="flex items-center gap-2 font-semibold">
            <CheckCircle2 className="size-4 shrink-0" aria-hidden />
            {t('{succeeded} imported, {failed} failed', { succeeded: studentSummary.succeeded, failed: studentSummary.failed.length })}
          </p>
          {studentSummary.failed.length > 0 && (
            <ul className="max-h-40 space-y-1 overflow-y-auto rounded-xl bg-white/80 p-2 text-xs text-red-700">
              {studentSummary.failed.map((f, idx) => (
                <li key={idx}>
                  Row {f.row}{f.email ? ` (${f.email})` : ''}: {f.reason}
                </li>
              ))}
            </ul>
          )}
        </div>
      )}
    </Card>
  )
}

function add(total: ImportResult, part: ImportResult) {
  total.created += part.created
  total.updated += part.updated
  total.skipped += part.skipped
}
