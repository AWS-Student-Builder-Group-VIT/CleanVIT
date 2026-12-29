import { Bell, BellOff } from 'lucide-react'
import { t } from '@/lib/i18n'
import { usePush } from '@/lib/usePush'
import { cn } from '@/lib/utils'

/** Always-there on/off switch for this phone's notifications. Hidden only when the server has them off. */
export function NotifySwitch({ className }: { className?: string }) {
  const { state, busy, turnOn, turnOff } = usePush()
  if (!state || state === 'unavailable') return null

  const on = state === 'on'
  const locked = state === 'denied' || state === 'unsupported'
  const Icon = on ? Bell : BellOff
  return (
    <div className={className}>
      <button
        type="button"
        role="switch"
        aria-checked={on}
        disabled={busy || locked}
        onClick={on ? turnOff : turnOn}
        className="flex min-h-11 w-full items-center gap-3 text-left"
      >
        <Icon className={cn('size-5 shrink-0', on ? 'text-brand-600' : 'text-muted')} aria-hidden />
        <span className="flex-1 text-[15px] font-semibold">{t('Notifications')}</span>
        <span
          aria-hidden
          className={cn('flex h-7 w-12 shrink-0 items-center rounded-full p-1 transition', on ? 'bg-brand-500' : 'bg-stone-300', (busy || locked) && 'opacity-50')}
        >
          <span className={cn('size-5 rounded-full bg-white shadow-sm transition', on && 'translate-x-5')} />
        </span>
      </button>
      {locked && (
        <p className="mt-1 text-xs text-muted">
          {state === 'denied'
            ? t('Notifications are blocked. Allow them for CleanVIT in your phone settings.')
            : t("Notifications don't work in this browser. Install the app first.")}
        </p>
      )}
    </div>
  )
}
