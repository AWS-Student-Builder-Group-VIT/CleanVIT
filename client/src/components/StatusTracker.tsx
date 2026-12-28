import { motion } from 'motion/react'
import { UserRound } from 'lucide-react'
import { isOpen, type CleaningRequest, type RequestStatus } from '@/lib/types'
import { activeFreeTime, cn, formatFreeTime, formatTime } from '@/lib/utils'
import { areasLabel, t } from '@/lib/i18n'
import { useNow } from '@/lib/queries'
import { StatusPill } from './ui'

const STEPS = ['Created', 'Assigned', 'Completed'] as const

const copy: Record<RequestStatus, string> = {
  PENDING: 'Waiting for your supervisor to assign a housekeeper',
  ASSIGNED: 'Housekeeper assigned',
  CLEANING_PENDING: 'Housekeeper assigned',
  DONE: 'Your room is clean',
  REPORTED_UNCLEANED: 'Reported as not cleaned satisfactorily',
  CANCELLED: 'You cancelled this request',
  NOT_DONE: "The housekeeper couldn't clean your room this time",
  UNCONFIRMED: 'Closed because it was never marked done',
}

function stepOf(r: CleaningRequest) {
  if (r.status === 'DONE') return 2
  if (r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING' || (!isOpen(r.status) && r.assignedAt)) return 1
  return 0
}

/**
 * The request card: what and when first (that's what a student needs), then a labelled
 * 3-step tracker (Created -> Assigned -> Completed), then the housekeeper once one is assigned.
 */
export function StatusTracker({ request, compact }: { request: CleaningRequest; compact?: boolean }) {
  const now = useNow(60_000)
  const open = isOpen(request.status)
  const step = stepOf(request)
  const active = activeFreeTime(request.freeTimes, now)
  const next = active ? request.freeTimes[request.freeTimes.indexOf(active) + 1] : undefined
  const since = !open ? request.doneAt : request.status === 'ASSIGNED' ? request.assignedAt : request.createdAt
  const cancelledByStaff = request.status === 'CANCELLED' && (request.completedByRole === 'supervisor' || request.completedByRole === 'superadmin')
  return (
    <div className={cn('rounded-[28px] bg-brand-50 text-brand-900 ring-1 ring-brand-100', compact ? 'p-4' : 'p-5')}>
      <div className="flex items-center justify-between gap-2">
        <span className="truncate text-sm font-semibold text-brand-800">{areasLabel(request.areas) || t('Cleaning')}</span>
        <StatusPill status={request.status} className="shrink-0 bg-white" />
      </div>
      <motion.div
        key={request.status}
        initial={{ opacity: 0, y: 6 }}
        animate={{ opacity: 1, y: 0 }}
        className={cn('mt-1 font-bold tracking-tight text-brand-900', compact ? 'text-xl' : 'text-2xl')}
      >
        {open ? formatFreeTime(active) : t(cancelledByStaff ? 'Your supervisor cancelled this request' : request.status === 'CANCELLED' && !request.completedByRole && request.closeReason ? 'Cancelled automatically' : copy[request.status])}
      </motion.div>
      {open && next && <p className="text-sm text-brand-700">{t('Backup: {time}', { time: formatFreeTime(next) })}</p>}
      {open && <p className="mt-0.5 text-sm text-brand-700">{t(copy[request.status])}</p>}
      {request.closeReason && <p className="mt-1 text-sm font-semibold text-brand-900">{t('Reason: {reason}', { reason: t(request.closeReason) })}</p>}

      <ol className="mt-4 grid grid-cols-3" aria-label={t('Step {n} of 3', { n: step + 1 })}>
        {STEPS.map((label, i) => {
          const done = i < step || (i === step && request.status === 'DONE')
          const current = i === step && request.status !== 'DONE'
          return (
            <li key={label} className="relative flex flex-col items-center text-center">
              {i > 0 && (
                <span aria-hidden className="absolute right-1/2 top-[6px] h-0.5 w-full -translate-x-[7px] overflow-hidden rounded bg-brand-200">
                  <motion.span
                    className="block h-full origin-left bg-brand-500"
                    initial={{ scaleX: 0 }}
                    animate={{ scaleX: i <= step ? 1 : 0 }}
                    transition={{ delay: 0.1 + i * 0.15, duration: 0.4 }}
                  />
                </span>
              )}
              <span
                className={cn(
                  'relative z-10 size-3.5 rounded-full',
                  done ? 'bg-brand-500' : current ? 'bg-white ring-[3px] ring-brand-500' : 'bg-brand-200',
                )}
              />
              <span className={cn('mt-1.5 text-[11px] font-semibold', i <= step ? 'text-brand-800' : 'text-muted')}>{t(label)}</span>
            </li>
          )
        })}
      </ol>
      <p className="mt-2 text-right text-xs font-medium text-brand-700">{t('since {time}', { time: formatTime(since) })}</p>

      {request.workerName && (
        <div className="mt-3 flex items-center gap-3 border-t border-brand-100 pt-3">
          <span className="grid size-9 shrink-0 place-items-center rounded-full bg-white text-brand-700">
            <UserRound className="size-4" aria-hidden />
          </span>
          <div className="min-w-0 text-sm">
            <div className="truncate font-bold text-brand-900">{request.workerName}</div>
            <div className="text-brand-700">
              {t('Housekeeper')}
              {request.workerEmpId ? ` · ${request.workerEmpId}` : ''}
            </div>
          </div>
        </div>
      )}
    </div>
  )
}

const closedLabel: Record<RequestStatus, string> = {
  PENDING: 'Confirmed clean',
  ASSIGNED: 'Confirmed clean',
  CLEANING_PENDING: 'Confirmed clean',
  DONE: 'Confirmed clean',
  REPORTED_UNCLEANED: 'Reported uncleaned',
  CANCELLED: 'Cancelled',
  NOT_DONE: "Couldn't be cleaned",
  UNCONFIRMED: 'Closed without confirming',
}

/** Raised / assigned / closed times, as a small vertical timeline. */
export function Timeline({ request }: { request: CleaningRequest }) {
  const rows = [
    { label: 'Requested', at: request.createdAt },
    { label: 'Housekeeper assigned', at: request.assignedAt },
    { label: closedLabel[request.status], at: request.doneAt },
  ]
  return (
    <ol className="space-y-3">
      {rows.map((r) => (
        <li key={r.label} className="flex items-center gap-3 text-sm">
          <span className={cn('size-2.5 rounded-full', r.at ? 'bg-brand-500' : 'bg-line')} />
          <span className={cn('flex-1', r.at ? 'text-ink' : 'text-muted')}>{t(r.label)}</span>
          <span className="whitespace-nowrap font-semibold tabular-nums text-muted">{formatTime(r.at)}</span>
        </li>
      ))}
    </ol>
  )
}
