import { ArrowLeft, ChevronDown, LayoutGrid, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { blockCode, blockNameProblem, cleanBlockName, floorName, floorOf, fullBlockName, hostelOf, parseFloor, parseRooms, roomNumberProblem, typeRooms } from '@/lib/blocks'
import { setDirectorBlock } from '@/lib/directorBlock'
import { t } from '@/lib/i18n'
import { bedsProblem } from '@/lib/limits'
import { useBlockRooms, useCampus, useDeleteBlock, useEditLayout, useRenameBlock, useReopenBlock, useSaveFloorGroups, useSetGroundFloor } from '@/lib/queries'
import type { CampusBlock, CampusRoom, SlotLimit } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, Card, ErrorNote, Input, Page, Spinner, Textarea } from '@/components/ui'
import { BlockNameInput, ConfirmSheet, Field, FormSheet, nextFormKey, roomsAndStudents, type Ask } from './parts'
import RoomSheet from './RoomSheet'
import StudentsPanel from './StudentsPanel'
import SupervisorsPanel from './SupervisorsPanel'

/** One block: its supervisors, rooms, booking groups and students. */
export default function BlockPage() {
  const { id = '' } = useParams()
  const { data, isLoading, error } = useCampus()
  const block = data?.blocks.find((b) => b.id === id)
  const [renaming, setRenaming] = useState(false)
  const [deleting, setDeleting] = useState(false)
  const reopen = useReopenBlock()

  return (
    <>
      <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
        <Link to="/admin/setup" className="mt-6 inline-flex h-9 items-center gap-1.5 text-sm font-semibold text-muted hover:text-ink md:mt-10">
          <ArrowLeft className="size-4" aria-hidden />
          {t('Campus setup')}
        </Link>
        {isLoading ? (
          <Spinner />
        ) : error ? (
          <ErrorNote message={error.message} />
        ) : !block ? (
          <Card className="mt-4 text-center text-muted">{t('This block no longer exists.')}</Card>
        ) : (
          <>
            <header className="flex max-w-3xl flex-wrap items-center gap-3">
              <div className="min-w-0 flex-1 basis-60">
                <h1 className="truncate text-[26px] font-extrabold tracking-tight md:text-[32px]">{block.name}</h1>
                <p className="text-sm text-muted">
                  {roomsAndStudents(block.rooms, block.students)} · {block.openRequests === 1 ? t('1 open request') : t('{n} open requests', { n: block.openRequests })}
                </p>
              </div>
              {!block.closedAt && (
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" className="w-auto" onClick={() => setRenaming(true)}>
                    <Pencil className="size-4" aria-hidden />
                    {t('Rename')}
                  </Button>
                  <Button size="sm" variant="secondary" className="w-auto text-red-600 hover:bg-red-50" onClick={() => setDeleting(true)}>
                    <Trash2 className="size-4" aria-hidden />
                    {t('Delete block')}
                  </Button>
                </div>
              )}
            </header>
            {block.closedAt ? (
              <Card className="mt-6 max-w-3xl">
                <h2 className="font-bold">{t('This block is closed')}</h2>
                <p className="mt-1 text-sm text-muted">{t('Hidden from students and supervisors. Their past requests stay in reports.')}</p>
                <Button
                  size="sm"
                  className="mt-4 w-auto"
                  loading={reopen.isPending}
                  onClick={() => reopen.mutate(block.id, { onSuccess: () => toast.success(t('{name} is open again', { name: block.name })), onError: (e) => toast.error(e.message) })}
                >
                  <RotateCcw className="size-4" aria-hidden />
                  {t('Reopen')}
                </Button>
              </Card>
            ) : (
              <div className="mt-6 space-y-8">
                <SupervisorsPanel block={block} />
                <Rooms block={block} />
                <StudentsPanel block={block} />
              </div>
            )}
          </>
        )}
      </Page>
      {block && <Rename key={block.name} block={block} open={renaming} onClose={() => setRenaming(false)} />}
      {block && <DeleteBlock block={block} open={deleting} onClose={() => setDeleting(false)} />}
    </>
  )
}

