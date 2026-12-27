import { Check, Download, FileSpreadsheet, ShieldCheck, Trash2 } from 'lucide-react'
import { useState, type FormEvent, type ReactNode } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import { useDownloadYear, useEndYear, useYearEnd } from '@/lib/queries'
import { Button, Card, ErrorNote, Input, Spinner } from '@/components/ui'
import { Field } from './parts'

const count = (n: number) => n.toLocaleString('en-IN')

const REMOVED = [
  'Student accounts, with names, emails and registration numbers',
  'Which room each student lives in, and their timetables',
  'Notes, reasons and messages typed on requests, by students or staff',
  'Student names in Activity',
]
const KEPT = [
  'Blocks, rooms, beds, room types and booking limits',
  'Supervisors, cleaning staff and their sign-ins',
  'Past requests without the student: room, dates, what was cleaned, housekeeper and stars',
]

/** Ends the hostel year: removes every student for good, then asks for this year's list. */
export default function YearEndPanel({ onEnded }: { onEnded: () => void }) {
  const { data, error, isLoading } = useYearEnd()
  const download = useDownloadYear()
  const end = useEndYear()
  const [skipFile, setSkipFile] = useState(false)
  const [typed, setTyped] = useState('')

  if (isLoading) return <Spinner />
  if (error || !data) {
    const old = (error as { status?: number } | null)?.status === 404
    return <ErrorNote message={old ? t('The CleanVIT server is older than this page, so the year cannot be ended here yet.') : (error?.message ?? '')} />
  }
  if (!data.students) return <Card className="max-w-3xl text-center text-muted">{t('There are no students to remove.')}</Card>

  const ready = download.isSuccess || skipFile
  const matches = typed.replace(/[\s,]/g, '') === String(data.students)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!ready || !matches) return
    end.mutate(data.students, {
      onSuccess: (gone) => {
        toast.success(t("{n} students removed. Now import this year's list.", { n: count(gone.students) }))
        onEnded()
      },
      onError: () => setTyped(''),
    })
  }

  return (
    <form onSubmit={submit} className="max-w-3xl space-y-4">
      <Card>
        <h2 className="text-lg font-bold">{t('End the year')}</h2>
        <p className="mt-1 text-sm text-muted">{t('For when students leave and a new list comes in. It removes every student in every block, so you can import the new ones.')}</p>
        <div className="mt-4 grid gap-3 sm:grid-cols-2">
          <List title={t('Removed for good')} items={REMOVED} tone="bg-red-50 text-red-900" icon={<Trash2 className="size-4 shrink-0" aria-hidden />} />
          <List title={t('Stays as it is')} items={KEPT} tone="bg-emerald-50 text-emerald-900" icon={<ShieldCheck className="size-4 shrink-0" aria-hidden />} />
        </div>
        <dl className="mt-4 grid grid-cols-3 gap-2 text-center">
          {[
            [data.students, t('students removed')],
            [data.openRequests, t('open requests cancelled')],
            [data.requests, t('requests kept without names')],
          ].map(([n, label]) => (
            <div key={label} className="flex flex-col-reverse justify-end rounded-2xl p-3 ring-1 ring-line">
              <dt className="text-xs text-muted">{label}</dt>
              <dd className="text-2xl font-extrabold">{count(n as number)}</dd>
            </div>
          ))}
        </dl>
      </Card>

      <Card>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <FileSpreadsheet className="size-5 text-brand-600" aria-hidden />
          {t("1. Download last year's Excel")}
        </h2>
        <p className="mt-1 text-sm text-muted">{t('Every student and every request of the year. This is the only copy with names, so keep it somewhere safe. Its Students tab can be imported again if every student in it has a registration number.')}</p>
        <Button type="button" variant="secondary" className="mt-3 w-full sm:w-auto" loading={download.isPending} disabled={end.isPending} onClick={() => download.mutate(data.since)}>
          {download.isSuccess ? <Check className="size-4 text-emerald-600" aria-hidden /> : <Download className="size-4" aria-hidden />}
          {download.isSuccess ? t('Downloaded. Download again') : t('Download Excel')}
        </Button>
        {download.error && <div className="mt-3"><ErrorNote message={download.error.message} /></div>}
        {!download.isSuccess && (
          <label className="mt-3 flex items-center gap-2 text-sm">
            <input type="checkbox" className="size-4 shrink-0 accent-brand-600" checked={skipFile} onChange={(e) => setSkipFile(e.target.checked)} />
            {t("I don't need the file")}
          </label>
        )}
      </Card>

      <Card>
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <Trash2 className="size-5 text-red-600" aria-hidden />
          {t('2. Remove all students')}
        </h2>
        <p className="mt-1 text-sm text-muted">{t('This cannot be undone. Students are signed out at once, and open requests in every block are cancelled.')}</p>
        <div className="mt-3">
          <Field label={t('Type the number of students, {n}, to confirm', { n: count(data.students) })}>
            <Input inputMode="numeric" autoComplete="off" value={typed} disabled={!ready || end.isPending} onChange={(e) => setTyped(e.target.value)} />
          </Field>
        </div>
        {!ready && <p className="mt-2 text-sm text-muted">{t('Download the Excel first.')}</p>}
        {end.error && <div className="mt-3"><ErrorNote message={end.error.message} /></div>}
        <Button type="submit" className="mt-4 w-full bg-red-600 text-white hover:bg-red-700" loading={end.isPending} disabled={!ready || !matches}>
          {t('Remove all students')}
        </Button>
      </Card>
    </form>
  )
}

function List({ title, items, tone, icon }: { title: string; items: string[]; tone: string; icon: ReactNode }) {
  return (
    <section className={`rounded-2xl p-4 text-sm ${tone}`}>
      <h3 className="flex items-center gap-2 font-bold">
        {icon}
        {title}
      </h3>
      <ul className="mt-2 list-disc space-y-1 pl-5">
        {items.map((i) => (
          <li key={i}>{t(i)}</li>
        ))}
      </ul>
    </section>
  )
}
