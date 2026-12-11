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

export type Day = 'today' | 'tomorrow' | 'anytime'
export interface FreeTimeValue {
  day: Day
  /** 'HH:MM-HH:MM' for a slot, 'custom' for own times, '' for none yet */
  slot: string
  customFrom: string
  customTo: string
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

export function defaultFreeTime(now = Date.now()): FreeTimeValue {
  return { day: openSlots('today', now).length > 0 ? 'today' : 'tomorrow', slot: '', customFrom: '', customTo: '' }
}

/** Turns the picker state into the API value, or an error message to show. */
export function toFreeTime(v: FreeTimeValue, now = Date.now()): { value: FreeTime | null } | { error: string } {
  if (v.day === 'anytime') return { value: null }
  const date = localDate(v.day === 'today' ? 0 : 1)
  if (!v.slot) return { error: t('Pick a time you are free, or choose Anytime.') }
  if (v.slot === 'custom') {
    if (!v.customFrom || !v.customTo) return { error: t('Enter both a start and an end time.') }
    if (v.customFrom >= v.customTo) return { error: t('The end time must be after the start time.') }
    if (v.day === 'today' && v.customTo <= nowHHMM(now)) return { error: t('That time has already passed today.') }
    return { value: { date, from: v.customFrom, to: v.customTo } }
  }
  const [from, to] = v.slot.split('-')
  return { value: { date, from, to } }
}

export function FreeTimePicker({ value, onChange }: { value: FreeTimeValue; onChange: (v: FreeTimeValue) => void }) {
  const now = useNow(60_000)
  const slots = openSlots(value.day, now)
  const hhmm = nowHHMM(now)
  const todayOpen = openSlots('today', now).length > 0

  const setDay = (day: Day) => {
    const stillValid = value.slot === 'custom' || (openSlots(day, now).some((s) => `${s.from}-${s.to}` === value.slot) && day !== 'anytime')
    onChange({ ...value, day, slot: stillValid ? value.slot : '' })
  }

  return (
    <fieldset>
      <legend className="mb-1 flex items-center gap-2 text-sm font-semibold">
        <Clock className="size-4 text-coral-500" aria-hidden />
        {t('When are you free?')}
      </legend>
      <p className="mb-3 flex gap-2 rounded-2xl bg-coral-50 px-4 py-3 text-sm text-coral-900">
        <Info className="mt-0.5 size-4 shrink-0 text-coral-600" aria-hidden />
        <span>
          <b className="font-bold">{t('Please be in your room during the time you pick.')}</b> {t('If no one is there, the housekeeper may not be able to clean.')}
        </span>
      </p>

      <div className="flex flex-wrap gap-2" role="group" aria-label={t('Day')}>
        {todayOpen && (
          <Chip selected={value.day === 'today'} onClick={() => setDay('today')}>
            {t('Today')}
          </Chip>
        )}
        <Chip selected={value.day === 'tomorrow'} onClick={() => setDay('tomorrow')}>
          {t('Tomorrow')}
        </Chip>
        <Chip selected={value.day === 'anytime'} onClick={() => setDay('anytime')}>
          {t('Anytime')}
        </Chip>
      </div>

      <AnimatePresence initial={false}>
        {value.day !== 'anytime' && (
          <motion.div
            initial={{ height: 0, opacity: 0 }}
            animate={{ height: 'auto', opacity: 1 }}
            exit={{ height: 0, opacity: 0 }}
            className="overflow-hidden"
          >
            <div className="grid grid-cols-2 gap-2 pt-3 sm:grid-cols-3" role="group" aria-label={t('Time')}>
              {slots.map((s) => {
                const key = `${s.from}-${s.to}`
                const isNow = value.day === 'today' && s.from <= hhmm
                return (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={value.slot === key}
                    onClick={() => onChange({ ...value, slot: key })}
                    className={cn(
                      'flex h-14 flex-col items-center justify-center rounded-2xl text-sm font-bold transition active:scale-95',
                      value.slot === key ? 'bg-coral-500 text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-coral-300',
                    )}
                  >
                    <span className="whitespace-nowrap">{formatRange(s.from, s.to)}</span>
                    {isNow && <span className={cn('text-[11px] font-semibold', value.slot === key ? 'text-coral-100' : 'text-coral-600')}>{t('Free now')}</span>}
                  </button>
                )
              })}
              <button
                type="button"
                aria-pressed={value.slot === 'custom'}
                onClick={() => onChange({ ...value, slot: 'custom' })}
                className={cn(
                  'h-14 rounded-2xl text-sm font-bold transition active:scale-95',
                  value.slot === 'custom' ? 'bg-coral-500 text-white' : 'bg-white text-muted ring-1 ring-dashed ring-line hover:text-ink',
                )}
              >
                {t('Other time')}
              </button>
            </div>

            {value.slot === 'custom' && (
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
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </fieldset>
  )
}
