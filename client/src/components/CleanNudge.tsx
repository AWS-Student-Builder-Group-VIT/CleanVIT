import { Sparkles } from 'lucide-react'
import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useNow } from '@/lib/queries'
import type { CleaningRequest } from '@/lib/types'
import { Button } from './ui'

const DAY_MS = 24 * 60 * 60 * 1000

// [heading, line]; a random pair on each visit.
const NEVER_CLEANED = [
  ["Room status: untouched since move-in.", "Your first clean is waiting. So is that mystery sock under the bed."],
  ["Maggi masala has claimed your floor.", "All those 2 AM study snacks left evidence. Time for your first clean-up."],
  ["156 cleans in the bank. Spent: zero.", "Even your mess card sees more action. Open the account."],
]
const OVERDUE = [
  ["The dust bunnies now pay no hostel fees.", "10+ days without a clean. Your unofficial roommates have overstayed."],
  ["CAT week is over. Is the mess?", "It’s been 10+ days. Your desk deserves a comeback."],
  ["Your slippers are starting to stick.", "No clean in 10+ days. Free your footwear."],
]

const SNOOZE_KEY = 'cleanvit-nudge-snoozed'

function wasSnoozed(key: string) {
  try {
    return sessionStorage.getItem(key) === '1'
  } catch {
    return false
  }
}

/** Card for a student with no completed cleaning ever, or none for 10 days or more. */
export function CleanNudge({ requests }: { requests: CleaningRequest[] }) {
  const navigate = useNavigate()
  const now = useNow()
  const { session } = useAuth()
  // Per account, so snoozing doesn't hide it from the next person on this tab.
  const snoozeKey = `${SNOOZE_KEY}:${session?.user.id}`
  const [snoozed, setSnoozed] = useState(() => wasSnoozed(snoozeKey))
  const [pick] = useState(() => Math.random())
  // Only finished cleanings count: a cancelled or missed request doesn't reset the clock.
  const cleanedAt = requests.filter((r) => r.status === 'DONE').map((r) => new Date(r.doneAt ?? r.createdAt).getTime())
  if (snoozed || (cleanedAt.length > 0 && now - Math.max(...cleanedAt) < 10 * DAY_MS)) return null

  const overdue = cleanedAt.length > 0
  const lines = overdue ? OVERDUE : NEVER_CLEANED
  const [heading, line] = lines[Math.floor(pick * lines.length)]

  const snooze = () => {
    setSnoozed(true)
    try {
      sessionStorage.setItem(snoozeKey, '1')
    } catch {
      // Hidden for now, just not remembered.
    }
  }

  return (
    <div className="mb-4 rounded-3xl bg-white p-5 ring-1 ring-brand-200 motion-safe:animate-nudge-in">
      <Sparkles className="size-7 text-brand-500 motion-safe:animate-pulse" aria-hidden />
      <h2 className="mt-3 text-xl font-extrabold leading-tight">{t(heading)}</h2>
      <p className="mt-1 text-sm text-muted">{t(line)}</p>
      <div className="mt-5 rounded-(--btn-radius) motion-safe:animate-nudge-glow">
        <Button size="lg" onClick={() => navigate('/student/new')}>
          {t(overdue ? 'Evict the dust' : 'Claim my first clean')}
        </Button>
      </div>
      <button type="button" onClick={snooze} className="mt-2 min-h-11 w-full rounded-full text-sm font-semibold text-muted hover:text-ink">
        {t('Remind me later')}
      </button>
    </div>
  )
}
