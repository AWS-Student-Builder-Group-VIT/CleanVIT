import { BadgeCheck, Check, ChevronDown, Clock, DoorOpen, Search, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { floorsName } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { empIdProblem, nameProblem } from '@/lib/limits'
import { useAssignMany, useAssignRequest, useNow, useReassignRequest, useStaffFor, useSupervisorCancel } from '@/lib/queries'
import { cn, formatFreeTimes } from '@/lib/utils'
import { groupBy, slotEnded } from '@/lib/slots'
import type { CleanerWorkload, CleaningRequest, Worker } from '@/lib/types'
import { Button, ErrorNote, Input, Sheet, Spinner } from '@/components/ui'

const REAPPLY_REASON = 'Your booked time has passed. Please request again and pick a new free slot.'
const RECENT_MAX = 6
const recentKey = (blockId: string) => `cleanvit-recent-workers-${blockId}`

/** Housekeepers this block sent lately, newest first, so the supervisor can pick one in a tap. */
function loadRecent(blockId: string): Worker[] {
  try {
    const list = JSON.parse(localStorage.getItem(recentKey(blockId)) ?? '[]') as Worker[]
    return Array.isArray(list) ? list.filter((w) => w?.name && w?.empId).slice(0, RECENT_MAX) : []
  } catch {
    return []
  }
}

function saveRecent(blockId: string, worker: Worker) {
  try {
    const rest = loadRecent(blockId).filter((w) => w.empId.toLowerCase() !== worker.empId.toLowerCase())
    localStorage.setItem(recentKey(blockId), JSON.stringify([worker, ...rest].slice(0, RECENT_MAX)))
  } catch {
    /* storage blocked: nothing to remember */
  }
}

/** The request's booked slot, or the student's free times for older requests. */
function slotLabel(r: CleaningRequest) {
  return r.slotDate && r.slotStart && r.slotEnd
    ? formatFreeTimes([{ date: r.slotDate.slice(0, 10), from: r.slotStart, to: r.slotEnd }])
    : formatFreeTimes(r.freeTimes)
}

/**
 * Pick who goes, from the staff list or by typing someone who isn't on it. Takes one request, or several
 * waiting ones of the same block. A request that is already assigned gets someone else instead.
 */
export function AssignSheet({ requests, onClose, onDone }: { requests: CleaningRequest[] | null; onClose: () => void; onDone?: () => void }) {
  return (
    <Sheet open={!!requests?.length} onClose={onClose}>
      {/* Keyed by request, so each opening starts with an empty form. */}
      {!!requests?.length && <AssignForm key={requests.map((r) => r.id).join()} requests={requests} onClose={onClose} onDone={onDone} />}
    </Sheet>
  )
}

/** Free people first, then whoever has the fewest rooms. */
const leastBusy = (a: CleanerWorkload, b: CleanerWorkload) => Number(a.busy ?? false) - Number(b.busy ?? false) || a.activeCount - b.activeCount || a.name.localeCompare(b.name)

const initials = (name: string) => name.split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]!.toUpperCase()).join('')

function PersonCard({ person: p, picked, onPick }: { person: CleanerWorkload; picked: boolean; onPick: () => void }) {
  const floors = p.minFloor != null && p.maxFloor != null ? floorsName(p.minFloor, p.maxFloor) : null
  return (
    <li>
      <button
        type="button"
        aria-pressed={picked}
        onClick={onPick}
        className={cn(
          'flex w-full items-center gap-3 rounded-2xl p-3 text-left transition active:scale-[0.99]',
          picked ? 'bg-brand-50 ring-2 ring-brand-500' : 'bg-white ring-1 ring-line hover:ring-brand-300',
        )}
      >
        <span aria-hidden className={cn('grid size-11 shrink-0 place-items-center rounded-full text-sm font-extrabold', picked ? 'bg-brand-500 text-on-brand' : 'bg-sand text-ink/70')}>
          {picked ? <Check className="size-5" /> : initials(p.name)}
        </span>
        <span className="min-w-0 flex-1">
          <span className="block truncate font-bold leading-tight">{p.name}</span>
          <span className="mt-0.5 block truncate text-xs text-muted">{[p.username, floors].filter(Boolean).join(' · ')}</span>
        </span>
        <span className="flex shrink-0 flex-col items-end gap-1">
          {p.busy !== undefined && (
            <span className={cn('rounded-full px-2.5 py-0.5 text-xs font-bold', p.busy ? 'bg-amber-100 text-amber-900' : 'bg-emerald-100 text-emerald-800')}>{p.busy ? t('Busy') : t('Free')}</span>
          )}
          {p.activeCount > 0 && <span className="text-[11px] text-muted">{p.activeCount === 1 ? t('1 room assigned') : t('{n} rooms assigned', { n: p.activeCount })}</span>}
        </span>
      </button>
    </li>
  )
}

