import { AlertTriangle, Plus, RotateCcw } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { blockCode } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { useCampus, useCreateBlock, useReopenBlock, useSuperadminStudents, useSuperadminSupervisors } from '@/lib/queries'
import type { Campus, CampusBlock } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, Card, ErrorNote, Input, Page, Spinner } from '@/components/ui'
import ActivityPanel from './ActivityPanel'
import ImportPanel from './ImportPanel'
import { Field, FormSheet, roomsAndStudents, selectClass } from './parts'
import StaffPanel from './StaffPanel'
import StudentsPanel from './StudentsPanel'
import SupervisorsPanel from './SupervisorsPanel'

const TABS = [
  { id: 'blocks', label: 'Blocks' },
  { id: 'supervisors', label: 'Supervisors' },
  { id: 'staff', label: 'Cleaning staff' },
  { id: 'students', label: 'Students' },
  { id: 'import', label: 'Import' },
  { id: 'activity', label: 'Activity' },
] as const

/** Superadmin: the hostel's blocks, rooms, supervisors and students, all from one place. */
export default function CampusSetup() {
  const [params, setParams] = useSearchParams()
  const tab = TABS.find((x) => x.id === params.get('tab'))?.id ?? 'blocks'
  const { data, isLoading, error } = useCampus()
  const supervisors = useSuperadminSupervisors()
  const students = useSuperadminStudents({ pageSize: 1 })
  const [adding, setAdding] = useState(false)
  const counts: Record<string, number | undefined> = {
    blocks: data?.blocks.filter((b) => !b.closedAt).length,
    supervisors: supervisors.data?.length,
    students: students.data?.total,
  }

  return (
    <>
      <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
        <header className="flex flex-wrap items-center gap-3 pt-6 md:pt-10">
          <div className="min-w-0 flex-1">
            <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('Campus setup')}</h1>
            <p className="text-sm text-muted">{t('Blocks, rooms, supervisors and students, all in one place.')}</p>
          </div>
          {tab === 'blocks' && (
            <Button size="sm" className="w-auto" onClick={() => setAdding(true)}>
              <Plus className="size-4" aria-hidden />
              {t('Add block')}
            </Button>
          )}
        </header>
        <nav aria-label={t('Campus setup')} className="-mx-5 mt-5 flex gap-2 overflow-x-auto px-5 py-1 md:mx-0 md:flex-wrap md:px-0">
          {TABS.map(({ id, label }) => (
            <button
              key={id}
              type="button"
              aria-current={tab === id ? 'page' : undefined}
              onClick={() => setParams(id === 'blocks' ? {} : { tab: id })}
              className={cn('h-10 shrink-0 rounded-full px-4 text-sm font-semibold transition', tab === id ? 'bg-ink text-white' : 'bg-white text-ink ring-1 ring-line hover:bg-brand-50')}
            >
              {t(label)}
              {counts[id] !== undefined && <span className={cn('ml-1.5', tab === id ? 'text-white/70' : 'text-muted')}>{counts[id]}</span>}
            </button>
          ))}
        </nav>
        <div className="mt-5">
          {tab === 'blocks' && (isLoading ? <Spinner /> : error ? <ErrorNote message={error.message} /> : data && <Blocks campus={data} />)}
          {tab === 'supervisors' && <SupervisorsPanel />}
          {tab === 'staff' && <StaffPanel />}
          {tab === 'students' && <StudentsPanel key={params.get('show') ?? ''} startWithoutRoom={params.get('show') === 'no-room'} />}
          {tab === 'import' && <ImportPanel />}
          {tab === 'activity' && <ActivityPanel />}
        </div>
      </Page>
      <AddBlock open={adding} onClose={() => setAdding(false)} />
    </>
  )
}

