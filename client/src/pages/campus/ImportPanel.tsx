import { AlertTriangle, CheckCircle2, Copy, Download, FileUp, KeyRound, Upload } from 'lucide-react'
import { useState, type ChangeEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import { blankSheets, failedSheets, LISTS, newBlocksIn, sortTabs, type Failure, type Kind, type Lists, type Options, type Outcome, type Outcomes } from '@/lib/importFile'
import { useBlocks, useImportFinished, useSendLists } from '@/lib/queries'
import { readSpreadsheet } from '@/lib/readSheet'
import type { NewPassword } from '@/lib/types'
import { cn } from '@/lib/utils'
import { downloadXlsx } from '@/lib/xlsx'
import { Button, Card, ErrorNote } from '@/components/ui'

/** More problem rows than this are counted, not listed. */
const SHOW_FAILED = 50
const count = (n: number) => n.toLocaleString('en-IN')
const sum = (outcomes: Outcomes, part: (o: Outcome) => number) => Object.values(outcomes).reduce((n, o) => n + part(o), 0)
const rowsIn = (lists: Lists) => Object.values(lists).reduce((n, l) => n + l.rows.length, 0)
const NO_OPTIONS: Options = { addBlocks: false, extendBlocks: false }

interface Picked {
  file: string
  lists: Lists
  ignored: string[]
  /** Lists that are in the file too, but not the one being imported. */
  others: Kind[]
  newBlocks: string[]
}

const HINTS: Record<Kind, string> = {
  rooms: 'Start here for a new block. This also makes the block.',
  supervisors: 'Their blocks have to be in CleanVIT first.',
  staff: 'Their blocks have to be in CleanVIT first.',
  students: 'Their rooms have to be in CleanVIT first.',
}
const titleOf = (kind: Kind) => t(LISTS.find((l) => l.kind === kind)!.title)

/** Rooms, supervisors, cleaning staff and students, each from its own file or all from one. Shows what will happen before saving anything. */
export default function ImportPanel() {
  const send = useSendLists()
  const finished = useImportFinished()
  const blocks = useBlocks()
  const [picked, setPicked] = useState<Picked | null>(null)
  const [options, setOptions] = useState(NO_OPTIONS)
  const [preview, setPreview] = useState<Outcomes | null>(null)
  const [result, setResult] = useState<Outcomes | null>(null)
  const [passwords, setPasswords] = useState<NewPassword[]>([])
  const [busy, setBusy] = useState<'reading' | 'checking' | 'saving' | null>(null)
  const [done, setDone] = useState(0)
  const [error, setError] = useState('')
  const total = picked ? rowsIn(picked.lists) : 0

  const check = async (p: Picked, next: Options) => {
    setOptions(next)
    setBusy('checking')
    setDone(0)
    setError('')
    setPreview(null)
    try {
      setPreview(await send({ lists: p.lists, options: next, check: { newBlocks: p.newBlocks }, onProgress: setDone }))
    } catch (err) {
      const { status, message } = err as { status?: number; message: string }
      setError(status === 404 ? t('The CleanVIT server is older than this page and cannot check files yet. Nothing was saved.') : `${message} ${t('Nothing was saved.')}`)
    } finally {
      setBusy(null)
    }
  }

  /** `only`: the list whose button was used. Without it, the headings decide what goes where. */
  const onFiles = async (files: File[], only?: Kind) => {
    setPicked(null)
    setPreview(null)
    setResult(null)
    setError('')
    setBusy('reading')
    try {
      const tabs = []
      for (const f of files) {
        const read = await readSpreadsheet(f).catch((err: Error) => {
          throw files.length > 1 ? new Error(`${f.name}: ${err.message}`) : err
        })
        // With several files, a row's place has to say which file it is in.
        tabs.push(...(files.length > 1 ? read.map((tab) => ({ ...tab, name: tab.name ? `${f.name} > ${tab.name}` : f.name })) : read))
      }
      const { lists, ignored, others } = sortTabs(tabs, only)
      if (Object.values(lists).every((l) => !l.rows.length && !l.failed.length)) {
        if (only && others.length) {
          throw new Error(t('This looks like {found}, not {wanted}. Use the button next to {found}. Nothing was saved.', { found: others.map(titleOf).join(', '), wanted: titleOf(only) }))
        }
        throw new Error(t('No filled-in rows found under headings CleanVIT knows. Download the blank sheet to see the headings, or rename yours to match.'))
      }
      const { data } = await blocks.refetch()
      const p = { file: files.map((f) => f.name).join(', '), lists, ignored, others, newBlocks: newBlocksIn(lists, (data ?? []).map((b) => b.name)) }
      setPicked(p)
      await check(p, NO_OPTIONS)
    } catch (err) {
      setError((err as Error).message)
      setBusy(null)
    }
  }

  const save = async () => {
    if (!picked) return
    setBusy('saving')
    setDone(0)
    setError('')
    let saved: Outcomes = {}
    try {
      saved = await send({ lists: picked.lists, options, onProgress: setDone, onList: (o) => (saved = o), onPasswords: (p) => setPasswords((old) => [...old, ...p]) })
      setPicked(null)
      setPreview(null)
    } catch (err) {
      setError(`${(err as Error).message} ${t('Rows sent so far are saved. Press Save again to finish.')}`)
    } finally {
      if (Object.keys(saved).length) setResult(saved)
      finished()
      setBusy(null)
    }
  }

  const usable = preview ? sum(preview, (o) => o.created + o.updated) : 0

  return (
    <div className="max-w-3xl space-y-4">
      {passwords.length > 0 && <Passwords passwords={passwords} onClose={() => setPasswords([])} />}
      <Card>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <FileUp className="size-5 text-brand-600" aria-hidden />
          {t('Import from Excel')}
        </h2>
        <p className="mt-1 text-sm text-muted">{t('Import each list from its own file. You see what will change before anything is saved. Importing the same file again is safe: nothing is added twice.')}</p>
        <ol className="mt-4 divide-y divide-line rounded-2xl ring-1 ring-line">
          {LISTS.map(({ kind, title }, i) => (
            <Source key={kind} title={`${i + 1}. ${t(title)}`} hint={t(HINTS[kind])} name={t(title)} busy={!!busy} onFiles={(files) => void onFiles(files, kind)} onBlank={() => downloadXlsx(`CleanVIT ${title.toLowerCase()} sheet.xlsx`, blankSheets(kind))} />
          ))}
        </ol>
        <ul className="mt-3 rounded-2xl ring-1 ring-line">
          <Source title={t('All in one file')} hint={t('One Excel file with a tab for each list. They are saved in the right order.')} name={t('All in one file')} busy={!!busy} onFiles={(files) => void onFiles(files)} onBlank={() => downloadXlsx('CleanVIT import sheet.xlsx', blankSheets())} />
        </ul>
        <p className="mt-3 text-sm text-muted">{t('You can pick several files at once, like one room file per block.')}</p>
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-semibold">{t('What goes in each list')}</summary>
          <dl className="mt-2 space-y-3">
            {LISTS.map(({ kind, title, columns }) => (
              <div key={kind}>
                <dt className="font-semibold">{t(title)}</dt>
                {columns.map((c) => (
                  <dd key={c.key} className="text-muted">
                    <span className="font-semibold text-ink/80">{c.header}</span>: {t(c.hint)}
                    {c.optional && ` ${t('Can be empty.')}`}
                  </dd>
                ))}
              </div>
            ))}
          </dl>
        </details>
      </Card>

      {busy && (
        <Card>
          <p className="text-sm font-semibold" role="status">
            {busy === 'reading' ? t('Reading the file…') : busy === 'checking' ? t('Checking {done} of {n} rows. Nothing is saved yet.', { done: count(done), n: count(total) }) : t('{done} of {n} done. Keep this page open.', { done: count(done), n: count(total) })}
          </p>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-sand" role="progressbar" aria-label={t('Import progress')} aria-valuemin={0} aria-valuemax={total} aria-valuenow={done}>
            <div className="h-full rounded-full bg-brand-500 transition-[width]" style={{ width: `${total ? (done / total) * 100 : 0}%` }} />
          </div>
        </Card>
      )}
      {error && <ErrorNote message={error} />}

      {picked && !busy && (
        <Card>
          <h2 className="text-lg font-bold">{t('Check before saving')}</h2>
          <p className="text-sm text-muted">
            {picked.file}. {t('Nothing is saved yet.')}
            {picked.ignored.length > 0 && ` ${t('Tabs left out, as their headings are not known: {list}.', { list: picked.ignored.map((n) => n || picked.file).join(', ') })}`}
            {picked.others.length > 0 && ` ${t('This file also has {list}. Import them with their own button.', { list: picked.others.map(titleOf).join(', ') })}`}
          </p>
          {picked.newBlocks.length > 0 && (
            <Tick needed checked={options.addBlocks} onChange={(addBlocks) => void check(picked, { ...options, addBlocks })} title={picked.newBlocks.length === 1 ? t('Add 1 new block') : t('Add {n} new blocks', { n: picked.newBlocks.length })}>
              {t('Not in CleanVIT yet: {list}. Tick this first if they are real blocks. Until then, everything in them is left out.', { list: picked.newBlocks.slice(0, 30).join(', ') })}
            </Tick>
          )}
          {picked.lists.rooms.rows.length > 0 && (
            <Tick checked={options.extendBlocks} onChange={(extendBlocks) => void check(picked, { ...options, extendBlocks })} title={t('This is the full, correct room list')}>
              {t("Also adds rooms outside a block's current floors. Without the tick, those rows fail, so a typing mistake cannot make a room.")}
            </Tick>
          )}
          {preview && (
            <>
              <Summary outcomes={preview} words={{ created: t('new'), updated: t('will change'), unchanged: t('already right'), failed: t('cannot be used') }} />
              <Button className="mt-4 w-full" disabled={!usable} onClick={save}>
                {usable ? (usable === 1 ? t('Save 1 row') : t('Save {n} rows', { n: count(usable) })) : t('Nothing to save')}
              </Button>
              {usable > 0 && sum(preview, (o) => o.failed.length) > 0 && <p className="mt-2 text-center text-sm text-muted">{t('Rows that cannot be used are left out. You can fix and import them later.')}</p>}
            </>
          )}
        </Card>
      )}

      {result && !busy && (
        <Card>
          <h2 className="flex items-center gap-2 text-lg font-bold">
            <CheckCircle2 className="size-5 text-emerald-600" aria-hidden />
            {t('Saved')}
          </h2>
          <Summary outcomes={result} words={{ created: t('added'), updated: t('changed'), unchanged: t('already right'), failed: t('left out') }} />
        </Card>
      )}
    </div>
  )
}

/** One thing to import: its file button and its blank sheet. */
function Source({ title, hint, name, busy, onFiles, onBlank }: { title: string; hint: string; name: string; busy: boolean; onFiles: (files: File[]) => void; onBlank: () => void }) {
  const pick = (e: ChangeEvent<HTMLInputElement>) => {
    const files = [...(e.target.files ?? [])]
    e.target.value = ''
    if (files.length) onFiles(files)
  }
  return (
    <li className="flex list-none flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
      <div className="min-w-48 flex-1">
        <p className="font-bold">{title}</p>
        <p className="text-sm text-muted">{hint}</p>
      </div>
      <Button size="sm" variant="ghost" className="w-auto" aria-label={`${t('Blank sheet')}: ${name}`} onClick={onBlank}>
        <Download className="size-4" aria-hidden />
        {t('Blank sheet')}
      </Button>
      <label className={cn('flex h-9 cursor-pointer items-center justify-center gap-2 rounded-[var(--btn-radius)] bg-brand-500 px-4 text-sm font-semibold text-on-brand focus-within:ring-2 focus-within:ring-ink hover:bg-brand-400', busy && 'pointer-events-none opacity-60')}>
        <Upload className="size-4" aria-hidden />
        {t('Pick file')}
        <input type="file" multiple accept=".xlsx,.csv,.txt,.xls" className="sr-only" aria-label={`${t('Pick file')}: ${name}`} disabled={busy} onChange={pick} />
      </label>
    </li>
  )
}

/** `needed`: stands out until it is ticked, as most of the file depends on it. */
function Tick({ needed, checked, onChange, title, children }: { needed?: boolean; checked: boolean; onChange: (checked: boolean) => void; title: string; children: ReactNode }) {
  return (
    <label className={cn('mt-3 flex cursor-pointer items-start gap-3 rounded-2xl p-3 text-sm ring-1', needed && !checked ? 'bg-amber-50 ring-amber-300' : 'ring-line')}>
      <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand-600" checked={checked} onChange={(e) => onChange(e.target.checked)} />
      <span>
        <span className="font-semibold">{title}</span>
        <span className="block text-muted">{children}</span>
      </span>
    </label>
  )
}

const NAME_OF: Record<Kind, (f: Failure) => string | undefined> = {
  rooms: (f) => [f.data.block, f.data.number].filter(Boolean).join(' '),
  supervisors: (f) => f.data.username || f.data.name,
  staff: (f) => f.data.empId || f.data.name,
  students: (f) => f.data.email || f.data.regNo || f.data.name,
}

/** Each list with its counts, then the rows with a problem and a way to get them back as Excel. */
function Summary({ outcomes, words }: { outcomes: Outcomes; words: Record<keyof Outcome, string> }) {
  const lists = LISTS.filter(({ kind }) => outcomes[kind])
  const failed = lists.flatMap(({ kind, title }) => outcomes[kind]!.failed.map((f) => ({ ...f, title, who: NAME_OF[kind](f) })))
  return (
    <>
      <ul className="mt-3 divide-y divide-line rounded-2xl ring-1 ring-line">
        {lists.map(({ kind, title }) => (
          <li key={kind} className="flex flex-wrap items-baseline gap-x-4 gap-y-0.5 px-4 py-3 text-sm">
            <span className="w-full font-bold sm:w-32">{t(title)}</span>
            {(['created', 'updated', 'unchanged', 'failed'] as const).map((k) => {
              const n = k === 'failed' ? outcomes[kind]!.failed.length : outcomes[kind]![k]
              return (
                n > 0 && (
                  <span key={k} className={k === 'failed' ? 'text-red-700' : k === 'unchanged' ? 'text-muted' : ''}>
                    <span className="font-bold">{count(n)}</span> {words[k]}
                  </span>
                )
              )
            })}
          </li>
        ))}
      </ul>
      {failed.length > 0 && (
        <div className="mt-3 rounded-2xl bg-red-50 p-3 text-sm text-red-800">
          <div className="flex flex-wrap items-center gap-2">
            <AlertTriangle className="size-4 shrink-0" aria-hidden />
            <span className="flex-1 font-semibold">{failed.length === 1 ? t('1 row has a problem') : t('{n} rows have a problem', { n: count(failed.length) })}</span>
            <Button size="sm" variant="secondary" className="w-auto" onClick={() => downloadXlsx('CleanVIT rows to fix.xlsx', failedSheets(outcomes))}>
              <Download className="size-4" aria-hidden />
              {t('Download these rows')}
            </Button>
          </div>
          <ul className="mt-2 max-h-56 space-y-1 overflow-y-auto rounded-xl bg-white/80 p-2 text-xs">
            {failed.slice(0, SHOW_FAILED).map((f, i) => (
              <li key={i}>
                <span className="font-semibold">
                  {f.tab || t(f.title)}, {t('row {n}', { n: f.row })}
                </span>
                {f.who ? ` (${f.who})` : ''}: {f.reason}
              </li>
            ))}
            {failed.length > SHOW_FAILED && <li>{t('and {n} more', { n: count(failed.length - SHOW_FAILED) })}</li>}
          </ul>
        </div>
      )}
    </>
  )
}

function Passwords({ passwords, onClose }: { passwords: NewPassword[]; onClose: () => void }) {
  const copyAll = async () => {
    try {
      await navigator.clipboard.writeText(['Name\tUsername\tPassword', ...passwords.map((p) => `${p.name}\t${p.username}\t${p.password}`)].join('\n'))
      toast.success(t('Copied'))
    } catch {
      toast.error(t("Couldn't copy. Select the text instead."))
    }
  }
  return (
    <Card className="bg-emerald-50 ring-emerald-200">
      <h2 className="flex items-center gap-2 text-lg font-bold text-emerald-900">
        <KeyRound className="size-5 shrink-0" aria-hidden />
        {t('First passwords for new supervisors')}
      </h2>
      <p className="text-sm text-emerald-900/80">{t('Shown only once, so copy them before you leave this page. Each supervisor chooses a new one when they first sign in.')}</p>
      <div className="mt-3 max-h-72 overflow-auto rounded-2xl bg-white ring-1 ring-emerald-200">
        <table className="w-full text-left text-sm">
          <thead className="text-xs text-muted">
            <tr>
              <th className="px-3 py-2">{t('Name')}</th>
              <th className="px-3 py-2">{t('Username')}</th>
              <th className="px-3 py-2">{t('Password')}</th>
            </tr>
          </thead>
          <tbody>
            {passwords.map((p) => (
              <tr key={p.username} className="border-t border-line">
                <td className="px-3 py-2">{p.name}</td>
                <td className="px-3 py-2 font-mono select-all">{p.username}</td>
                <td className="px-3 py-2 font-mono select-all">{p.password}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <Button size="sm" className="w-auto" onClick={copyAll}>
          <Copy className="size-4" aria-hidden />
          {t('Copy all')}
        </Button>
        <Button size="sm" variant="ghost" className="w-auto" onClick={onClose}>
          {t('I have saved them')}
        </Button>
      </div>
    </Card>
  )
}
