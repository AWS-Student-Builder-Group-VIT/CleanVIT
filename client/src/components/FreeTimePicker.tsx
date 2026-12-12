import { Clock, Info } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { t } from '@/lib/i18n'
import { useNow } from '@/lib/queries'
import type { FreeTime } from '@/lib/types'
import { cn, formatRange, localDate } from '@/lib/utils'
import { Chip } from './ui'
import { Theme } from '@astryxdesign/core/theme'
import { TimeInput } from '@astryxdesign/core/TimeInput'
import type { ISOTimeString } from '@astryxdesign/core/utils'
import { neutralTheme } from '@astryxdesign/theme-neutral/built'

// Housekeeping works roughly 8 AM to 6 PM, so slots cover that day.
export const SLOTS = [
  { from: '08:00', to: '10:00' },
  { from: '10:00', to: '12:00' },
  { from: '12:00', to: '14:00' },
  { from: '14:00', to: '16:00' },
  { from: '16:00', to: '18:00' },
]

export type Day = 'today' | 'tomorrow'

/** One day's answer. slot: 'HH:MM-HH:MM', 'custom' (own times), 'none' (not in the room
 *  today), 'anytime' (any time tomorrow, 8 AM – 6 PM) or '' (not answered yet). */
export interface DayChoice {
  slot: string
  customFrom: string
  customTo: string
}

/** The student gives a time for today and for tomorrow, so if the housekeeper can't make it
 *  today, the supervisor already knows when to send them tomorrow. */
export interface FreeTimeValue {
  today: DayChoice
  tomorrow: DayChoice
}

