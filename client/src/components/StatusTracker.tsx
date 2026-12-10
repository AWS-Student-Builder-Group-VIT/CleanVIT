import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { isOpen, type CleaningRequest, type RequestStatus } from '@/lib/types'
import { cn, formatTime } from '@/lib/utils'
import { statusLabel } from './ui'

const STEPS = ['PENDING', 'ASSIGNED', 'DONE'] as const

const copy: Record<RequestStatus, string> = {
  PENDING: 'Waiting for your supervisor to assign a housekeeper',
  ASSIGNED: 'A housekeeper is on the way',
  DONE: 'Your room is clean',
  CANCELLED: 'You cancelled this request',
  NOT_DONE: "The housekeeper couldn't clean your room this time",
  UNCONFIRMED: 'Closed because it was never marked done',
}

/** The big coral status block: current status, three animated bars, and when it changed. */
export function StatusTracker({ request, compact }: { request: CleaningRequest; compact?: boolean }) {
  const { t } = useTranslation()
  // Closed without cleaning (cancelled etc.): show how far it got before it stopped.
  const step = request.status === 'DONE' ? 2 : request.status === 'ASSIGNED' || (!isOpen(request.status) && request.assignedAt) ? 1 : 0
  const since = !isOpen(request.status) ? request.doneAt : request.status === 'ASSIGNED' ? request.assignedAt : request.createdAt
  return (
    <div className={cn('rounded-[28px] bg-coral-50 text-coral-900', compact ? 'p-4' : 'p-5')}>
      <div className="text-xs font-semibold text-coral-700">Right now</div>
      <motion.div
        key={request.status}
        initial={{ opacity: 0, y: 8 }}
        animate={{ opacity: 1, y: 0 }}
        className={cn('font-bold tracking-tight', compact ? 'text-2xl' : 'text-3xl')}
      >
        {t(`status.${request.status}`, { defaultValue: statusLabel[request.status] })}
      </motion.div>
      <p className="mt-1 text-sm text-coral-800">{t(`status.copy_${request.status}`, { defaultValue: copy[request.status] })}</p>
      {request.closeReason && <p className="mt-1 text-sm font-semibold text-coral-900">{t('supervisor.reasonLabel')}: {request.closeReason}</p>}
      <div className="mt-4 flex gap-1.5" aria-label={`Step ${step + 1} of 3`}>
        {STEPS.map((s, i) => (
          <div key={s} className="h-2 flex-1 overflow-hidden rounded-full bg-coral-200/70">
            <motion.div
              className="h-full origin-left rounded-full bg-coral-500"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: i <= step ? 1 : 0 }}
              transition={{ delay: 0.15 + i * 0.18, duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
            />
          </div>
        ))}
      </div>
      <div className="mt-2 flex justify-between text-xs font-medium text-coral-700">
        <span>Step {step + 1} of 3</span>
        <span>since {formatTime(since)}</span>
      </div>
    </div>
  )
}

const closedLabel: Record<RequestStatus, string> = {
  PENDING: 'Confirmed clean',
  ASSIGNED: 'Confirmed clean',
  DONE: 'Confirmed clean',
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
          <span className={cn('size-2.5 rounded-full', r.at ? 'bg-coral-500' : 'bg-line')} />
          <span className={cn('flex-1', r.at ? 'text-ink' : 'text-muted')}>{r.label}</span>
          <span className="whitespace-nowrap font-semibold tabular-nums text-muted">{formatTime(r.at)}</span>
        </li>
      ))}
    </ol>
  )
}
