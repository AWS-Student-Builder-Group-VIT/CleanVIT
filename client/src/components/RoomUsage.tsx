import { t } from '@/lib/i18n'
import type { RoomUsage } from '@/lib/types'
import { cn } from '@/lib/utils'

/** "Room cleanings this year: 12 of 156", with a bar. The limit is about 3 a week. */
export function RoomUsageBar({ usage, className, dashboard }: { usage: RoomUsage; className?: string; dashboard?: boolean }) {
  const left = Math.max(0, usage.limit - usage.used)
  const pct = Math.min(100, Math.round((usage.used / usage.limit) * 100))
  const reached = left === 0
  const title = dashboard ? t('Room Glow-Up Tracker') : t('Room cleanings this year')
  return (
    <div className={cn('text-sm', className)}>
      <div className="flex flex-wrap items-baseline justify-between gap-x-2">
        <span className="font-semibold">{title}</span>
        <span className={cn('font-bold tabular-nums', reached ? 'text-red-700' : 'text-ink')}>
          {dashboard
            ? t('{used} of {limit} cleanings · {left} left', { used: usage.used, limit: usage.limit, left })
            : t('{used} of {limit}', { used: usage.used, limit: usage.limit })}
        </span>
      </div>
      <div
        className="mt-1.5 h-2 overflow-hidden rounded-full bg-stone-200"
        role="progressbar"
        aria-label={title}
        aria-valuemin={0}
        aria-valuemax={usage.limit}
        aria-valuenow={usage.used}
      >
        <div className={cn('h-full rounded-full', reached ? 'bg-red-500' : pct >= 85 ? 'bg-amber-500' : 'bg-brand-500')} style={{ width: `${pct}%` }} />
      </div>
      <p className={cn('mt-1 text-xs', reached ? 'font-semibold text-red-700' : 'text-muted')}>
        {reached
          ? t('This room has used all its room cleanings for {year}.', { year: usage.year })
          : dashboard ? t('About 3 a week') : t('{left} left · about 3 a week', { left })}
      </p>
    </div>
  )
}
