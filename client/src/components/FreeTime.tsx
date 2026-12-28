import { Clock, DoorOpen } from 'lucide-react'
import { useNow } from '@/lib/queries'
import { isOpen, type CleaningRequest } from '@/lib/types'
import { t } from '@/lib/i18n'
import { activeFreeTime, autoCloseAt, cn, formatFreeTime, formatFreeTimes, freeTimeState, formatTime, formatDay } from '@/lib/utils'

/** Small "Today, 2 – 4 PM" label with a state: free now, later, or time passed. */
export function FreeTimeBadge({ request, className }: { request: CleaningRequest; className?: string }) {
  const now = useNow(60_000)
  const active = activeFreeTime(request.freeTimes, now)
  const state = !isOpen(request.status) ? 'later' : freeTimeState(active, now)
  // The slot after the active one (usually tomorrow's), so the supervisor sees the backup time.
  const next = active ? request.freeTimes[request.freeTimes.indexOf(active) + 1] : undefined
  return (
    <span className={cn('inline-flex flex-wrap items-center gap-1.5', className)}>
    <span
      className={cn(
        'inline-flex items-center gap-1.5 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold ring-1',
        state === 'now' && 'bg-emerald-50 text-emerald-700 ring-emerald-200',
        state === 'past' && 'bg-sand text-muted ring-line line-through decoration-1',
        (state === 'later' || state === 'anytime') && 'bg-white text-ink ring-line',
      )}
    >
      <Clock className="size-3.5" aria-hidden />
      {state === 'now' ? t('Free now · {time}', { time: formatFreeTime(active).split(', ')[1] }) : formatFreeTime(active)}
    </span>
    {next && isOpen(request.status) && (
      <span className="whitespace-nowrap rounded-full bg-white px-2.5 py-1 text-xs font-semibold text-muted ring-1 ring-line">{t('Backup: {time}', { time: formatFreeTime(next) })}</span>
    )}
    </span>
  )
}

/** Reminder for the student: be in the room at the time they picked. */
export function BeInRoomNote({ request, compact }: { request: CleaningRequest; compact?: boolean }) {
  const now = useNow(60_000)
  if (!isOpen(request.status)) return null
  const active = activeFreeTime(request.freeTimes, now)
  const state = freeTimeState(active, now)
  if (compact) {
    return (
      <div className="flex items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line">
        <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600">
          <DoorOpen className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 text-sm">
          <p className="font-bold">{state === 'past' ? t('Your free time has passed') : t('Be in room {room}', { room: request.roomNo })}</p>
          <p className="text-muted">
            {state === 'now'
              ? t("That's now. The housekeeper comes in this window.")
              : state === 'past'
                ? t("Tell your supervisor when you'll be in the room next.")
                : state === 'anytime'
                  ? t('The housekeeper may come between 8 AM and 6 PM.')
                  : t('The housekeeper comes in this window.')}
          </p>
        </div>
      </div>
    )
  }
  return (
    <div className="flex gap-3 rounded-3xl bg-white p-4 ring-1 ring-line">
      <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-600">
        <DoorOpen className="size-5" aria-hidden />
      </span>
      <div className="text-sm">
        {state === 'anytime' ? (
          <>
            <p className="font-bold">{t('Stay reachable today')}</p>
            <p className="text-muted">{t("You chose anytime, so the housekeeper may come between 8 AM and 6 PM. Be in room {room} or tell your supervisor when you're out.", { room: request.roomNo })}</p>
          </>
        ) : state === 'past' ? (
          <>
            <p className="font-bold">{t('Your free time has passed')}</p>
            <p className="text-muted">{t("You picked {time}. Tell your supervisor below when you'll be in the room next.", { time: formatFreeTimes(request.freeTimes) })}</p>
          </>
        ) : (
          <>
            <p className="font-bold">
              {t('Be in room {room}: {time}', { room: request.roomNo, time: formatFreeTime(active) })}
            </p>
            <p className="text-muted">
              {state === 'now' ? t("That's now.") + ' ' : ''}
              {t('The housekeeper comes during this time. If no one is in the room, they may not be able to clean.')}
            </p>
            {request.freeTimes.indexOf(active!) < request.freeTimes.length - 1 && (
              <p className="mt-1 text-muted">{t("If they can't make it, they come {time}.", { time: formatFreeTime(request.freeTimes[request.freeTimes.indexOf(active!) + 1]) })}</p>
            )}
          </>
        )}
      </div>
    </div>
  )
}

/** When an open request closes by itself: Pending ones nobody assigned, Assigned ones nobody marked done. */
export function AutoCloseNote({ request, who, className }: { request: CleaningRequest; who: 'student' | 'supervisor'; className?: string }) {
  const pending = request.status === 'PENDING'
  const from = pending ? request.createdAt : request.status === 'ASSIGNED' ? request.assignedAt : null
  if (!from) return null
  // A booked slot has to be assigned before it starts.
  if (pending && request.slotDate && request.slotStart) {
    const start = `${request.slotDate.slice(0, 10)}T${request.slotStart}:00+05:30`
    const time = `${formatDay(start)}, ${formatTime(start)}`
    return (
      <p className={cn('flex items-center gap-1.5 text-xs text-muted', className)}>
        <Clock className="size-3.5 shrink-0" aria-hidden />
        {request.backupSlotDate
          ? t('If no housekeeper is assigned by {time}, this moves to the backup slot.', { time })
          : t('If no housekeeper is assigned by {time}, this is cancelled.', { time })}
      </p>
    )
  }
  const at = new Date(autoCloseAt(from)).toISOString()
  const when = `${formatDay(at)}, ${formatTime(at)}`
  return (
    <p className={cn('flex items-center gap-1.5 text-xs text-muted', className)}>
      <Clock className="size-3.5 shrink-0" aria-hidden />
      {pending
        ? who === 'student'
          ? t('If no housekeeper is assigned by {time}, this closes and you can request again.', { time: when })
          : t('Closes unhandled ({time}) if no housekeeper is assigned.', { time: when })
        : who === 'student'
          ? t("Tap \"Mark cleaning done\" once your room is clean. Otherwise it closes by itself ({time}).", { time: when })
          : t("Closes by itself ({time}) if the student doesn't mark it done.", { time: when })}
    </p>
  )
}
