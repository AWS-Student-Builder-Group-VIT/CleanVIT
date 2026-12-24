import { Sparkles, X } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useNow } from '@/lib/queries'
import { Button, Sheet } from './ui'

const DISMISSED_KEY = 'cleanvit-nudge-dismissed'
const STALE_MS = 10 * 24 * 60 * 60 * 1000

function wasDismissed(key: string) {
  try {
    return sessionStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

/** Popup for a student with no request in the last 10 days. Stays closed for the session once dismissed. */
export function CleanNudge({ lastAt }: { lastAt?: string }) {
  const navigate = useNavigate()
  const now = useNow()
  const { session } = useAuth()
  const key = `${DISMISSED_KEY}:${session?.user.id}`
  const [dismissed, setDismissed] = useState(() => wasDismissed(key))
  const stale = !lastAt || now - new Date(lastAt).getTime() > STALE_MS

  const dismiss = () => {
    setDismissed(true)
    try {
      sessionStorage.setItem(key, '1')
    } catch {
      // Closed for now, just not remembered.
    }
  }

  return (
    <Sheet open={stale && !dismissed} onClose={dismiss}>
      <div className="relative rounded-3xl bg-ink p-6 text-white motion-safe:animate-nudge-in">
        <button type="button" onClick={dismiss} aria-label={t('Close')} className="absolute right-3 top-3 grid size-10 place-items-center rounded-full text-white/70 hover:text-white">
          <X className="size-5" />
        </button>
        <Sparkles className="size-8 text-brand-500 motion-safe:animate-pulse" aria-hidden />
        <h2 className="mt-3 text-2xl font-extrabold leading-tight">{t('Your dust bunnies are getting comfy.')}</h2>
        <p className="mt-2 text-white/70">{t(lastAt ? "It's been over 10 days. Time to serve them an eviction notice." : 'No requests yet. Give your room its first glow-up.')}</p>
        <div className="mt-6 rounded-full motion-safe:animate-nudge-glow">
          <Button size="lg" onClick={() => navigate('/student/new')}>
            {t('Request Cleaning')}
          </Button>
        </div>
      </div>
    </Sheet>
  )
}