function Blocks({ campus }: { campus: Campus }) {
  const open = campus.blocks.filter((b) => !b.closedAt)
  const closed = campus.blocks.filter((b) => b.closedAt)
  const reopen = useReopenBlock()
  return (
    <>
      <Attention blocks={open} studentsWithoutRoom={campus.studentsWithoutRoom} />
      {open.length === 0 ? (
        <Card className="text-center text-muted">{t('No blocks yet. Add your first block to begin.')}</Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {open.map((b) => (
            <li key={b.id}>
              <Link to={`/admin/setup/blocks/${b.id}`} className="flex h-full items-center gap-4 rounded-3xl bg-white p-4 ring-1 ring-line transition hover:ring-2 hover:ring-brand-400">
                <span className="grid h-14 min-w-14 max-w-24 shrink-0 place-items-center rounded-2xl bg-brand-50 px-2 text-xl font-extrabold text-brand-800">
                  <span className="max-w-full truncate">{blockCode(b.name)}</span>
                </span>
                <span className="min-w-0 flex-1 text-sm">
                  <span className="block truncate text-base font-bold">{b.name}</span>
                  <span className="block text-muted">
                    {roomsAndStudents(b.rooms, b.students)}
                  </span>
                  <span className={cn('block', b.supervisors ? 'text-muted' : 'font-semibold text-amber-800')}>
                    {b.supervisors === 0 ? t('No supervisor') : b.supervisors === 1 ? t('1 supervisor') : t('{n} supervisors', { n: b.supervisors })}
                    {b.openRequests > 0 && <span className="font-normal text-muted">{` · ${t('{n} open', { n: b.openRequests })}`}</span>}
                  </span>
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {closed.length > 0 && (
        <section className="mt-8">
          <h2 className="font-bold">{t('Closed blocks')}</h2>
          <p className="text-sm text-muted">{t('Hidden from students and supervisors. Their past requests stay in reports.')}</p>
          <ul className="mt-3 max-w-3xl space-y-2">
            {closed.map((b) => (
              <li key={b.id} className="flex items-center gap-3 rounded-2xl bg-white px-4 py-3 ring-1 ring-line">
                <span className="min-w-0 flex-1 truncate font-semibold text-muted">{b.name}</span>
                <Button
                  size="sm"
                  variant="secondary"
                  className="w-auto"
                  loading={reopen.isPending && reopen.variables === b.id}
                  onClick={() => reopen.mutate(b.id, { onSuccess: () => toast.success(t('{name} is open again', { name: b.name })), onError: (e) => toast.error(e.message) })}
                >
                  <RotateCcw className="size-4" aria-hidden />
                  {t('Reopen')}
                </Button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  )
}

/** What still needs doing before every block works. Hidden when there is nothing. */
function Attention({ blocks, studentsWithoutRoom }: { blocks: CampusBlock[]; studentsWithoutRoom: number }) {
  const noSupervisor = blocks.filter((b) => !b.supervisors)
  const noRooms = blocks.filter((b) => !b.rooms)
  const noBeds = blocks.filter((b) => b.roomsWithoutBeds)
  const overfull = blocks.filter((b) => b.overfullRooms)
  if (!noSupervisor.length && !noRooms.length && !noBeds.length && !overfull.length && !studentsWithoutRoom) return null
  const line = (label: string, list: CampusBlock[]) =>
    list.length > 0 && (
      <li>
        {label}{' '}
        {list.map((b, i) => (
          <span key={b.id}>
            {i > 0 && ', '}
            <Link to={`/admin/setup/blocks/${b.id}`} className="font-semibold underline underline-offset-2">
              {b.name}
            </Link>
          </span>
        ))}
      </li>
    )
  return (
    <div className="mb-4 flex gap-3 rounded-3xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200">
      <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden />
      <div className="min-w-0">
        <h2 className="font-bold">{t('Needs attention')}</h2>
        <ul className="mt-1 space-y-1">
          {line(t('No supervisor:'), noSupervisor)}
          {line(t('No rooms:'), noRooms)}
          {line(t('More students than beds:'), overfull)}
          {line(t('Beds not filled in, so no limit:'), noBeds)}
          {studentsWithoutRoom > 0 && (
            <li>
              <Link to="/admin/setup?tab=students&show=no-room" className="font-semibold underline underline-offset-2">
                {studentsWithoutRoom === 1 ? t('1 student has no room') : t('{n} students have no room', { n: studentsWithoutRoom })}
              </Link>
            </li>
          )}
        </ul>
      </div>
    </div>
  )
}

const NEW_BLOCK = { name: '', withRooms: true, first: '1', last: '4', perFloor: '20', supervisorId: '' }

function AddBlock({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateBlock()
  const navigate = useNavigate()
  const supervisors = (useSuperadminSupervisors().data ?? []).filter((s) => s.isActive).sort((a, b) => a.name.localeCompare(b.name))
  const [form, setForm] = useState(NEW_BLOCK)
  const [error, setError] = useState('')
  const set = (part: Partial<typeof NEW_BLOCK>) => setForm((f) => ({ ...f, ...part }))
  const [first, last, perFloor] = [form.first, form.last, form.perFloor].map((v) => (/^\d+$/.test(v) ? Number(v) : NaN)) as [number, number, number]
  const floorsOk = first <= last && last <= 30 && perFloor >= 1 && perFloor <= 99
  const label = (floor: number, n: number) => `${floor === 0 ? 'G' : floor}${String(n).padStart(2, '0')}`

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!form.name.trim()) return setError(t('Give the block a name.'))
    if (form.withRooms && !floorsOk) return setError(t('Floors go from 0 (ground) to 30, with 1 to 99 rooms on each.'))
    setError('')
    create.mutate(
      { name: form.name.trim(), ...(form.withRooms ? { floors: { first, last, roomsPerFloor: perFloor } } : {}), ...(form.supervisorId ? { supervisorId: form.supervisorId } : {}) },
      {
        onSuccess: (b) => {
          toast.success(t('{name} added', { name: b.name }))
          setForm(NEW_BLOCK)
          onClose()
          navigate(`/admin/setup/blocks/${b.id}`)
        },
        onError: (err) => setError(err.message),
      },
    )
  }

  return (
    <FormSheet open={open} title={t('Add block')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('Block name')} hint={t('Just the letter or name, like K or Annex.')}>
          <Input autoFocus maxLength={10} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="K" />
        </Field>
        <label className="flex items-center gap-3 text-sm font-semibold">
          <input type="checkbox" checked={form.withRooms} onChange={(e) => set({ withRooms: e.target.checked })} className="size-5 accent-brand-500" />
          {t('Add its rooms now')}
        </label>
        {form.withRooms && (
          <div>
            <div className="grid grid-cols-3 gap-2">
              <Field label={t('First floor')}>
                <Input inputMode="numeric" value={form.first} onChange={(e) => set({ first: e.target.value })} />
              </Field>
              <Field label={t('Last floor')}>
                <Input inputMode="numeric" value={form.last} onChange={(e) => set({ last: e.target.value })} />
              </Field>
              <Field label={t('Rooms each')}>
                <Input inputMode="numeric" value={form.perFloor} onChange={(e) => set({ perFloor: e.target.value })} />
              </Field>
            </div>
            <p className="mt-2 text-xs text-muted">
              {floorsOk ? t('{n} rooms, {from} to {to}. Use 0 for the ground floor.', { n: (last - first + 1) * perFloor, from: label(first, 1), to: label(last, perFloor) }) : t('Floors go from 0 (ground) to 30, with 1 to 99 rooms on each.')}
            </p>
            <p className="mt-1 text-xs font-semibold text-amber-800">{t('This fixes which rooms the block can ever have. If floors differ, untick this and type them on the next page.')}</p>
          </div>
        )}
        <Field label={t('Supervisor (optional)')} hint={t('You can also add a new supervisor on the next page.')}>
          <select className={selectClass} value={form.supervisorId} onChange={(e) => set({ supervisorId: e.target.value })}>
            <option value="">{t('Choose later')}</option>
            {supervisors.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select>
        </Field>
        {error && <ErrorNote message={error} />}
        <Button type="submit" className="w-full" loading={create.isPending}>
          {t('Add block')}
        </Button>
      </form>
    </FormSheet>
  )
}
