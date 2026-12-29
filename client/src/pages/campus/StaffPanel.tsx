import { Pencil, Plus, Power } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { floorsName, parseFloors } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { empIdProblem, nameProblem } from '@/lib/limits'
import { useBlocks, useSaveStaff, useStaff } from '@/lib/queries'
import type { StaffMember } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, ErrorNote, Input, Spinner } from '@/components/ui'
import { ConfirmSheet, Field, filterClass, FormSheet, nextFormKey, SearchBox, selectClass, type Ask } from './parts'

/** The housekeepers supervisors pick from when they assign a request. They have no sign-in. */
export default function StaffPanel() {
  const { data, isLoading, error } = useStaff()
  const save = useSaveStaff()
  const [q, setQ] = useState('')
  const [blockId, setBlockId] = useState('')
  const [form, setForm] = useState<{ person: StaffMember | null; key: number } | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const everyone = data ?? []
  const blocks = useBlocks().data ?? []
  // Someone who works in every block works in the picked one too.
  const list = everyone.filter((p) => (!blockId || !p.blockId || p.blockId === blockId) && `${p.name} ${p.empId ?? ''} ${p.blockName ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))

  const setActive = (p: StaffMember, isActive: boolean) =>
    save.mutateAsync({ id: p.id, input: { isActive } }).then(() => toast.success(isActive ? t('{name} turned on', { name: p.name }) : t('{name} turned off', { name: p.name })))
  const toggle = (p: StaffMember) => {
    if (!p.isActive) return void setActive(p, true).catch((err: Error) => toast.error(err.message))
    setAsk({ title: t('Turn off {name}?', { name: p.name }), body: t('Supervisors can no longer pick them. Past requests keep their name.'), action: t('Turn off'), run: () => setActive(p, false) })
  }

  return (
    <section className="max-w-3xl">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <div className="min-w-0 flex-1 basis-60">
          <h2 className="text-lg font-bold">{t('Cleaning staff')}</h2>
          <p className="text-sm text-muted">{t('Supervisors pick from this list when they assign a request.')}</p>
        </div>
        <Button size="sm" className="w-auto whitespace-nowrap" onClick={() => setForm({ person: null, key: nextFormKey() })}>
          <Plus className="size-4" aria-hidden />
          {t('Add person')}
        </Button>
      </div>
      {everyone.length > 1 && (
        <div className="mt-3 flex flex-wrap gap-2">
          <SearchBox className="min-w-[200px] flex-1" label={t('Search name or employee ID')} value={q} onChange={setQ} />
          <select aria-label={t('Works in')} value={blockId} onChange={(e) => setBlockId(e.target.value)} className={filterClass}>
            <option value="">{t('All blocks')}</option>
            {blocks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </div>
      )}
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <div className="mt-3"><ErrorNote message={error.message} /></div>
      ) : list.length === 0 ? (
        <p className="mt-3 rounded-3xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">{everyone.length ? t('Nobody found.') : t('Nobody here yet. Until you add people, supervisors type the name themselves.')}</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {list.map((p) => (
            <li key={p.id} className={cn('flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line', !p.isActive && 'opacity-70')}>
              <div className="min-w-0 flex-1 basis-52">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate font-bold">{p.name}</span>
                  {!p.isActive && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{t('Turned off')}</span>}
                </div>
                <div className="text-sm text-muted">{[p.empId, p.blockName ?? t('All blocks'), p.minFloor != null && p.maxFloor != null && floorsName(p.minFloor, p.maxFloor)].filter(Boolean).join(' · ')}</div>
              </div>
              <div className="flex w-full gap-2 sm:w-auto">
                <Button size="sm" variant="secondary" className="flex-1 whitespace-nowrap sm:flex-none" onClick={() => setForm({ person: p, key: nextFormKey() })}>
                  <Pencil className="size-4" aria-hidden />
                  {t('Edit')}
                </Button>
                <Button size="sm" variant={p.isActive ? 'ghost' : 'soft'} className="flex-1 whitespace-nowrap sm:flex-none" onClick={() => toggle(p)}>
                  <Power className="size-4" aria-hidden />
                  {p.isActive ? t('Turn off') : t('Turn on')}
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      <FormSheet open={!!form} title={form?.person ? t('Edit person') : t('Add person')} onClose={() => setForm(null)}>
        {form && <StaffForm key={form.key} person={form.person} onDone={() => setForm(null)} />}
      </FormSheet>
      <ConfirmSheet ask={ask} onClose={() => setAsk(null)} />
    </section>
  )
}

function StaffForm({ person, onDone }: { person: StaffMember | null; onDone: () => void }) {
  const blocks = useBlocks().data ?? []
  const save = useSaveStaff()
  const [form, setForm] = useState({ name: person?.name ?? '', empId: person?.empId ?? '', blockId: person?.blockId ?? '', from: person?.minFloor?.toString() ?? '', to: person?.maxFloor?.toString() ?? '' })
  const [error, setError] = useState('')
  const set = (part: Partial<typeof form>) => setForm((f) => ({ ...f, ...part }))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const name = form.name.trim().replace(/\s+/g, ' ')
    const empId = form.empId.trim().toUpperCase()
    const problem = (name !== person?.name && nameProblem(name)) || (empId !== person?.empId?.toUpperCase() && empIdProblem(empId))
    if (problem) return setError(problem)
    // Only one of the two boxes filled in means just that floor.
    const [from, to] = [form.from.trim() || form.to.trim(), form.to.trim() || form.from.trim()]
    const floors = from ? parseFloors(`${from} to ${to}`) : null
    if (from && !floors) return setError(t('Type the floors as numbers, lowest first. The ground floor is 0.'))
    setError('')
    save.mutate(
      { id: person?.id, input: { name, empId, blockId: form.blockId || null, floors } },
      { onSuccess: () => { toast.success(person ? t('Saved') : t('{name} added', { name })); onDone() }, onError: (err) => setError(err.message) },
    )
  }
  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label={t('Name')}>
        <Input className="font-normal" autoComplete="off" maxLength={60} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ramesh Kumar" />
      </Field>
      <Field label={t('Employee ID')}>
        <Input className="font-normal" autoComplete="off" autoCapitalize="characters" maxLength={15} value={form.empId} onChange={(e) => set({ empId: e.target.value })} placeholder="HK-0421" />
      </Field>
      <Field label={t('Works in')}>
        <select className={selectClass} value={form.blockId} onChange={(e) => set({ blockId: e.target.value })}>
          <option value="">{t('All blocks')}</option>
          {blocks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </Field>
      <Field label={t('Floors (optional)')} hint={t('Supervisors see them first for these floors, but can still send them anywhere. The ground floor is 0.')} group>
        <div className="flex items-center gap-2 font-normal">
          <Input aria-label={t('First floor')} inputMode="numeric" maxLength={2} className="w-20 text-center" value={form.from} onChange={(e) => set({ from: e.target.value })} />
          <span className="text-muted">{t('to')}</span>
          <Input aria-label={t('Last floor')} inputMode="numeric" maxLength={2} className="w-20 text-center" value={form.to} onChange={(e) => set({ to: e.target.value })} />
        </div>
      </Field>
      {error && <ErrorNote message={error} />}
      <Button type="submit" className="w-full" loading={save.isPending}>
        {person ? t('Save changes') : t('Add person')}
      </Button>
    </form>
  )
}