/** The block's people: those for the request's floor first, then everyone else. Anyone can be picked. */
function PeoplePicker({ people, floors, pickedId, onPick }: { people: CleanerWorkload[]; floors: number[]; pickedId: string; onPick: (id: string) => void }) {
  const [q, setQ] = useState('')
  const [all, setAll] = useState(false)
  const shown = people.filter((p) => `${p.name} ${p.username ?? ''}`.toLowerCase().includes(q.trim().toLowerCase())).sort(leastBusy)
  const forFloor = (p: CleanerWorkload) => floors.length > 0 && p.minFloor != null && p.maxFloor != null && floors.every((f) => p.minFloor! <= f && f <= p.maxFloor!)
  const recommended = shown.filter(forFloor)
  const others = shown.filter((p) => !forFloor(p))
  const allBusy = recommended.length > 0 && recommended.every((p) => p.busy)
  const freeOthers = others.filter((p) => !p.busy).length
  // Folded away only while there is someone free for this floor.
  const open = all || allBusy || !!q.trim() || recommended.length === 0
  const list = (group: CleanerWorkload[]) => (
    <ul className="mt-2 space-y-2">
      {group.map((p) => (
        <PersonCard key={p.id} person={p} picked={p.id === pickedId} onPick={() => onPick(p.id)} />
      ))}
    </ul>
  )
  return (
    <fieldset className="mt-5 min-w-0">
      <legend className="text-sm font-semibold">{t('Who is going?')}</legend>
      {people.length > 5 && (
        <div className="relative mt-2">
          <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input type="search" className="pl-11" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name or employee ID')} aria-label={t('Search name or employee ID')} />
        </div>
      )}
      {recommended.length > 0 && (
        <>
          <p className="mt-3 text-xs font-bold text-brand-700">{t(floors.length > 1 ? 'Recommended for these floors' : 'Recommended for this floor')}</p>
          {list(recommended)}
        </>
      )}
      {allBusy && (
        <p className="mt-3 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200">
          {freeOthers > 0 ? t('Everyone for this floor is busy at this time. You can send someone free from below.') : t('Everyone is busy at this time. You can still pick someone.')}
        </p>
      )}
      {others.length > 0 &&
        (open ? (
          <>
            {recommended.length > 0 && <p className="mt-4 text-xs font-bold text-muted">{t('Everyone else in the block')}</p>}
            {list(others)}
          </>
        ) : (
          <button type="button" onClick={() => setAll(true)} className="mt-3 flex h-11 w-full items-center justify-center gap-1.5 rounded-2xl bg-sand text-sm font-semibold text-ink hover:bg-brand-50">
            {t('Everyone else in the block')} ({others.length})
            <ChevronDown className="size-4" aria-hidden />
          </button>
        ))}
      {shown.length === 0 && <p className="mt-3 text-sm text-muted">{t('Nobody found.')}</p>}
    </fieldset>
  )
}

