import { Bell, BellOff, X } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import { enablePush, pushState, type PushState } from '@/lib/push'
import { cn } from '@/lib/utils'
import { Button } from './ui'

const DISMISS_KEY = 'cleanvit-notify-dismissed'

/** Asks once to turn on phone notifications. Hidden when they are on, unsupported, or dismissed. */
export function NotifyCard({ who, className }: { who: 'student' | 'supervisor'; className?: string }) {
  const [state, setState] = useState<PushState | null>(null)
  const [busy, setBusy] = useState(false)
  const [dismissed, setDismissed] = useState(() => localStorage.getItem(DISMISS_KEY) === '1')

  useEffect(() => {
    let alive = true
    void pushState().then((s) => alive && setState(s))
    return () => {
      alive = false
    }
  }, [])

  if (dismissed || !state || state === 'on' || state === 'unsupported' || state === 'unavailable') return null

  const turnOn = async () => {
    setBusy(true)
    try {
      const s = await enablePush()
      setState(s)
      if (s === 'on') toast.success(t('Notifications are on'))
      else if (s === 'denied') toast.error(t('Notifications are blocked. Allow them for CleanVIT in your phone settings.'))
    } catch {
      toast.error(t("Couldn't turn on notifications. Try again."))
    } finally {
      setBusy(false)
    }
  }

  const dismiss = () => {
    localStorage.setItem(DISMISS_KEY, '1')
    setDismissed(true)
  }

  return (
    <div className={cn('relative flex gap-3 rounded-3xl bg-white p-4 pr-11 ring-1 ring-line', className)}>
      <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-coral-50 text-coral-600">
        {state === 'denied' ? <BellOff className="size-5" aria-hidden /> : <Bell className="size-5" aria-hidden />}
      </span>
      <div className="min-w-0 text-sm">
        <p className="font-bold">{t('Get notified')}</p>
        <p className="text-muted">
          {state === 'denied'
            ? t('Notifications are blocked. Allow them for CleanVIT in your phone settings.')
            : who === 'student'
              ? t('Know when a housekeeper is assigned or your supervisor replies.')
              : t('Know when a new request comes in or one has waited too long.')}
        </p>
        {state !== 'denied' && (
          <Button size="sm" className="mt-3" loading={busy} onClick={turnOn}>
            {t('Turn on notifications')}
          </Button>
        )}
      </div>
      <button onClick={dismiss} aria-label={t('Close')} className="absolute right-2 top-2 grid size-9 place-items-center rounded-full text-muted hover:bg-sand">
        <X className="size-4" />
      </button>
    </div>
  )
}
