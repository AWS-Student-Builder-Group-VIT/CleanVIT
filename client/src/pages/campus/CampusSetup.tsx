import { AlertTriangle, Plus, RotateCcw } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { blockCode, blockNameProblem, cleanBlockName, fullBlockName, HOSTELS, hostelOf, MAX_FLOOR, type Hostel } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { useCampus, useCreateBlock, useRenameBlock, useReopenBlock, useSuperadminStudents, useSuperadminSupervisors } from '@/lib/queries'
import type { Campus, CampusBlock } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, Card, ErrorNote, Input, Page, Spinner } from '@/components/ui'
import ActivityPanel from './ActivityPanel'
import ImportPanel from './ImportPanel'
import { BlockNameInput, Field, FormSheet, roomsAndStudents, selectClass } from './parts'
import StaffPanel from './StaffPanel'
import StudentsPanel from './StudentsPanel'
import SupervisorsPanel from './SupervisorsPanel'
import YearEndPanel from './YearEndPanel'

const TABS = [
  { id: 'blocks', label: 'Blocks' },
  { id: 'supervisors', label: 'Supervisors' },
  { id: 'staff', label: 'Cleaning staff' },
  { id: 'students', label: 'Students' },
  { id: 'import', label: 'Import' },
  { id: 'activity', label: 'Activity' },
  { id: 'year-end', label: 'Year end' },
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
          {students.data?.total === 0 && !!counts.blocks && (
            <div className="mb-4 flex max-w-3xl flex-wrap items-center gap-3 rounded-3xl bg-amber-50 p-4 text-sm text-amber-900 ring-1 ring-amber-200" role="status">
              <AlertTriangle className="size-5 shrink-0" aria-hidden />
              <span className="min-w-48 flex-1">
                <span className="block font-bold">{t('No students yet')}</span>
                {tab === 'import' ? t("Pick this year's file in the Students row below, so each student has their room.") : t("Import this year's list, so each student has their room.")}
              </span>
              {tab !== 'import' && (
                <Button size="sm" className="w-auto" onClick={() => setParams({ tab: 'import' })}>
                  {t('Import students')}
                </Button>
              )}
            </div>
          )}
          {/* A failed refresh must not hide the list that is already here. */}
          {tab === 'blocks' && (isLoading ? <Spinner /> : data ? <Blocks campus={data} /> : error && <ErrorNote message={error.message} />)}
          {tab === 'supervisors' && <SupervisorsPanel />}
          {tab === 'staff' && <StaffPanel />}
          {tab === 'students' && <StudentsPanel key={params.get('show') ?? ''} startWithoutRoom={params.get('show') === 'no-room'} />}
          {tab === 'import' && <ImportPanel />}
          {tab === 'activity' && <ActivityPanel />}
          {tab === 'year-end' && <YearEndPanel onEnded={() => setParams({ tab: 'import' })} />}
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
  const [picked, setPicked] = useState<Hostel | ''>('')
  const hostels = HOSTELS.filter((h) => open.some((b) => hostelOf(b.name) === h))
  // The filter hides itself when it stops being useful, and must not keep hiding blocks then.
  const hostel = hostels.length > 1 ? picked : ''
  return (
    <>
      <Attention blocks={open} studentsWithoutRoom={campus.studentsWithoutRoom} />
      {hostels.length > 1 && (
        <div role="group" aria-label={t('Hostel')} className="mb-4 flex gap-2">
          {(['', ...hostels] as const).map((h) => (
            <button key={h} type="button" aria-pressed={hostel === h} onClick={() => setPicked(h)} className={cn('h-9 rounded-full px-3.5 text-sm font-semibold transition', hostel === h ? 'bg-brand-500 text-ink' : 'bg-white ring-1 ring-line hover:bg-brand-50')}>
              {h || t('All')} <span className="font-normal">{open.filter((b) => !h || hostelOf(b.name) === h).length}</span>
            </button>
          ))}
        </div>
      )}
      {open.length === 0 ? (
        <Card className="text-center text-muted">{t('No blocks yet. Add your first block to begin.')}</Card>
      ) : (
        <ul className="grid gap-3 sm:grid-cols-2 xl:grid-cols-3">
          {open.filter((b) => !hostel || hostelOf(b.name) === hostel).map((b) => (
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
  const noHostel = blocks.filter((b) => !hostelOf(b.name))
  const [naming, setNaming] = useState(false)
  if (!noHostel.length && !noSupervisor.length && !noRooms.length && !noBeds.length && !overfull.length && !studentsWithoutRoom) return null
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
          {line(t('No MH or LH in the name:'), noHostel)}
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
        {noHostel.length > 0 && (
          <Button
            size="sm"
            variant="secondary"
            className="mt-3 w-auto"
            onClick={() => setNaming(true)}
          >
            {t('Add MH or LH')}
          </Button>
        )}
      </div>
      <FormSheet open={naming} title={t('Which hostel is each block in?')} onClose={() => setNaming(false)}>
        <NameHostels blocks={noHostel} onDone={() => setNaming(false)} />
      </FormSheet>
    </div>
  )
}

/** Puts MH or LH in front of every old block name in one go. */
function NameHostels({ blocks, onDone }: { blocks: CampusBlock[]; onDone: () => void }) {
  const rename = useRenameBlock()
  const [picked, setPicked] = useState<Record<string, Hostel>>({})
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const nameOf = (b: CampusBlock) => `${picked[b.id] ?? 'MH'} ${cleanBlockName(b.name)}`

  const save = async () => {
    setBusy(true)
    setError('')
    try {
      for (const b of blocks) await rename.mutateAsync({ id: b.id, name: nameOf(b) })
      toast.success(t('Blocks renamed'))
      onDone()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  return (
    <>
      <p className="text-sm text-muted">{t('Rooms, students and past requests stay, and supervisors sign in as before.')}</p>
      <ul className="mt-3 divide-y divide-line">
        {blocks.map((b) => (
          <li key={b.id} className="flex items-center gap-3 py-2">
            <span className="min-w-0 flex-1 truncate">
              {b.name} → <span className="font-bold">{nameOf(b)}</span>
            </span>
            <span role="group" aria-label={t('Hostel of {name}', { name: b.name })} className="flex shrink-0 rounded-2xl bg-white p-1 ring-1 ring-line">
              {HOSTELS.map((h) => (
                <button key={h} type="button" disabled={busy} aria-pressed={(picked[b.id] ?? 'MH') === h} onClick={() => setPicked((p) => ({ ...p, [b.id]: h }))} className={cn('h-9 rounded-xl px-4 font-bold transition', (picked[b.id] ?? 'MH') === h ? 'bg-ink text-white' : 'hover:bg-brand-50')}>
                  {h}
                </button>
              ))}
            </span>
          </li>
        ))}
      </ul>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      <Button className="mt-4 w-full" loading={busy} onClick={save}>
        {blocks.length === 1 ? t('Rename 1 block') : t('Rename {n} blocks', { n: blocks.length })}
      </Button>
    </>
  )
}

/** How a block writes its lowest floor: what the numbers start at, and whether 101 is on the ground. */
const NUMBERING = {
  first: { label: '101 is on floor 1', first: 1, groundIs1: false },
  ground: { label: '101 is on the ground floor', first: 1, groundIs1: true },
  g: { label: 'G01 is on the ground floor, 101 on floor 1', first: 0, groundIs1: false },
}
const NEW_BLOCK = { hostel: 'MH' as Hostel, name: '', withRooms: true, numbering: 'first' as keyof typeof NUMBERING, count: '4', perFloor: '20', supervisorId: '' }

function AddBlock({ open, onClose }: { open: boolean; onClose: () => void }) {
  const create = useCreateBlock()
  const navigate = useNavigate()
  const supervisors = (useSuperadminSupervisors().data ?? []).filter((s) => s.isActive).sort((a, b) => a.name.localeCompare(b.name))
  const [form, setForm] = useState(NEW_BLOCK)
  const [error, setError] = useState('')
  const set = (part: Partial<typeof NEW_BLOCK>) => setForm((f) => ({ ...f, ...part }))
  const [count, perFloor] = [form.count, form.perFloor].map((v) => (/^\d+$/.test(v) ? Number(v) : NaN)) as [number, number]
  const { first, groundIs1 } = NUMBERING[form.numbering]
  const last = first + count - 1
  const floorsOk = count >= 1 && last <= MAX_FLOOR && perFloor >= 1 && perFloor <= 99 && count * perFloor <= 3000
  const label = (floor: number, n: number) => `${floor === 0 ? 'G' : floor}${String(n).padStart(2, '0')}`

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const name = fullBlockName(form.hostel, form.name)
    const problem = form.name.trim() ? blockNameProblem(name) : t('Give the block a name.')
    if (problem) return setError(problem)
    if (form.withRooms && !floorsOk) return setError(t('Fill in 1 to 99 floors, with 1 to 99 rooms on each.'))
    setError('')
    create.mutate(
      { name, ...(form.withRooms ? { floors: { first, last, roomsPerFloor: perFloor, groundIs1 } } : {}), ...(form.supervisorId ? { supervisorId: form.supervisorId } : {}) },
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
        <Field group label={t('Block name')} hint={t("MH for the men's hostel, LH for the ladies' hostel, then the letter.")}>
          <BlockNameInput hostel={form.hostel} name={form.name} onHostel={(hostel) => set({ hostel })} onName={(name) => set({ name })} />
        </Field>
        <label className="flex items-center gap-3 text-sm font-semibold">
          <input type="checkbox" checked={form.withRooms} onChange={(e) => set({ withRooms: e.target.checked })} className="size-5 accent-brand-500" />
          {t('Add its rooms now')}
        </label>
        {form.withRooms && (
          <div>
            <Field label={t('How rooms are numbered')}>
              <select className={selectClass} value={form.numbering} onChange={(e) => set({ numbering: e.target.value as keyof typeof NUMBERING })}>
                {Object.entries(NUMBERING).map(([id, { label }]) => (
                  <option key={id} value={id}>
                    {t(label)}
                  </option>
                ))}
              </select>
            </Field>
            <div className="mt-3 grid grid-cols-2 gap-2">
              <Field label={t('Number of floors')}>
                <Input inputMode="numeric" value={form.count} onChange={(e) => set({ count: e.target.value })} />
              </Field>
              <Field label={t('Rooms each')}>
                <Input inputMode="numeric" value={form.perFloor} onChange={(e) => set({ perFloor: e.target.value })} />
              </Field>
            </div>
            <p className="mt-2 text-xs text-muted">
              {floorsOk ? t('{n} rooms, {from} to {to}.', { n: count * perFloor, from: label(first, 1), to: label(last, perFloor) }) : t('Fill in 1 to 99 floors, with 1 to 99 rooms on each.')}
            </p>
            <p className="mt-1 text-xs text-muted">{t('If floors do not all have the same rooms, untick this and add them on the next page, or import a sheet.')}</p>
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
