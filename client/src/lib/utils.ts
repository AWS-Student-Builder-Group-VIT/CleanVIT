import { clsx, type ClassValue } from 'clsx'
import { twMerge } from 'tailwind-merge'
import { dateLocale, t } from './i18n'

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs))
}

export const VIT_EMAIL_DOMAIN = (import.meta.env.VITE_VIT_EMAIL_DOMAIN as string | undefined) ?? 'vitstudent.ac.in'

export function isVitEmail(email: string) {
  return email.trim().toLowerCase().endsWith('@' + VIT_EMAIL_DOMAIN)
}

export function formatTime(iso: string | null) {
  if (!iso) return '—'
  return new Date(iso).toLocaleTimeString(dateLocale(), { hour: 'numeric', minute: '2-digit' })
}

export function formatDay(iso: string) {
  const d = new Date(iso)
  const today = new Date()
  const yesterday = new Date()
  yesterday.setDate(today.getDate() - 1)
  if (d.toDateString() === today.toDateString()) return t('Today')
  if (d.toDateString() === yesterday.toDateString()) return t('Yesterday')
  const tomorrow = new Date()
  tomorrow.setDate(today.getDate() + 1)
  if (d.toDateString() === tomorrow.toDateString()) return t('Tomorrow')
  return d.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })
}

export function minutesSince(iso: string, now = Date.now()) {
  return Math.max(0, Math.round((now - new Date(iso).getTime()) / 60000))
}

export function waitingLabel(iso: string, now = Date.now()) {
  const m = minutesSince(iso, now)
  if (m < 1) return t('just now')
  if (m < 60) return t('{m} min', { m })
  const h = Math.floor(m / 60)
  if (h < 24) return t('{h} h {m} min', { h, m: m % 60 })
  return t('{d} d', { d: Math.floor(h / 24) })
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
  if (!ft) return t('Anytime')
  const day = ft.date === localDate() ? t('Today') : ft.date === localDate(1) ? t('Tomorrow') : new Date(ft.date + 'T00:00').toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })
  return `${day}, ${formatRange(ft.from, ft.to)}`
}

/** All slots, e.g. "Today, 2 – 4 PM · Tomorrow, 10 AM – 12 PM". */
export function formatFreeTimes(fts: { date: string; from: string; to: string }[]) {
  return fts.length ? fts.map(formatFreeTime).join(' · ') : t('Anytime')
}

/** The slot that matters now: the first one that hasn't ended yet, else the last one. */
export function activeFreeTime<T extends { date: string; to: string }>(fts: T[], now = Date.now()): T | null {
  return fts.find((f) => new Date(`${f.date}T${f.to}`).getTime() > now) ?? fts[fts.length - 1] ?? null
}

/**
 * When an open request closes by itself: the end of the day after `from` (today + tomorrow).
 * `from` is when it was assigned (student never marked it done) or, for a Pending request
 * nobody assigned, when it was made. The server uses the same rule (India time).
 */
export function autoCloseAt(from: string) {
  const IST = (5 * 60 + 30) * 60_000 // India has no daylight saving
  const DAY = 86_400_000
  const ist = new Date(from).getTime() + IST
  const startOfDay = ist - (ist % DAY) - IST
  return startOfDay + 2 * DAY - 60_000 // 11:59 PM the next day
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
  if (h < 12) return t('Good morning')
  if (h < 17) return t('Good afternoon')
  return t('Good evening')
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

/** Each value as a whole percent of them all. Plain rounding, so equal shares always read the same. */
export function sharePercents(values: number[]): number[] {
  const total = values.reduce((a, b) => a + b, 0)
  return values.map((v) => (total ? Math.round((v / total) * 100) : 0))
}

/** Students can cancel only until 2 hours before the slot starts (India time), as the server does. */
export const canStudentCancel = (r: { slotDate?: string | null; slotStart?: string | null }, now = Date.now()) =>
  !r.slotDate || !r.slotStart || new Date(`${r.slotDate.slice(0, 10)}T${r.slotStart}:00+05:30`).getTime() - now >= 2 * 60 * 60 * 1000

/** True when a slot (India time) starts less than 2 hours from now: too late to book it. */
export function tooSoonToBook(date: string, from: string, now: number) {
  return new Date(`${date}T${from}:00+05:30`).getTime() - now < 2 * 60 * 60 * 1000
}
