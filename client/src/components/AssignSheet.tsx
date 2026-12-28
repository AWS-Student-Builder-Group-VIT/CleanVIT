import { BadgeCheck, Check, Clock, DoorOpen, Search, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import { empIdProblem, nameProblem } from '@/lib/limits'
import { useAssignRequest, useBlockStaff, useNow, useSupervisorCancel } from '@/lib/queries'
import { cn, formatFreeTimes } from '@/lib/utils'
import type { CleaningRequest, Worker } from '@/lib/types'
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

/** True once the request's booked slot has started: nobody can be assigned to it any more. */
export function slotEnded(r: CleaningRequest, now = Date.now()) {
  return !!(r.slotDate && r.slotStart && new Date(`${r.slotDate.slice(0, 10)}T${r.slotStart}:00+05:30`).getTime() <= now)
}

/** The request's booked slot, or the student's free times for older requests. */
function slotLabel(r: CleaningRequest) {
  return r.slotDate && r.slotStart && r.slotEnd
    ? formatFreeTimes([{ date: r.slotDate.slice(0, 10), from: r.slotStart, to: r.slotEnd }])
    : formatFreeTimes(r.freeTimes)
}

/** "Mark assigned": pick who goes to this room from the staff list, or type someone who isn't on it. */
export function AssignSheet({ request, onClose }: { request: CleaningRequest | null; onClose: () => void }) {
  return (
    <Sheet open={!!request} onClose={onClose}>
      {/* Keyed by request, so each opening starts with an empty form. */}
      {request && <AssignForm key={request.id} request={request} onClose={onClose} />}
    </Sheet>
  )
}

function AssignForm({ request, onClose }: { request: CleaningRequest; onClose: () => void }) {
  const assign = useAssignRequest()
  const cancel = useSupervisorCancel()
  const [name, setName] = useState('')
  const [empId, setEmpId] = useState('')
  const staff = useBlockStaff(request.blockId)
  const people = staff.data ?? []
  const [pickedId, setPickedId] = useState('')
  const [other, setOther] = useState(false)
  const [q, setQ] = useState('')
  // With nobody on the list (or no list to show), typing is the only way.
  const typing = other || (!staff.isLoading && people.length === 0)
  const shown = people.filter((p) => `${p.name} ${p.username ?? ''}`.toLowerCase().includes(q.trim().toLowerCase()))
  const [error, setError] = useState('')
  const [recent] = useState<Worker[]>(() => loadRecent(request.blockId))
  const now = useNow(60_000)
  const passed = slotEnded(request, now)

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
    assign.mutate(
      { id: request.id, worker },
      {
        onSuccess: () => {
          if (!worker.id) saveRecent(request.blockId, worker)
          toast.success(
            t('{name} assigned to room {room}', {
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
    <form onSubmit={submit}>
      <h2 className="text-2xl font-extrabold">{t('Assign a housekeeper')}</h2>
      <div className="mt-4 grid grid-cols-2 gap-2">
        <div className="flex items-center gap-2.5 rounded-2xl bg-brand-50 px-3.5 py-3 text-brand-900">
          <DoorOpen className="size-5 shrink-0 text-brand-600" aria-hidden />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-brand-700">{t('Room')}</div>
            <div className="truncate font-bold">{request.roomNo}</div>
          </div>
        </div>
        <div className="flex items-center gap-2.5 rounded-2xl bg-brand-50 px-3.5 py-3 text-brand-900">
          <Clock className="size-5 shrink-0 text-brand-600" aria-hidden />
          <div className="min-w-0">
            <div className="text-[11px] font-semibold uppercase tracking-wide text-brand-700">{t('Slot')}</div>
            <div className="text-sm font-bold leading-snug">{slotLabel(request) || t('Anytime')}</div>
          </div>
        </div>
      </div>

      {staff.isLoading && <Spinner />}
      {!typing && people.length > 0 && (
        <fieldset className="mt-5">
          <legend className="mb-2 text-sm font-semibold">{t('Who is going?')}</legend>
          {people.length > 5 && (
            <div className="relative mb-2">
              <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
              <Input type="search" className="pl-11" value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('Search name or employee ID')} aria-label={t('Search name or employee ID')} />
            </div>
          )}
          <ul className="max-h-64 divide-y divide-line overflow-y-auto rounded-2xl ring-1 ring-line">
            {shown.map((p) => (
              <li key={p.id}>
                <button
                  type="button"
                  aria-pressed={p.id === pickedId}
                  onClick={() => (setError(''), setPickedId(p.id))}
                  className={cn('flex w-full items-center gap-3 px-4 py-3 text-left', p.id === pickedId ? 'bg-brand-50' : 'hover:bg-sand')}
                >
                  <span className="min-w-0 flex-1">
                    <span className="block truncate font-semibold">{p.name}</span>
                    <span className="block text-sm text-muted">
                      {[p.username, p.activeCount > 0 && (p.activeCount === 1 ? t('1 room right now') : t('{n} rooms right now', { n: p.activeCount }))].filter(Boolean).join(' · ')}
                    </span>
                  </span>
                  {p.id === pickedId && <Check className="size-5 shrink-0 text-brand-700" aria-hidden />}
                </button>
              </li>
            ))}
            {shown.length === 0 && <li className="px-4 py-3 text-sm text-muted">{t('Nobody found.')}</li>}
          </ul>
        </fieldset>
      )}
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

      {error && (
        <div className="mt-4">
          <ErrorNote message={error} />
        </div>
      )}
      <div className="mt-6 space-y-3">
        <Button size="lg" type="submit" className="h-14" loading={assign.isPending}>
          {t('Assign')}
        </Button>
        <Button size="lg" variant="secondary" type="button" onClick={onClose}>
          {t('Cancel')}
        </Button>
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