const nowHHMM = (now: number) => {
  const d = new Date(now)
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`
}

/** Slots still open today: their end is later than now. */
export function openSlots(day: Day, now: number) {
  if (day !== 'today') return SLOTS
  const hhmm = nowHHMM(now)
  return SLOTS.filter((s) => s.to > hhmm)
}

const empty = (): DayChoice => ({ slot: '', customFrom: '', customTo: '' })

export function defaultFreeTime(): FreeTimeValue {
  return { today: empty(), tomorrow: empty() }
}

/** Picker answers that match an earlier request's times: the same slot today (if still open)
 *  and the same backup slot tomorrow. Today is left blank if that time has passed. */
export function repeatFreeTime(prev: FreeTime[], now = Date.now()): FreeTimeValue {
  const v = defaultFreeTime()
  if (prev.length === 0) return v
  const first = prev[0]!
  const last = prev[prev.length - 1]!
  const choice = (ft: FreeTime): DayChoice => {
    const key = `${ft.from}-${ft.to}`
    if (SLOTS.some((s) => `${s.from}-${s.to}` === key)) return { slot: key, customFrom: '', customTo: '' }
    return { slot: 'custom', customFrom: ft.from, customTo: ft.to }
  }
  const today = choice(first)
  const stillOpen = today.slot === 'custom' ? today.customTo > nowHHMM(now) : openSlots('today', now).some((s) => `${s.from}-${s.to}` === today.slot)
  if (stillOpen) v.today = today
  v.tomorrow = last.from === '08:00' && last.to === '18:00' ? { slot: 'anytime', customFrom: '', customTo: '' } : choice(last)
  return v
}

/** Turns the picker state into the slots to send, or an error message to show. */
export function toFreeTimes(v: FreeTimeValue, now = Date.now()): { value: FreeTime[] } | { error: string } {
  const out: FreeTime[] = []
  const todayOpen = openSlots('today', now).length > 0
  for (const day of ['today', 'tomorrow'] as const) {
    const c = v[day]
    if (day === 'today' && (!todayOpen || c.slot === 'none')) continue
    const date = localDate(day === 'today' ? 0 : 1)
    if (!c.slot) return { error: day === 'today' ? t('Pick when you are free today, or choose "Not in my room today".') : t('Pick when you are free tomorrow, or choose "Anytime tomorrow".') }
    if (c.slot === 'anytime') {
      out.push({ date, from: '08:00', to: '18:00' })
    } else if (c.slot === 'custom') {
      if (!c.customFrom || !c.customTo) return { error: t('Enter both a start and an end time.') }
      if (c.customFrom >= c.customTo) return { error: t('The end time must be after the start time.') }
      if (day === 'today' && c.customTo <= nowHHMM(now)) return { error: t('That time has already passed today.') }
      out.push({ date, from: c.customFrom, to: c.customTo })
    } else {
      const [from, to] = c.slot.split('-')
      out.push({ date, from, to })
    }
  }
  return { value: out }
}

function DayPicker({ day, value, onChange, now }: { day: Day; value: DayChoice; onChange: (v: DayChoice) => void; now: number }) {
  const slots = openSlots(day, now)
  const hhmm = nowHHMM(now)
  const skip = day === 'today' ? { key: 'none', label: t('Not in my room today') } : { key: 'anytime', label: t('Anytime tomorrow') }
  const tile = (selected: boolean) =>
    cn(
      'flex h-14 flex-col items-center justify-center rounded-2xl text-sm font-bold transition active:scale-95',
      selected ? 'bg-coral-500 text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-coral-300',
    )

  return (
    <div className="rounded-3xl bg-sand/60 p-3 ring-1 ring-line" role="group" aria-label={day === 'today' ? t('Today') : t('Tomorrow')}>
      <p className="px-1 pb-2 text-sm font-bold">{day === 'today' ? t('Today') : t('Tomorrow')}</p>
      {slots.length === 0 ? (
        <p className="px-1 pb-1 text-sm text-muted">{t("It's too late for a cleaning today. Pick a time for tomorrow.")}</p>
      ) : (
        <>
          <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {slots.map((s) => {
              const key = `${s.from}-${s.to}`
              const isNow = day === 'today' && s.from <= hhmm
              return (
                <button key={key} type="button" aria-pressed={value.slot === key} onClick={() => onChange({ ...value, slot: key })} className={tile(value.slot === key)}>
                  <span className="whitespace-nowrap">{formatRange(s.from, s.to)}</span>
                  {isNow && <span className={cn('text-[11px] font-semibold', value.slot === key ? 'text-coral-100' : 'text-coral-600')}>{t('Free now')}</span>}
                </button>
              )
            })}
            <button
              type="button"
              aria-pressed={value.slot === 'custom'}
              onClick={() => onChange({ ...value, slot: 'custom' })}
              className={cn(tile(value.slot === 'custom'), value.slot !== 'custom' && 'text-muted ring-dashed')}
            >
              {t('Other time')}
            </button>
          </div>
          <div className="pt-2">
            <Chip selected={value.slot === skip.key} onClick={() => onChange({ ...value, slot: skip.key })}>
              {skip.label}
            </Chip>
          </div>
        </>
      )}

      <AnimatePresence initial={false}>
        {value.slot === 'custom' && (
          <motion.div initial={{ height: 0, opacity: 0 }} animate={{ height: 'auto', opacity: 1 }} exit={{ height: 0, opacity: 0 }} className="overflow-hidden">
            <Theme theme={neutralTheme} mode="light">
              <div className="mt-3 grid grid-cols-2 gap-2">
                <TimeInput
                  label={t('From')}
                  hourFormat="12h"
                  increment={15}
                  min={'08:00' as ISOTimeString}
                  max={'18:00' as ISOTimeString}
                  placeholder={t('Start')}
                  value={(value.customFrom || undefined) as ISOTimeString | undefined}
                  onChange={(v) => onChange({ ...value, customFrom: v ?? '' })}
                />
                <TimeInput
                  label={t('To')}
                  hourFormat="12h"
                  increment={15}
                  min={(value.customFrom || '08:00') as ISOTimeString}
                  max={'18:00' as ISOTimeString}
                  placeholder={t('End')}
                  value={(value.customTo || undefined) as ISOTimeString | undefined}
                  onChange={(v) => onChange({ ...value, customTo: v ?? '' })}
                />
              </div>
            </Theme>
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  )
}

export function FreeTimePicker({ value, onChange }: { value: FreeTimeValue; onChange: (v: FreeTimeValue) => void }) {
  const now = useNow(60_000)
  return (
    <fieldset>
      <legend className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <Clock className="size-4 text-coral-500" aria-hidden />
        {t('When are you free?')}
      </legend>
      <p className="mb-3 flex gap-2 rounded-2xl bg-coral-50 px-4 py-3 text-sm text-coral-900">
        <Info className="mt-0.5 size-4 shrink-0 text-coral-600" aria-hidden />
        <span>
          <b className="font-bold">{t('Give a time for today and for tomorrow.')}</b> {t("If the housekeeper can't come today, they come in your time tomorrow. Please be in your room then.")}
        </span>
      </p>
      <div className="space-y-3">
        <DayPicker day="today" now={now} value={value.today} onChange={(today) => onChange({ ...value, today })} />
        <DayPicker day="tomorrow" now={now} value={value.tomorrow} onChange={(tomorrow) => onChange({ ...value, tomorrow })} />
      </div>
    </fieldset>
  )
}
