import { useQuery, useQueryClient } from '@tanstack/react-query'
import { useAuth } from '@/lib/auth'
import { useAlerts, useMyRequests, useNow } from '@/lib/queries'
import { isOpen, type CleaningRequest, type StudentAlert } from '@/lib/types'
import { localDate } from '@/lib/utils'

const readKey = (userId: string) => `cleanvit-alerts-read-${userId}`

function savedRead(userId: string): string[] {
  try {
    const saved: unknown = JSON.parse(localStorage.getItem(readKey(userId)) ?? '[]')
    return Array.isArray(saved) ? saved.filter((x): x is string => typeof x === 'string') : []
  } catch {
    return []
  }
}

/** Today's slot was marked done (or has ended), and the backup slot waits for the student's answer. */
export const needsAnswer = (r: CleaningRequest) => !!r.backupSlotDate && !!r.doneCheckAt && (isOpen(r.status) || r.status === 'DONE')

/** A housekeeper comes later today, so the student should be in the room. */
const comesToday = (r: CleaningRequest, now: number) =>
  r.status === 'ASSIGNED' &&
  !needsAnswer(r) &&
  !!r.slotStart &&
  !!r.slotEnd &&
  r.slotDate?.slice(0, 10) === localDate() &&
  new Date(`${r.slotDate.slice(0, 10)}T${r.slotEnd}`).getTime() > now

/** Everything on the Alerts tab, and which of it is new. What was read is remembered on this phone, per student. */
export function useStudentAlerts() {
  const { session } = useAuth()
  const userId = session?.user.id ?? ''
  const qc = useQueryClient()
  const now = useNow(60_000)
  const list = useAlerts()
  const requests = useMyRequests()
  const { data: read = [] } = useQuery({ queryKey: ['alerts-read', userId], queryFn: () => savedRead(userId), initialData: () => savedRead(userId), staleTime: Infinity })

  const alerts = list.data ?? []
  const questions = (requests.data ?? []).filter(needsAnswer)
  const today = (requests.data ?? []).filter((r) => comesToday(r, now))
  const isNew = (a: StudentAlert) => !read.includes(a.id)

  const markRead = (ids: string[]) => {
    // Forget ones that have dropped off the list, so this can't grow for ever.
    const next = [...new Set([...read.filter((id) => alerts.some((a) => a.id === id)), ...ids])]
    qc.setQueryData(['alerts-read', userId], next)
    try {
      localStorage.setItem(readKey(userId), JSON.stringify(next))
    } catch {
      // Storage blocked: still read for this visit.
    }
  }

  return {
    list,
    alerts,
    questions,
    today,
    isNew,
    markRead,
    markAllRead: () => markRead(alerts.map((a) => a.id)),
    unread: alerts.filter(isNew).length,
    /** The red number: unread alerts plus questions still waiting. */
    badge: alerts.filter(isNew).length + questions.length,
  }
}
