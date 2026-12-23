import { ArrowLeft, ChevronDown, Pencil, Plus, RotateCcw, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { blockCode, parseRooms } from '@/lib/blocks'
import { setDirectorBlock } from '@/lib/directorBlock'
import { t } from '@/lib/i18n'
import { useAddRooms, useBlockRooms, useCampus, useDeleteBlock, useDeleteRoom, useRenameBlock, useReopenBlock, useSaveSlotLimit } from '@/lib/queries'
import type { CampusBlock, CampusRoom, SlotLimit } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, Card, ErrorNote, Input, Page, Spinner, Textarea } from '@/components/ui'
import { ConfirmSheet, Field, FormSheet, roomsAndStudents, type Ask } from './parts'
import StudentsPanel from './StudentsPanel'
import SupervisorsPanel from './SupervisorsPanel'

const floorName = (floor: number) => (floor === 0 ? t('Ground floor') : t('Floor {n}', { n: floor }))

/** One block: its supervisors, rooms, booking limits and students. */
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
  const [name, setName] = useState(blockCode(block.name))
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!name.trim()) return
    rename.mutate(
      { id: block.id, name: name.trim() },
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
        <Field label={t('Block name')} hint={t('Rooms, students and past requests stay with it. Supervisors keep their old usernames, so they should type those to sign in.')}>
          <Input autoFocus maxLength={20} value={name} onChange={(e) => setName(e.target.value)} />
        </Field>
        {rename.error && <ErrorNote message={rename.error.message} />}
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
  const matches = blockCode(typed.trim()).toLowerCase() === code.toLowerCase()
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
  const remove = useDeleteRoom()
  const [adding, setAdding] = useState(false)
  const [open, setOpen] = useState<number | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const floors = new Map<number, CampusRoom[]>()
  for (const r of data?.rooms ?? []) floors.set(r.floor, [...(floors.get(r.floor) ?? []), r])

  return (
    <section className="max-w-3xl">
      <div className="flex items-center gap-3">
        <h2 className="flex-1 text-lg font-bold">{t('Rooms')}</h2>
        <Button size="sm" variant="secondary" className="w-auto" onClick={() => setAdding(true)}>
          <Plus className="size-4" aria-hidden />
          {t('Add rooms')}
        </Button>
      </div>
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorNote message={error.message} />
      ) : floors.size === 0 ? (
        <Card className="mt-3 text-center text-sm text-muted">{t('No rooms yet. Students can only be added to rooms that exist.')}</Card>
      ) : (
        <>
          <ul className="mt-3 divide-y divide-line overflow-hidden rounded-3xl bg-white ring-1 ring-line">
            {[...floors].map(([floor, rooms]) => (
              <li key={floor}>
                <button type="button" aria-expanded={open === floor} onClick={() => setOpen(open === floor ? null : floor)} className="flex h-13 w-full items-center gap-3 px-4 text-left hover:bg-sand">
                  <span className="flex-1 font-semibold">{floorName(floor)}</span>
                  <span className="text-sm text-muted">{roomsAndStudents(rooms.length, rooms.reduce((n, r) => n + r.students, 0))}</span>
                  <ChevronDown className={cn('size-4 text-muted transition', open === floor && 'rotate-180')} aria-hidden />
                </button>
                {open === floor && (
                  <div className="px-4 pb-4">
                    <ul className="flex flex-wrap gap-1.5">
                      {rooms.map((r) => (
                        <li key={r.id} className={cn('flex h-9 items-center rounded-full text-sm font-semibold ring-1', r.students ? 'bg-brand-50 px-3 text-brand-800 ring-brand-200' : r.used ? 'px-3 ring-line' : 'pl-3 ring-line')}>
                          {r.number}
                          {r.students > 0 && <span className="ml-1.5 font-normal">{`· ${r.students}`}</span>}
                          {!r.used && (
                            <button
                              type="button"
                              aria-label={t('Delete room {room}', { room: r.number })}
                              className="ml-0.5 grid size-9 place-items-center rounded-full text-muted hover:bg-red-50 hover:text-red-600"
                              onClick={() =>
                                setAsk({
                                  title: t('Delete room {room}?', { room: r.number }),
                                  body: t('Nobody lives here and it was never cleaned, so it is removed for good.'),
                                  action: t('Delete'),
                                  danger: true,
                                  run: () => remove.mutateAsync(r.id).then(() => toast.success(t('Room {room} deleted', { room: r.number }))),
                                })
                              }
                            >
                              <X className="size-3.5" aria-hidden />
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                    <p className="mt-3 text-xs text-muted">{t('The small number is how many students live there. Rooms with students or past requests cannot be deleted.')}</p>
                  </div>
                )}
              </li>
            ))}
          </ul>
          <h3 className="mt-5 font-bold">{t('Booking limits')}</h3>
          <p className="text-sm text-muted">{t('How many bookings each group of floors can have at the same time.')}</p>
          <ul className="mt-3 grid gap-2 sm:grid-cols-2">
            {data!.limits.map((l) => (
              <Limit key={`${l.minFloor}-${l.maxFloor}-${l.maxCapacity}`} limit={l} blockId={block.id} />
            ))}
          </ul>
        </>
      )}
      <AddRooms blockId={block.id} open={adding} onClose={() => setAdding(false)} />
      <ConfirmSheet ask={ask} onClose={() => setAsk(null)} />
    </section>
  )
}

function Limit({ limit, blockId }: { limit: SlotLimit; blockId: string }) {
  const save = useSaveSlotLimit(blockId)
  const [value, setValue] = useState(String(limit.maxCapacity))
  const n = Number(value)
  const label = limit.minFloor === limit.maxFloor ? floorName(limit.minFloor) : t('Floors {from} to {to}', { from: limit.minFloor, to: limit.maxFloor })
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!Number.isInteger(n) || n < 1 || n > 50) {
      toast.error(t('Pick a number from 1 to 50.'))
      return
    }
    save.mutate({ ...limit, maxCapacity: n }, { onSuccess: () => toast.success(t('Limit saved')), onError: (err) => toast.error(err.message) })
  }
  return (
    <li>
      <form onSubmit={submit} className="flex items-center gap-2 rounded-2xl bg-white p-3 ring-1 ring-line">
        <span className="min-w-0 flex-1 text-sm font-semibold">{label}</span>
        <Input aria-label={t('Limit for {floors}', { floors: label })} inputMode="numeric" className="h-10 w-16 px-2 text-center" value={value} onChange={(e) => setValue(e.target.value)} />
        {value !== String(limit.maxCapacity) && (
          <Button size="sm" type="submit" className="w-auto" loading={save.isPending}>
            {t('Save')}
          </Button>
        )}
      </form>
    </li>
  )
}

function AddRooms({ blockId, open, onClose }: { blockId: string; open: boolean; onClose: () => void }) {
  const add = useAddRooms(blockId)
  const [text, setText] = useState('')
  const { numbers, bad } = parseRooms(text)
  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!numbers.length || bad.length) return
    add.mutate(numbers, {
      onSuccess: ({ created, skipped }) => {
        toast.success(skipped ? t('{n} rooms added, {skipped} were already there', { n: created, skipped }) : t('{n} rooms added', { n: created }))
        setText('')
        onClose()
      },
    })
  }
  return (
    <FormSheet open={open} title={t('Add rooms')} onClose={onClose}>
      <form onSubmit={submit} className="space-y-4">
        <Field label={t('Room numbers')} hint={t('Separate with commas. Use a dash for a whole row of rooms, like 301-320.')}>
          <Textarea autoFocus className="font-normal" value={text} onChange={(e) => setText(e.target.value)} placeholder="301-320, 322, G04" />
        </Field>
        {bad.length > 0 ? <ErrorNote message={t('Could not read: {list}', { list: bad.join(', ') })} /> : add.error && <ErrorNote message={add.error.message} />}
        <Button type="submit" className="w-full" disabled={!numbers.length || bad.length > 0} loading={add.isPending}>
          {numbers.length ? t('Add {n} rooms', { n: numbers.length }) : t('Add rooms')}
        </Button>
      </form>
    </FormSheet>
  )
}