function Rename({ block, open, onClose }: { block: CampusBlock; open: boolean; onClose: () => void }) {
  const rename = useRenameBlock()
  const [hostel, setHostel] = useState(hostelOf(block.name) ?? 'MH')
  const [name, setName] = useState(cleanBlockName(block.name).replace(/^(MH|LH) /, ''))
  const [error, setError] = useState('')
  const submit = (e: FormEvent) => {
    e.preventDefault()
    const full = fullBlockName(hostel, name)
    const problem = name.trim() ? blockNameProblem(full) : t('Give the block a name.')
    setError(problem ?? '')
    if (problem) return
    rename.mutate(
      { id: block.id, name: full },
      {
        onSuccess: () => {
          toast.success(t('Block renamed'))
          onClose()
        },
      },
    )
  }
  return (
    <FormSheet open={open} title={t('Rename block')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field group label={t('Block name')} hint={t('Rooms, students and past requests stay with it. Supervisors sign in as before.')}>
          <BlockNameInput hostel={hostel} name={name} onHostel={setHostel} onName={setName} />
        </Field>
        {(error || rename.error) && <ErrorNote message={error || rename.error!.message} />}
        <Button type="submit" className="w-full" loading={rename.isPending}>
          {t('Save changes')}
        </Button>
      </form>
    </FormSheet>
  )
}

/** Says up front what will happen: refused, deleted for good, or closed with its history kept. */
function DeleteBlock({ block, open, onClose }: { block: CampusBlock; open: boolean; onClose: () => void }) {
  const remove = useDeleteBlock()
  const navigate = useNavigate()
  const [typed, setTyped] = useState('')
  const code = blockCode(block.name)
  const stuck = block.students > 0 || block.openRequests > 0
  const matches = cleanBlockName(typed) === cleanBlockName(block.name)
  const close = () => {
    setTyped('')
    remove.reset()
    onClose()
  }
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!matches) return
    remove.mutate(block.id, {
      onSuccess: (outcome) => {
        // The Overview may still be set to show only this block.
        setDirectorBlock('')
        toast.success(outcome === 'deleted' ? t('{name} deleted', { name: block.name }) : t('{name} closed', { name: block.name }))
        navigate('/admin/setup', { replace: true })
      },
    })
  }
  return (
    <FormSheet open={open} title={t('Delete {name}?', { name: block.name })} onClose={close}>
      {stuck ? (
        <>
          <p className="text-[15px]">{t('This block is still in use. First:')}</p>
          <ul className="mt-2 list-disc space-y-1 pl-5 text-[15px]">
            {block.students > 0 && <li>{t('Move or remove its students ({n})', { n: block.students })}</li>}
            {block.openRequests > 0 && <li>{t('Finish or cancel its open requests ({n})', { n: block.openRequests })}</li>}
          </ul>
          <Button variant="secondary" className="mt-5 w-full" onClick={close}>
            {t('OK')}
          </Button>
        </>
      ) : (
        <form onSubmit={submit} className="space-y-4">
          <p className="text-[15px]">
            {block.neverUsed
              ? t('It was never used, so it and its {n} rooms are deleted for good. This cannot be undone.', { n: block.rooms })
              : t('It has past requests or students, so it is closed instead of wiped. It disappears from every list, its history stays in reports, and you can reopen it.')}
          </p>
          {block.supervisors > 0 && <p className="text-sm text-muted">{t('Its supervisors keep their accounts, but lose this block.')}</p>}
          <Field label={t('Type {name} to confirm', { name: code })}>
            <Input autoFocus autoComplete="off" value={typed} onChange={(e) => setTyped(e.target.value)} />
          </Field>
          {remove.error && <ErrorNote message={remove.error.message} />}
          <Button type="submit" className="w-full bg-red-600 text-white hover:bg-red-700" disabled={!matches} loading={remove.isPending}>
            {block.neverUsed ? t('Delete block') : t('Close block')}
          </Button>
        </form>
      )}
    </FormSheet>
  )
}

