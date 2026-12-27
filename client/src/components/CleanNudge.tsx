import { Sparkles } from 'lucide-react'
import { useNavigate } from 'react-router-dom'
import { t } from '@/lib/i18n'
import { useNow } from '@/lib/queries'
import { Button } from './ui'

const STALE_MS = 10 * 24 * 60 * 60 * 1000

/** Card for a student who has never requested a cleaning, or not for 10 days or more. */
export function CleanNudge({ lastAt }: { lastAt?: string }) {
  const navigate = useNavigate()
  const now = useNow()
  if (lastAt && now - new Date(lastAt).getTime() < STALE_MS) return null

  return (
    <div className="mb-4 rounded-3xl bg-ink p-6 text-white motion-safe:animate-nudge-in">
      <Sparkles className="size-8 text-brand-500 motion-safe:animate-pulse" aria-hidden />
      <h2 className="mt-3 text-2xl font-extrabold leading-tight">{t('Your dust bunnies are getting comfy.')}</h2>
      <p className="mt-2 text-white/70">{t(lastAt ? "It's been over 10 days. Time to serve them an eviction notice." : 'No requests yet. Give your room its first glow-up.')}</p>
      <div className="mt-6 rounded-full motion-safe:animate-nudge-glow">
        <Button size="lg" onClick={() => navigate('/student/new')}>
          {t('Request Cleaning')}
        </Button>
      </div>
    </div>
  )
}
