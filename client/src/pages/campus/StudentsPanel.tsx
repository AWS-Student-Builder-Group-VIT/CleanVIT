import { Pencil, Plus, Power, Search, Trash2 } from 'lucide-react'
import { useEffect, useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { blockCode, roomChecker } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { nameProblem, regNoProblem } from '@/lib/limits'
import {
  useBlockRooms,
  useBlocks,
  useCreateSuperadminStudent,
  useDeleteSuperadminStudent,
  useSuperadminStudents,
  useUpdateSuperadminStudent,
} from '@/lib/queries'
import type { Block, StudentAccount } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, ErrorNote, Input, Spinner } from '@/components/ui'
import { ConfirmSheet, Field, FormSheet, nextFormKey, selectClass, type Ask } from './parts'

const PAGE = 50
const NO_ROOM = 'no-room'

/** Students: everyone, or one block's. Add, edit, move to another room or block, turn off, delete. */
export default function StudentsPanel({ block, startWithoutRoom }: { block?: Block; startWithoutRoom?: boolean }) {
  const [q, setQ] = useState('')
  const [filter, setFilter] = useState(startWithoutRoom ? NO_ROOM : '')
  const [page, setPage] = useState(1)
  const [search, setSearch] = useState('')
  // Search once the typing stops, not on every letter.
  useEffect(() => {
    const id = setTimeout(() => {
      setSearch(q.trim())
      setPage(1)
    }, 300)
    return () => clearTimeout(id)
  }, [q])
  const blockId = block?.id ?? (filter !== NO_ROOM ? filter : '')
  const { data, isLoading, error } = useSuperadminStudents({ q: search || undefined, blockId: blockId || undefined, noRoom: !block && filter === NO_ROOM, page, pageSize: PAGE })
  const blocks = useBlocks().data ?? []
  const update = useUpdateSuperadminStudent()
  const remove = useDeleteSuperadminStudent()
  const [form, setForm] = useState<{ student: StudentAccount | null; key: number } | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const items = data?.items ?? []
  const pages = Math.max(1, Math.ceil((data?.total ?? 0) / PAGE))

  const setActive = (s: StudentAccount, isActive: boolean) => update.mutateAsync({ id: s.id, input: { isActive } }).then(() => toast.success(isActive ? t('{name} turned on', { name: s.name }) : t('{name} turned off', { name: s.name })))
  const toggle = (s: StudentAccount) => {
    if (!s.isActive) return void setActive(s, true).catch((err: Error) => toast.error(err.message))
    setAsk({
      title: t('Turn off {name}?', { name: s.name }),
      body: t('They are signed out and cannot book until you turn them back on.'),
      action: t('Turn off'),
      run: () => setActive(s, false),
    })
  }
  const askDelete = (s: StudentAccount) =>
    setAsk({
      title: t('Delete {name}?', { name: s.name }),
      body: t('This cannot be undone. If they have past requests, their account is turned off instead so the records stay.'),
      action: t('Delete'),
      danger: true,
      run: () => remove.mutateAsync(s.id).then((outcome) => toast.success(outcome === 'deleted' ? t('Student deleted') : t('{name} turned off', { name: s.name }))),
    })

  return (
    <section className="max-w-3xl">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-lg font-bold">{t('Students')}</h2>
        <Button size="sm" variant={block ? 'secondary' : 'primary'} className="w-auto" onClick={() => setForm({ student: null, key: nextFormKey() })}>
          <Plus className="size-4" aria-hidden />
          {t('Add student')}
        </Button>
      </div>
      <div className="mt-3 flex flex-wrap gap-2">
        <div className="relative min-w-[200px] flex-1">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input
            className="pl-10"
            aria-label={t('Search students')}
            placeholder={t('Name, room, full email or reg no')}
            value={q}
            onChange={(e) => setQ(e.target.value)}
          />
        </div>
        {!block && (
          <select
            aria-label={t('Hostel block')}
            value={filter}
            onChange={(e) => {
              setFilter(e.target.value)
              setPage(1)
            }}
            className="h-12 rounded-2xl bg-white px-4 text-sm font-semibold ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-brand-400"
          >
            <option value="">{t('All blocks')}</option>
            <option value={NO_ROOM}>{t('No room')}</option>
            {blocks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        )}
      </div>

      {!!data?.total && (
        <p className="mt-3 text-sm text-muted">{data.total === 1 ? t('1 student') : t('{n} students', { n: data.total.toLocaleString('en-IN') })}</p>
      )}
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <div className="mt-4"><ErrorNote message={error.message} /></div>
      ) : items.length === 0 ? (
        <p className="mt-4 rounded-3xl bg-white p-8 text-center text-sm text-muted ring-1 ring-line">{t('No students found.')}</p>
      ) : (
        <ul className="mt-2 space-y-2.5">
          {items.map((s) => (
            <li key={s.id} className={cn('flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line', !s.isActive && 'opacity-70')}>
              <div className="grid h-12 min-w-12 max-w-28 shrink-0 place-items-center rounded-2xl bg-brand-50 px-2 text-sm font-extrabold text-brand-800">
                <span className="max-w-full truncate">{!s.roomNumber ? '?' : block ? s.roomNumber : `${blockCode(s.blockName ?? '?')}-${s.roomNumber}`}</span>
              </div>
              <div className="min-w-0 flex-1 basis-40">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate font-bold">{s.name}</span>
                  {s.regNo && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{s.regNo}</span>}
                  {!s.isActive && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{t('Turned off')}</span>}
                </div>
                <div className="truncate text-sm text-muted">{s.email ?? t('No email')}</div>
              </div>
              <div className="flex w-full gap-2 sm:w-auto">
                <Button size="sm" variant="secondary" className="flex-1 whitespace-nowrap sm:flex-none" onClick={() => setForm({ student: s, key: nextFormKey() })}>
                  <Pencil className="size-4" aria-hidden />
                  {t('Edit or move')}
                </Button>
                <Button size="sm" variant={s.isActive ? 'ghost' : 'soft'} className="flex-1 whitespace-nowrap sm:flex-none" onClick={() => toggle(s)}>
                  <Power className="size-4" aria-hidden />
                  {s.isActive ? t('Turn off') : t('Turn on')}
                </Button>
                <Button size="sm" variant="ghost" className="w-auto px-3 text-red-600 hover:bg-red-50" aria-label={t('Delete {name}', { name: s.name })} onClick={() => askDelete(s)}>
                  <Trash2 className="size-4" aria-hidden />
                </Button>
              </div>
            </li>
          ))}
        </ul>
      )}
      {pages > 1 && (
        <div className="mt-4 flex items-center justify-between gap-3 text-sm text-muted">
          <Button size="sm" variant="secondary" className="w-auto" disabled={page <= 1} onClick={() => setPage(page - 1)}>
            {t('Previous')}
          </Button>
          {t('Page {page} of {pages}', { page, pages })}
          <Button size="sm" variant="secondary" className="w-auto" disabled={page >= pages} onClick={() => setPage(page + 1)}>
            {t('Next')}
          </Button>
        </div>
      )}
      <FormSheet open={!!form} title={form?.student ? t('Edit student') : t('Add student')} onClose={() => setForm(null)}>
        {form && <StudentForm key={form.key} student={form.student} blocks={blocks} startBlock={block?.id ?? blockId} onDone={() => setForm(null)} />}
      </FormSheet>
      <ConfirmSheet ask={ask} onClose={() => setAsk(null)} />
    </section>
  )
}