function Rooms({ block }: { block: CampusBlock }) {
  const { data, isLoading, error } = useBlockRooms(block.id)
  const [roomId, setRoomId] = useState('')
  const [open, setOpen] = useState<number | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  /** The rooms already typed when the layout form opens. */
  const [layout, setLayout] = useState<{ rooms: string; key: number } | null>(null)
  const saved = data?.rooms ?? []
  const room = saved.find((r) => r.id === roomId)
  const floors = new Map<number, CampusRoom[]>()
  for (const r of saved) floors.set(r.floor, [...(floors.get(r.floor) ?? []), r])

  return (
    <section className="max-w-3xl">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-lg font-bold">{t('Rooms')}</h2>
        {data && (
          <Button size="sm" variant="secondary" className="w-auto" onClick={() => setLayout({ rooms: '', key: nextFormKey() })}>
            {saved.length ? <LayoutGrid className="size-4" aria-hidden /> : <Plus className="size-4" aria-hidden />}
            {saved.length ? t('Edit layout') : t('Add rooms')}
          </Button>
        )}
      </div>
      {block.overfullRooms > 0 && (
        <p className="mt-2 text-sm font-semibold text-red-700">{block.overfullRooms === 1 ? t('1 room has more students than beds. It is marked in red.') : t('{n} rooms have more students than beds. They are marked in red.', { n: block.overfullRooms })}</p>
      )}
      {block.roomsWithoutBeds > 0 && (
        <p className="mt-2 text-sm text-amber-800">{block.roomsWithoutBeds === 1 ? t('1 room has no bed count yet, so any number of students fits.') : t('{n} rooms have no bed count yet, so any number of students fits.', { n: block.roomsWithoutBeds })}</p>
      )}
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorNote message={error.message} />
      ) : floors.size === 0 ? (
        <Card className="mt-3 text-center text-sm text-muted">{t('No rooms yet. Students can only be added to rooms that exist.')}</Card>
      ) : (
        <>
          <GroundFloor block={block} rooms={saved} onAsk={setAsk} />
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-3xl bg-white ring-1 ring-line">
            {[...floors].map(([floor, rooms]) => (
              <li key={floor}>
                <button type="button" aria-expanded={open === floor} onClick={() => setOpen(open === floor ? null : floor)} className="flex min-h-13 w-full items-center gap-3 px-4 py-2 text-left hover:bg-sand">
                  <span className="min-w-0 flex-1">
                    <span className="block font-semibold">{floorName(floor)}</span>
                    <span className="block text-sm text-muted">{rooms.length > 1 ? t('{from} to {to}', { from: rooms[0]!.number, to: rooms.at(-1)!.number }) : rooms[0]!.number}{sameType(rooms) && ` · ${rooms[0]!.type}`}</span>
                  </span>
                  <span className="text-right text-sm text-muted">{roomsAndStudents(rooms.length, rooms.reduce((n, r) => n + r.students, 0))}</span>
                  <ChevronDown className={cn('size-4 shrink-0 text-muted transition', open === floor && 'rotate-180')} aria-hidden />
                </button>
                {open === floor && (
                  <div className="px-4 pb-4">
                    <ul className="flex flex-wrap gap-1.5">
                      {rooms.map((r) => (
                        <li key={r.id}>
                          <button
                            type="button"
                            aria-label={r.beds === null ? t('Room {room}: {n} students', { room: r.number, n: r.students }) : t('Room {room}: {n} of {beds} beds taken', { room: r.number, n: r.students, beds: r.beds })}
                            onClick={() => setRoomId(r.id)}
                            className={cn('flex h-10 items-center rounded-full px-3 text-sm font-semibold ring-1 transition hover:ring-2 hover:ring-brand-400', isOver(r) ? 'bg-red-50 text-red-800 ring-red-300' : r.students ? 'bg-brand-50 text-brand-800 ring-brand-200' : 'ring-line')}
                          >
                            {r.number}
                            {(r.beds !== null || r.students > 0) && <span className="ml-1.5 font-normal">{`· ${r.students}${r.beds === null ? '' : `/${r.beds}`}`}</span>}
                            {r.type && !sameType(rooms) && <span className="ml-1.5 max-w-24 truncate font-normal">{`· ${r.type}`}</span>}
                          </button>
                        </li>
                      ))}
                    </ul>
                    <div className="mt-3 flex flex-wrap items-center gap-3">
                      <p className="min-w-0 flex-1 basis-60 text-xs text-muted">{t('Tap a room to see who lives there. 2/3 means 2 students in a room with 3 beds.')}</p>
                      <Button size="sm" variant="soft" className="w-auto" onClick={() => setLayout({ rooms: typeRooms(rooms.map((r) => r.number)), key: nextFormKey() })}>
                        {t('Edit this floor')}
                      </Button>
                    </div>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <BookingGroups key={JSON.stringify(data!.limits)} blockId={block.id} saved={data!.limits} floors={[...floors.keys()]} />
        </>
      )}
      <FormSheet open={!!layout} title={saved.length ? t('Edit layout') : t('Add rooms')} onClose={() => setLayout(null)}>
        {layout && <LayoutForm key={layout.key} blockId={block.id} start={layout.rooms} saved={saved} onDone={() => setLayout(null)} />}
      </FormSheet>
      {room && (
        <RoomSheet
          block={block}
          room={room}
          onClose={() => setRoomId('')}
          onEditLayout={() => {
            setRoomId('')
            setLayout({ rooms: room.number, key: nextFormKey() })
          }}
        />
      )}
      <ConfirmSheet ask={ask} onClose={() => setAsk(null)} />
    </section>
  )
}

/** Then the type is said once for the floor instead of on every room. */
const sameType = (rooms: CampusRoom[]) => !!rooms[0]!.type && rooms.every((r) => r.type === rooms[0]!.type)

const isOver = (r: CampusRoom) => r.beds !== null && r.students > r.beds

/** Some blocks count the ground floor as 1, so there 101 is on the ground and 201 on the first. */
function GroundFloor({ block, rooms, onAsk }: { block: CampusBlock; rooms: CampusRoom[]; onAsk: (ask: Ask) => void }) {
  const save = useSetGroundFloor(block.id)
  const numbered = rooms.filter((r) => floorOf(r.number) > 0)
  if (!numbered.length) return null
  // Neither, when a sheet or the layout form gave some rooms another floor.
  const now = ([1, 0] as const).find((first) => numbered.every((r) => r.floor === floorOf(r.number) - 1 + first))
  const pick = (first: 0 | 1) =>
    onAsk({
      title: first === 0 ? t('Is room 101 on the ground floor?') : t('Is room 101 on floor 1?'),
      body: `${first === 0 ? t('Then 201 is on floor 1, 301 on floor 2, and so on.') : t('Then 201 is on floor 2, 301 on floor 3, and so on.')} ${t('Every floor of {name} is set again this way, also ones you or a sheet set differently. Open requests move with their rooms; past ones stay as they are.', { name: block.name })}`,
      action: t('Set floors'),
      run: () => save.mutateAsync(first).then(({ updated }) => toast.success(t('{n} rooms updated', { n: updated }))),
    })
  return (
    <div className="mt-3 flex flex-wrap items-center gap-x-3 gap-y-2 text-sm">
      <span id="ground-floor" className="font-semibold">{t('Room 101 is on:')}</span>
      <div role="group" aria-labelledby="ground-floor" className="flex gap-2">
        {([0, 1] as const).map((first) => (
          <button key={first} type="button" aria-pressed={now === first} disabled={now === first} onClick={() => pick(first)} className={cn('h-9 rounded-full px-3.5 font-semibold transition', now === first ? 'bg-brand-500 text-on-brand' : 'bg-white ring-1 ring-line hover:bg-brand-50')}>
            {floorName(first)}
          </button>
        ))}
      </div>
    </div>
  )
}

/** Which floors share booking places, and how many places each time slot has. */
function BookingGroups({ blockId, saved, floors }: { blockId: string; saved: SlotLimit[]; floors: number[] }) {
  const save = useSaveFloorGroups(blockId)
  const start = saved.map((g) => ({ from: String(g.minFloor), to: String(g.maxFloor), limit: String(g.maxCapacity) }))
  const [rows, setRows] = useState(start)
  const [error, setError] = useState('')
  const set = (i: number, part: Partial<(typeof rows)[number]>) => setRows((all) => all.map((r, at) => (at === i ? { ...r, ...part } : r)))
  const changed = JSON.stringify(rows) !== JSON.stringify(start)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const groups = rows.map((r) => ({ minFloor: parseFloor(r.from) ?? -1, maxFloor: parseFloor(r.to) ?? -1, maxCapacity: /^\d{1,3}$/.test(r.limit.trim()) ? Number(r.limit) : 0 }))
    if (groups.some((g) => g.minFloor < 0 || g.maxFloor < g.minFloor)) return setError(t('Type the floors as numbers, lowest first. The ground floor is 0.'))
    if (groups.some((g) => g.maxCapacity < 1 || g.maxCapacity > 100)) return setError(t('Pick a limit from 1 to 100.'))
    const twice = floors.find((f) => groups.filter((g) => g.minFloor <= f && g.maxFloor >= f).length > 1)
    if (twice !== undefined) return setError(t('{floor} is in two groups.', { floor: floorName(twice) }))
    const left = floors.find((f) => !groups.some((g) => g.minFloor <= f && g.maxFloor >= f))
    if (left !== undefined) return setError(t('{floor} has rooms but is in no group.', { floor: floorName(left) }))
    setError('')
    save.mutate(groups, { onSuccess: () => toast.success(t('Booking groups saved')), onError: (err) => setError(err.message) })
  }
  const box = 'h-10 w-11 min-w-0 px-1 text-center sm:w-14'
  return (
    <form onSubmit={submit} className="mt-6">
      <h3 className="font-bold">{t('Booking groups')}</h3>
      <p className="text-sm text-muted">{t('Floors in one group share the booking places of each time slot. The ground floor is 0.')}</p>
      <ul className="mt-3 grid gap-2 sm:grid-cols-2">
        {rows.map((r, i) => (
          <li key={i} className="flex items-center gap-1.5 rounded-2xl bg-white p-3 text-sm ring-1 ring-line">
            <span className="font-semibold">{t('Floors')}</span>
            <Input aria-label={t('First floor')} inputMode="numeric" maxLength={2} className={box} value={r.from} onChange={(e) => set(i, { from: e.target.value })} />
            <span className="text-muted">{t('to')}</span>
            <Input aria-label={t('Last floor')} inputMode="numeric" maxLength={2} className={box} value={r.to} onChange={(e) => set(i, { to: e.target.value })} />
            <span className="ml-auto text-muted">{t('Limit')}</span>
            <Input aria-label={t('Bookings in each time slot')} inputMode="numeric" maxLength={3} className={box} value={r.limit} onChange={(e) => set(i, { limit: e.target.value })} />
            {rows.length > 1 && (
              <button type="button" aria-label={t('Remove this group')} className="-mr-1 grid size-8 shrink-0 place-items-center rounded-full text-muted hover:bg-red-50 hover:text-red-600" onClick={() => setRows((all) => all.filter((_, at) => at !== i))}>
                <X className="size-4" aria-hidden />
              </button>
            )}
          </li>
        ))}
      </ul>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      <div className="mt-3 flex flex-wrap gap-2">
        <Button type="button" size="sm" variant="secondary" className="w-auto" onClick={() => setRows((all) => [...all, { from: '', to: '', limit: '5' }])}>
          <Plus className="size-4" aria-hidden />
          {t('Add group')}
        </Button>
        {changed && (
          <>
            <Button type="submit" size="sm" className="w-auto" loading={save.isPending}>
              {t('Save groups')}
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              className="w-auto"
              onClick={() => {
                setRows(start)
                setError('')
              }}
            >
              {t('Undo')}
            </Button>
          </>
        )}
      </div>
    </form>
  )
}

/** Floor, beds and type for one room, a row of rooms or a whole floor. Also how new rooms are added. */
function LayoutForm({ blockId, start, saved, onDone }: { blockId: string; start: string; saved: CampusRoom[]; onDone: () => void }) {
  const save = useEditLayout(blockId)
  const [form, setForm] = useState({ rooms: start, floor: '', beds: '', type: '' })
  const [confirmed, setConfirmed] = useState(false)
  const [error, setError] = useState('')
  const set = (part: Partial<typeof form>) => setForm((f) => ({ ...f, ...part }))
  const { numbers, bad } = parseRooms(form.rooms)
  const have = new Set(saved.map((r) => r.number))
  const missing = numbers.filter((n) => !have.has(n))
  const types = [...new Set(saved.flatMap((r) => (r.type ? [r.type] : [])))]
  // An empty block's first list needs no extra tick: there is nothing it could be a mistake against.
  const addRooms = !saved.length || confirmed

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const floor = parseFloor(form.floor)
    const beds = form.beds.trim()
    const type = form.type.trim()
    if (bad.length) return setError(t('Could not read: {list}', { list: bad.join(', ') }))
    if (!numbers.length) return setError(t('Type the room numbers.'))
    const problem = missing.map(roomNumberProblem).find(Boolean) ?? (beds ? bedsProblem(beds) : null)
    if (problem) return setError(problem)
    if (form.floor.trim() && floor === null) return setError(t('Type a floor number, or G for the ground floor.'))
    if (missing.length && !addRooms) return setError(t('Some of these rooms are not in this block. Tick the box to add them, or fix the numbers.'))
    if (!missing.length && floor === null && !beds && !type) return setError(t('Fill in what should change: floor, beds or type.'))
    setError('')
    save.mutate(
      { numbers, addRooms: missing.length > 0, ...(floor !== null ? { floor } : {}), ...(beds ? { beds: Number(beds) } : {}), ...(type ? { type } : {}) },
      {
        onSuccess: ({ created, updated }) => {
          toast.success([created && t('{n} rooms added', { n: created }), updated && t('{n} rooms updated', { n: updated })].filter(Boolean).join(' · ') || t('Saved'))
          onDone()
        },
        onError: (err) => setError(err.message),
      },
    )
  }
  return (
    <form onSubmit={submit} className="space-y-4">
      <Field label={t('Room numbers')} hint={t('Separate with commas. Use a dash for a whole row of rooms, like 301-320.')}>
        <Textarea autoFocus={!start} className="font-normal" value={form.rooms} onChange={(e) => set({ rooms: e.target.value })} placeholder="101-120, 122, G04" />
      </Field>
      {saved.length > 0 && missing.length > 0 && (
        <label className="flex cursor-pointer items-start gap-3 rounded-2xl bg-amber-50 p-3 text-sm text-amber-900 ring-1 ring-amber-200">
          <input type="checkbox" className="mt-0.5 size-4 shrink-0 accent-brand-600" checked={confirmed} onChange={(e) => setConfirmed(e.target.checked)} />
          <span>
            <span className="font-semibold">{missing.length === 1 ? t('Add 1 new room') : t('Add {n} new rooms', { n: missing.length })}</span>
            <span className="block break-words">{t('Not in this block yet: {list}. Tick only if they really exist.', { list: missing.slice(0, 10).join(', ') + (missing.length > 10 ? '…' : '') })}</span>
          </span>
        </label>
      )}
      <div>
        <div className="grid grid-cols-[1fr_1fr_2fr] gap-2">
          <Field label={t('Floor')}>
            <Input maxLength={8} className="px-3 font-normal" value={form.floor} onChange={(e) => set({ floor: e.target.value })} placeholder="G" />
          </Field>
          <Field label={t('Beds')}>
            <Input inputMode="numeric" maxLength={2} className="px-3 font-normal" value={form.beds} onChange={(e) => set({ beds: e.target.value })} placeholder="3" />
          </Field>
          <Field label={t('Room type')}>
            <Input list="room-types" maxLength={30} className="px-3 font-normal" value={form.type} onChange={(e) => set({ type: e.target.value })} placeholder={t('AC, Non-AC …')} />
          </Field>
        </div>
        <datalist id="room-types">
          {(types.length ? types : ['AC', 'Non-AC']).map((type) => (
            <option key={type} value={type} />
          ))}
        </datalist>
        <p className="mt-2 text-xs text-muted">{t('Leave a box empty to keep what is saved. Nobody is moved out if a room already has more students than beds.')}</p>
      </div>
      {error && <ErrorNote message={error} />}
      <Button type="submit" className="w-full" loading={save.isPending}>
        {!saved.length ? t('Add rooms') : t('Save changes')}
      </Button>
    </form>
  )
}
