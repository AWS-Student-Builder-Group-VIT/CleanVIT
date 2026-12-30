import { useEffect, useRef, useState } from 'react'
import { t } from '@/lib/i18n'
import { cn, formatClock } from '@/lib/utils'

/** Slots run all day, so they are shown one part of the day at a time. Minutes from midnight. */
const DAY_PARTS = [
  { key: 'night', label: 'Night', from: 0, to: 360 },
  { key: 'morning', label: 'Morning', from: 360, to: 720 },
  { key: 'afternoon', label: 'Afternoon', from: 720, to: 1020 },
  { key: 'evening', label: 'Evening', from: 1020, to: 1440 },
] as const
type DayPart = (typeof DAY_PARTS)[number]['key']
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
const partOf = (hhmm: string): DayPart => DAY_PARTS.find((p) => minutesOf(hhmm) >= p.from && minutesOf(hhmm) < p.to)?.key ?? 'evening'

/** `blocked`: everyone in the room who uploaded a timetable has class then. */
type Slot = { id: string; startTime: string; endTime: string; isFull: boolean; blocked: boolean }
export type PickedSlot = { startTime: string; endTime: string }

const isFree = (s: Slot) => !s.isFull && !s.blocked
const whyNot = (slots: Slot[]) => (slots.every((s) => s.isFull) ? t('Full') : t('In class'))

/**
 * Pick a 15-minute slot in up to three taps: part of the day, hour, then the minutes.
 * The first daytime part and hour with a free slot are already open (night is offered last).
 */
export function SlotPicker({ slots, value, onPick }: { slots: Slot[]; value: PickedSlot | null; onPick: (s: PickedSlot) => void }) {
  const [pickedPart, setPickedPart] = useState<DayPart | null>(value ? partOf(value.startTime) : null)
  const [pickedHour, setPickedHour] = useState<string | null>(value?.startTime.slice(0, 2) ?? null)
  // After a tap on a part of the day or an hour, bring the minutes out from behind the Send bar.
  const minutes = useRef<HTMLDivElement>(null)
  useEffect(() => {
    if (pickedPart || pickedHour) minutes.current?.scrollIntoView({ block: 'nearest', behavior: 'smooth' })
  }, [pickedPart, pickedHour])

  const parts = DAY_PARTS.map((p) => ({ ...p, slots: slots.filter((s) => partOf(s.startTime) === p.key) })).filter((p) => p.slots.length > 0)
  if (parts.length === 0) return null
  const part =
    parts.find((p) => p.key === pickedPart) ??
    [...parts.filter((p) => p.key !== 'night'), ...parts.filter((p) => p.key === 'night')].find((p) => p.slots.some(isFree)) ??
    parts[0]

  const hours = [...new Set(part.slots.map((s) => s.startTime.slice(0, 2)))].map((hour) => ({ hour, slots: part.slots.filter((s) => s.startTime.startsWith(hour)) }))
  const open = hours.find((h) => h.hour === pickedHour) ?? hours.find((h) => h.slots.some(isFree))

  return (
    <div className="space-y-3">
      {parts.length > 1 && (
        <div role="group" aria-label={t('Time of day')} className="flex gap-1 rounded-full bg-white p-1 ring-1 ring-line">
          {parts.map((p) => (
            <button
              key={p.key}
              type="button"
              aria-pressed={part.key === p.key}
              onClick={() => {
                setPickedPart(p.key)
                setPickedHour(null)
              }}
              className={cn('min-h-11 min-w-0 flex-auto rounded-full px-1.5 text-xs font-bold transition', part.key === p.key ? 'bg-brand-500 text-on-brand' : 'text-ink hover:bg-brand-50')}
            >
              {t(p.label)}
            </button>
          ))}
        </div>
      )}

      <div role="group" aria-label={t('Hour')} className="grid grid-cols-4 gap-2">
        {hours.map((h) => {
          const free = h.slots.filter(isFree).length
          const isOpen = open?.hour === h.hour
          const hasPick = !!value && value.startTime.startsWith(h.hour)
          return (
            <button
              key={h.hour}
              type="button"
              disabled={free === 0}
              aria-pressed={isOpen}
              onClick={() => setPickedHour(h.hour)}
              className={cn(
                'min-h-14 min-w-0 rounded-2xl px-1 py-2 text-center transition',
                free === 0
                  ? 'cursor-not-allowed bg-stone-100 text-stone-500'
                  : isOpen
                    ? 'bg-brand-50 text-brand-700 outline-2 -outline-offset-1 outline-brand-500'
                    : 'bg-white text-ink ring-1 ring-line hover:ring-brand-300',
                hasPick && !isOpen && 'ring-2 ring-brand-500',
              )}
            >
              <span className="block text-sm font-bold">{formatClock(`${h.hour}:00`)}</span>
              <span className={cn('block text-[11px] font-semibold', free > 0 && 'text-emerald-700')}>{free > 0 ? t('{n} free', { n: free }) : whyNot(h.slots)}</span>
            </button>
          )
        })}
      </div>

      {open && (
        <div ref={minutes} className="scroll-mb-40 rounded-3xl bg-white p-3 ring-1 ring-line">
          <p className="mb-2 px-1 text-xs font-semibold text-muted">{t('Start time (15 minutes)')}</p>
          <div role="group" aria-label={t('Start time (15 minutes)')} className="grid grid-cols-4 gap-2">
            {open.slots.map((s) => {
              const selected = value?.startTime === s.startTime
              return (
                <button
                  key={s.id}
                  type="button"
                  disabled={!isFree(s)}
                  aria-pressed={selected}
                  onClick={() => onPick({ startTime: s.startTime, endTime: s.endTime })}
                  className={cn(
                    'min-h-12 min-w-0 rounded-2xl px-1 text-center text-sm font-bold tabular-nums transition active:scale-95',
                    !isFree(s) ? 'cursor-not-allowed bg-stone-100 text-stone-500' : selected ? 'bg-brand-500 text-on-brand' : 'bg-brand-50 text-brand-900 hover:bg-brand-100',
                  )}
                >
                  {`${Number(s.startTime.slice(0, 2)) % 12 || 12}:${s.startTime.slice(3, 5)}`}
                  {!isFree(s) && <span className="block text-[11px] font-semibold">{whyNot([s])}</span>}
                </button>
              )
            })}
          </div>
        </div>
      )}
    </div>
  )
}