function AssignForm({ requests, onClose, onDone }: { requests: CleaningRequest[]; onClose: () => void; onDone?: () => void }) {
  const request = requests[0]!
  const many = requests.length > 1
  const changing = !many && request.status !== 'PENDING'
  const assignOne = useAssignRequest()
  const reassign = useReassignRequest()
  const assign = changing ? reassign : assignOne
  const assignMany = useAssignMany()
  const [failed, setFailed] = useState<{ request: CleaningRequest; reason: string }[]>([])
  const cancel = useSupervisorCancel()
  const [name, setName] = useState('')
  const [empId, setEmpId] = useState('')
  const staff = useStaffFor(requests)
  // Changing means someone else: whoever has it now is left out.
  const people = staff.people.filter((p) => !changing || p.id !== request.assignedCleanerId)
  const [pickedId, setPickedId] = useState('')
  const [other, setOther] = useState(false)
  // With nobody on the list (or no list to show), typing is the only way.
  const typing = other || (!staff.isLoading && people.length === 0)
  const [error, setError] = useState('')
  const [recent] = useState<Worker[]>(() => loadRecent(request.blockId))
  const now = useNow(60_000)
  const passed = !many && !changing && slotEnded(request, now)
  const floors = [...new Set(requests.flatMap((r) => r.floor ?? []))]
  // The most rooms that share one slot: one person can't clean them at the same moment.
  const together = Math.max(0, ...groupBy(requests.filter((r) => r.slotStart), (r) => `${r.slotDate?.slice(0, 10)} ${r.slotStart}`).map(([, g]) => g.length))

  // Instead of picking a new time, send the request back so the student applies again.
  const askReapply = () =>
    cancel.mutate(
      { id: request.id, reason: REAPPLY_REASON },
      {
        onSuccess: () => {
          toast.success(t('Asked the student to request again'))
          onClose()
        },
        onError: (err) => setError(err.message),
      },
    )

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const picked = people.find((p) => p.id === pickedId)
    if (!typing && !picked) return setError(t('Pick who is going.'))
    const worker: Worker = !typing && picked
      ? { id: picked.id, name: picked.name, empId: picked.username ?? '' }
      : { name: name.trim().replace(/\s+/g, ' '), empId: empId.trim().toUpperCase() }
    if (!worker.name) return setError(t("Enter the housekeeper's name."))
    if (!worker.id) {
      if (!worker.empId) return setError(t("Enter the housekeeper's employee ID."))
      const problem = nameProblem(worker.name) ?? empIdProblem(worker.empId)
      if (problem) return setError(problem)
    }
    if (changing && worker.empId && worker.empId.toUpperCase() === request.workerEmpId?.toUpperCase()) return setError(t('{name} already has this room.', { name: request.workerName ?? worker.name }))
    if (many) {
      return assignMany.mutate(
        { requests, worker },
        {
          onSuccess: (problems) => {
            const done = requests.length - problems.length
            if (done > 0) {
              onDone?.()
              if (!worker.id) saveRecent(request.blockId, worker)
              toast.success(t('{name} assigned to {n} rooms', { name: worker.name, n: done }))
            }
            if (problems.length > 0) setFailed(problems)
            else onClose()
          },
        },
      )
    }
    assign.mutate(
      { id: request.id, worker },
      {
        onSuccess: () => {
          if (!worker.id) saveRecent(request.blockId, worker)
          toast.success(
            t(changing ? '{name} is now going to room {room}' : '{name} assigned to room {room}', {
              name: worker.name,
              room: request.roomNo,
            }),
          )
          onClose()
        },
        onError: (err) => setError(err.message),
      },
    )
  }

  if (failed.length > 0) {
    return (
      <div className="pb-5">
        <h2 className="text-2xl font-extrabold">{t("{n} of {total} rooms couldn't be assigned", { n: failed.length, total: requests.length })}</h2>
        <ul className="mt-4 max-h-[50dvh] space-y-2 overflow-y-auto">
          {failed.map((f) => (
            <li key={f.request.id} className="rounded-2xl bg-red-50 px-4 py-3 text-sm text-red-700 ring-1 ring-red-200">
              <span className="font-bold">{t('Room {room}', { room: f.request.roomNo })}:</span> {f.reason}
            </li>
          ))}
        </ul>
        <Button size="lg" className="mt-5 h-14" onClick={onClose}>
          {t('Close')}
        </Button>
      </div>
    )
  }

  if (passed) {
    return (
      <div>
        <h2 className="text-2xl font-extrabold">{t("The student's slot has passed")}</h2>
        <p className="mt-2 text-muted">
          {t('{slot} has started, so nobody can be assigned to it. Ask the student to request again and pick a new free slot.', { slot: slotLabel(request) || t('Anytime') })}
        </p>
        {error && (
          <div className="mt-4">
            <ErrorNote message={error} />
          </div>
        )}
        <div className="mt-6 space-y-3">
          <Button size="lg" className="h-14" loading={cancel.isPending} onClick={askReapply}>
            {t('Ask student to request again')}
          </Button>
          <Button size="lg" variant="secondary" type="button" onClick={onClose}>
            {t('Cancel')}
          </Button>
        </div>
      </div>
    )
  }

  return (
    <form onSubmit={submit} className="flex max-h-[82dvh] flex-col">
      <h2 className="text-2xl font-extrabold">{t(changing ? 'Change housekeeper' : 'Assign a housekeeper')}</h2>
      {/* Everything between the title and the buttons moves together, so there is no list scrolling inside the sheet. */}
      <div className="-mx-6 min-h-0 flex-1 overflow-y-auto px-6 pb-4 [scrollbar-width:none] [&::-webkit-scrollbar]:hidden">
      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="flex items-center gap-2.5 rounded-2xl bg-brand-50 px-3.5 py-3 text-brand-900">
          <DoorOpen className="size-5 shrink-0 text-brand-600" aria-hidden />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-brand-700">{t(many ? 'Rooms' : 'Room')}</div>
            <div className={many ? 'text-sm font-bold leading-snug' : 'truncate font-bold'}>{requests.map((r) => r.roomNo).join(', ')}</div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 rounded-2xl bg-brand-50 px-3.5 py-3 text-brand-900">
          <Clock className="size-5 shrink-0 text-brand-600" aria-hidden />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-brand-700">{t('Slot')}</div>
            <div className="text-sm font-bold leading-snug">{[...new Set(requests.map((r) => slotLabel(r) || t('Anytime')))].slice(0, 3).join(', ')}{new Set(requests.map(slotLabel)).size > 3 && ' …'}</div>
          </div>
        </div>
      </div>

      {changing && request.workerName && (
        <p className="mt-3 text-sm text-muted">{t('Now going: {name}. The student is told that someone else will come.', { name: request.workerName })}</p>
      )}
      {together > 1 && (
        <p className="mt-3 rounded-2xl bg-amber-50 px-3.5 py-2.5 text-sm text-amber-900 ring-1 ring-amber-200">{t('{n} of these rooms are in the same slot. One person will have to do them one after the other.', { n: together })}</p>
      )}
      {staff.isLoading && <Spinner />}
      {!typing && people.length > 0 && <PeoplePicker people={people} floors={floors} pickedId={pickedId} onPick={(id) => (setError(''), setPickedId(id))} />}
      {people.length > 0 && (
        <button type="button" onClick={() => (setError(''), setOther(!other))} className="mt-3 h-10 text-sm font-semibold text-brand-700 underline underline-offset-2">
          {other ? t('Back to the staff list') : t('Someone else, not on the list')}
        </button>
      )}

      {typing && (<>
      {recent.length > 0 && (
        <div className="mt-5">
          <p className="mb-2 text-sm font-semibold">{t('Recent housekeepers')}</p>
          <div className="flex flex-wrap gap-2">
            {recent.map((w) => {
              const picked = w.empId === empId.trim().toUpperCase() && w.name === name.trim()
              return (
                <button
                  key={w.empId}
                  type="button"
                  aria-pressed={picked}
                  onClick={() => {
                    setName(w.name)
                    setEmpId(w.empId)
                    setError('')
                  }}
                  className={
                    picked
                      ? 'rounded-full bg-brand-500 px-3.5 py-2 text-sm font-semibold text-ink'
                      : 'rounded-full bg-white px-3.5 py-2 text-sm font-semibold ring-1 ring-line hover:ring-brand-300'
                  }
                >
                  {w.name} · {w.empId}
                </button>
              )
            })}
          </div>
        </div>
      )}

      <label htmlFor="worker-name" className="mt-5 flex items-center gap-1.5 text-sm font-semibold">
        <UserRound className="size-4 text-muted" aria-hidden />
        {t('Housekeeper name')}
      </label>
      <Input
        id="worker-name"
        className="mt-2"
        autoComplete="off"
        maxLength={60}
        placeholder="Ramesh Kumar"
        value={name}
        onChange={(e) => (setError(''), setName(e.target.value))}
      />
      <label htmlFor="worker-emp" className="mt-4 flex items-center gap-1.5 text-sm font-semibold">
        <BadgeCheck className="size-4 text-muted" aria-hidden />
        {t('Employee ID')}
      </label>
      <Input
        id="worker-emp"
        className="mt-2"
        autoComplete="off"
        autoCapitalize="characters"
        maxLength={15}
        placeholder="HK-0421"
        value={empId}
        onChange={(e) => (setError(''), setEmpId(e.target.value))}
      />
      </>)}
      </div>

      <div className="-mx-6 border-t border-line px-6 pb-5 pt-4">
        {error && (
          <div className="mb-3">
            <ErrorNote message={error} />
          </div>
        )}
        <div className="grid grid-cols-[1fr_2fr] gap-2">
          <Button size="lg" variant="secondary" type="button" onClick={onClose}>
            {t('Cancel')}
          </Button>
          <Button size="lg" type="submit" loading={assign.isPending || assignMany.isPending}>
            {many ? t('Assign {n} rooms', { n: requests.length }) : t(changing ? 'Change' : 'Assign')}
          </Button>
        </div>
      </div>
    </form>
  )
}

/** Who was sent: name and employee ID. Nothing for requests assigned without them. */
export function WorkerCard({ request, className }: { request: CleaningRequest; className?: string }) {
  if (!request.workerName) return null
  return (
    <div className={`flex items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line ${className ?? ''}`}>
      <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-700">
        <UserRound className="size-5" aria-hidden />
      </span>
      <div className="min-w-0">
        <div className="text-xs font-semibold text-muted">{t('Housekeeper')}</div>
        <div className="truncate font-bold">{request.workerName}</div>
        {request.workerEmpId && (
          <div className="text-sm text-muted">
            {t('Employee ID')}: {request.workerEmpId}
          </div>
        )}
      </div>
    </div>
  )
}
