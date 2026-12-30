import { useState } from 'react'
import { useNow } from '@/lib/queries'
import type { CleaningRequest } from '@/lib/types'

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

/** [heading, line] for a student with no completed cleaning ever, or none for 10 days or more. Else null. */
export function useCleanNudge(requests: CleaningRequest[] | undefined): string[] | null {
  const now = useNow()
  const [pick] = useState(() => Math.random())
  if (!requests) return null
  // Only finished cleanings count: a cancelled or missed request doesn't reset the clock.
  const cleanedAt = requests.filter((r) => r.status === 'DONE').map((r) => new Date(r.doneAt ?? r.createdAt).getTime())
  if (cleanedAt.length > 0 && now - Math.max(...cleanedAt) < 10 * DAY_MS) return null
  const lines = cleanedAt.length > 0 ? OVERDUE : NEVER_CLEANED
  return lines[Math.floor(pick * lines.length)]
}
