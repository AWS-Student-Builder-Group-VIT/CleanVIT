import { BadgeCheck, Clock, DoorOpen, UserRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import { useAssignRequest, useNow, useSupervisorCancel } from '@/lib/queries'
import { formatFreeTimes } from '@/lib/utils'
import type { CleaningRequest, Worker } from '@/lib/types'
import { Button, ErrorNote, Input, Sheet } from '@/components/ui'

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

/** True once the request's booked slot has ended: nobody can be assigned to it any more. */
export function slotEnded(r: CleaningRequest, now = Date.now()) {
  return !!(r.slotDate && r.slotEnd && new Date(`${r.slotDate.slice(0, 10)}T${r.slotEnd}`).getTime() <= now)
}

/** The request's booked slot, or the student's free times for older requests. */
function slotLabel(r: CleaningRequest) {
  return r.slotDate && r.slotStart && r.slotEnd
    ? formatFreeTimes([{ date: r.slotDate.slice(0, 10), from: r.slotStart, to: r.slotEnd }])
    : formatFreeTimes(r.freeTimes)
}

/** "Mark assigned": say which housekeeper goes to this room, by name and employee ID. */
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
    const worker = {
      name: name.trim().replace(/\s+/g, ' '),
      empId: empId.trim().toUpperCase(),
    }
    if (!worker.name) return setError(t("Enter the housekeeper's name."))
    if (!worker.empId) return setError(t("Enter the housekeeper's employee ID."))
    assign.mutate(
      { id: request.id, worker },
      {
        onSuccess: () => {
          saveRecent(request.blockId, worker)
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
          {t('{slot} is over, so nobody can be assigned to it. Ask the student to request again and pick a new free slot.', { slot: slotLabel(request) || t('Anytime') })}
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
                      ? 'rounded-full bg-brand-500 px-3.5 py-2 text-sm font-semibold text-white'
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
        maxLength={80}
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
        maxLength={40}
        placeholder="HK-0421"
        value={empId}
        onChange={(e) => (setError(''), setEmpId(e.target.value))}
      />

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
