import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import i18n from '@/i18n'

const LOCALE_MAP: Record<string, string> = {
  en: 'en-IN',
  ta: 'ta-IN',
  hi: 'hi-IN',
}

function activeLocale(): string {
  const code = i18n.language?.slice(0, 2) || 'en'
  return LOCALE_MAP[code] ?? 'en-IN'
}

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const VIT_EMAIL_DOMAIN = (import.meta.env.VITE_VIT_EMAIL_DOMAIN as string | undefined) ?? 'vitstudent.ac.in'

export function isVitEmail(email: string) {
  return email.trim().toLowerCase().endsWith('@' + VIT_EMAIL_DOMAIN)
}

export function formatTime(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString(activeLocale(), { hour: 'numeric', minute: '2-digit' })
}

export function formatDay(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return i18n.t('student.today')
  if (d.toDateString() === yesterday.toDateString()) return 'Yesterday'
  return d.toLocaleDateString(activeLocale(), { day: 'numeric', month: 'short' })
}

export function minutesSince(iso: string, now = Date.now()) {
  return Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
}

export function waitingLabel(iso: string, now = Date.now()) {
  const m = minutesSince(iso, now)
  if (m < 1) return 'just now'
  if (m < 60) return `${m} min`
  const h = Math.floor(m / 60)
  if (h < 24) return `${h} h ${m % 60} min`
  return `${Math.floor(h / 24)} d`
}

/** YYYY-MM-DD in the user's own time zone (not UTC). */
export function localDate(offsetDays = 0, from = new Date()) {
  const d = new Date(from)
  d.setDate(d.getDate() + offsetDays)
  const p = (n: number) => String(n).padStart(2, '0')
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`
}

/** "14:00" → "2 PM", "10:30" → "10:30 AM" */
export function formatClock(hhmm: string) {
  const [h, m] = hhmm.split(':').map(Number)
  const suffix = h >= 12 ? 'PM' : 'AM'
  const h12 = h % 12 || 12
  return m ? `${h12}:${String(m).padStart(2, '0')} ${suffix}` : `${h12} ${suffix}`
}

export function formatRange(from: string, to: string) {
  const a = formatClock(from)
  const b = formatClock(to)
  // "2 PM – 4 PM" reads better as "2 – 4 PM" when both share AM/PM
  return a.slice(-2) === b.slice(-2) ? `${a.slice(0, -3)} – ${b}` : `${a} – ${b}`
}

export function formatFreeTime(ft: { date: string; from: string; to: string } | null | undefined) {
  if (!ft) return i18n.t('student.anytime')
  const day =
    ft.date === localDate()
      ? i18n.t('student.today')
      : ft.date === localDate(1)
        ? i18n.t('student.tomorrow')
        : new Date(ft.date + 'T00:00').toLocaleDateString(activeLocale(), {
            day: 'numeric',
            month: 'short',
          })
  return `${day}, ${formatRange(ft.from, ft.to)}`
}

/** 'now' when the slot is happening, 'past' when it ended, otherwise 'later'. */
export function freeTimeState(ft: { date: string; from: string; to: string } | null | undefined, now = Date.now()) {
  if (!ft) return 'anytime' as const
  const start = new Date(`${ft.date}T${ft.from}`).getTime()
  const end = new Date(`${ft.date}T${ft.to}`).getTime()
  if (now >= end) return 'past' as const
  if (now >= start) return 'now' as const
  return 'later' as const
}

export function greeting() {
  const h = new Date().getHours()
  if (h < 12) return 'Good morning'
  if (h < 17) return 'Good afternoon'
  return 'Good evening'
}

export function firstName(name: string) {
  return name.trim().split(/\s+/)[0] ?? name
}

/** Short label for a request id: "1042" stays as is, a backend UUID shows its first 6 characters. */
export const shortId = (id: string) => (id.length > 8 ? id.slice(0, 6).toUpperCase() : id)

/** Common sign-in ID for every block supervisor; the block they pick decides which block they manage. */
export const COMMON_SUPERVISOR_ID = 'supervisor'
/** Set before signing out via "Switch block", so the sign-in page opens straight on the supervisor form. */
export const OPEN_SUPERVISOR_KEY = 'cleanvit-open-supervisor'
/** Last block a supervisor picked on this device (not sensitive), to preselect it next time. */
export const LAST_BLOCK_KEY = 'cleanvit-last-block'