function StudentForm({ student, blocks, startBlock, onDone }: { student: StudentAccount | null; blocks: Block[]; startBlock: string; onDone: () => void }) {
  const create = useCreateSuperadminStudent()
  const update = useUpdateSuperadminStudent()
  const [form, setForm] = useState({ name: student?.name ?? '', email: student?.email ?? '', regNo: student?.regNo ?? '', blockId: student?.blockId ?? startBlock, room: student?.roomNumber ?? '' })
  const [error, setError] = useState('')
  const rooms = useBlockRooms(form.blockId).data?.rooms ?? []
  const set = (part: Partial<typeof form>) => setForm((f) => ({ ...f, ...part }))

  // Says as they type whether the room exists and has a bed free.
  const typed = form.room.trim().toUpperCase()
  const found = rooms.find((r) => r.number === typed)
  const livesHere = !!student?.isActive && student.blockId === form.blockId && student.roomNumber === typed
  const roomNote = !typed || !rooms.length
    ? null
    : !found
      ? { bad: true, text: roomChecker(rooms.map((r) => r.number))(typed) ?? t('Room {room} has not been added to this block.', { room: typed }) }
      : found.beds === null
        ? null
        : { bad: found.students >= found.beds && !livesHere && student?.isActive !== false, text: t('{n} of {beds} beds taken', { n: found.students, beds: found.beds }) }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const name = form.name.trim()
    const email = form.email.trim().toLowerCase()
    const regNo = form.regNo.trim().toUpperCase()
    const room = form.room.trim().toUpperCase()
    const block = blocks.find((b) => b.id === form.blockId)?.name
    const moved = !student || form.blockId !== (student.blockId ?? '') || room !== (student.roomNumber ?? '')
    if (!name || !email) return setError(t('Fill in the name and email.'))
    const problem = (name !== student?.name && nameProblem(name)) || (regNo && regNo !== student?.regNo && regNoProblem(regNo))
    if (problem) return setError(problem)
    // The hostel list identifies students by registration number.
    if (!regNo && (!student || student.regNo)) return setError(t('Fill in the registration number.'))
    if (moved && (!block || !room)) return setError(t('Pick a block and room.'))
    // The registration number is kept with the room, so it can't be saved without one.
    if (student && !student.roomNumber && regNo && !room) return setError(t('Pick a block and room too. The registration number is saved with them.'))
    // The reason is already showing under the room box.
    if (moved && roomNote?.bad) return setError('')
    setError('')
    const place = moved && block ? { block, room } : null
    const done = { onSuccess: () => { toast.success(student ? t('Student updated') : t('Student added')); onDone() }, onError: (err: Error) => setError(err.message) }
    if (student) update.mutate({ id: student.id, input: { name, email, ...(regNo ? { regNo } : {}), ...place } }, done)
    else if (place) create.mutate({ name, email, regNo, ...place }, done)
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label={t('Name')}>
        <Input className="font-normal" maxLength={60} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Rahul Kumar" />
      </Field>
      <Field label={t('VIT email')}>
        <Input className="font-normal" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder="rahul.kumar2023@vitstudent.ac.in" />
      </Field>
      <Field label={t('Registration number')}>
        <Input className="font-normal" maxLength={9} autoCapitalize="characters" value={form.regNo} onChange={(e) => set({ regNo: e.target.value })} placeholder="23BCE1001" />
      </Field>
      <div className="grid grid-cols-2 gap-2">
        <Field label={t('Block')}>
          <select value={form.blockId} onChange={(e) => set({ blockId: e.target.value, room: '' })} className={selectClass}>
            <option value="">{t('Pick')}</option>
            {blocks.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </select>
        </Field>
        <Field label={t('Room')}>
          <Input className="font-normal" list="campus-rooms" autoComplete="off" value={form.room} onChange={(e) => set({ room: e.target.value })} placeholder={rooms[0]?.number ?? '418'} />
          <datalist id="campus-rooms">
            {rooms.map((r) => (
              <option key={r.id} value={r.number} />
            ))}
          </datalist>
        </Field>
      </div>
      {roomNote && <p className={cn('text-sm', roomNote.bad ? 'font-semibold text-red-700' : 'text-muted')}>{roomNote.bad && found ? t('Room {room} is full: {taken}', { room: typed, taken: roomNote.text }) : roomNote.text}</p>}
      {error && <ErrorNote message={error} />}
      <Button type="submit" className="w-full" loading={create.isPending || update.isPending}>
        {student ? t('Save changes') : t('Add student')}
      </Button>
    </form>
  )
}
