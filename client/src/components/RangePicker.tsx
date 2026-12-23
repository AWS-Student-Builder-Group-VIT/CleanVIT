import { t } from '@/lib/i18n'
import type { ReportRange } from '@/lib/types'
import { localDate } from '@/lib/utils'
import { Chip } from '@/components/ui'

export interface RangeChoice {
  preset: 'today' | '7' | '30' | 'month' | 'custom'
  /** Used when the preset is 'custom'; kept while another preset is picked. */
  from: string
  to: string
}

export const defaultRange = (): RangeChoice => ({ preset: '7', from: localDate(-6), to: localDate() })

const MAX_DAYS = 366

/** The dates to load, or null while the custom dates can't be used. */
export function toRange({ preset, from, to }: RangeChoice): ReportRange | null {
  if (preset === 'today') return { days: 1 }
  if (preset === 'month') return { from: `${localDate().slice(0, 7)}-01`, to: localDate() }
  if (preset !== 'custom') return { days: Number(preset) }
  const span = (Date.parse(to) - Date.parse(from)) / 86_400_000
  return span >= 0 && span < MAX_DAYS ? { from, to } : null
}

/** Today, 7 days, 30 days, this month, or any two dates. */
export function RangePicker({ value, onChange }: { value: RangeChoice; onChange: (next: RangeChoice) => void }) {
  const chip = (preset: RangeChoice['preset'], label: string) => (
    <Chip selected={value.preset === preset} onClick={() => onChange({ ...value, preset })}>{label}</Chip>
  )
  const today = localDate()
  const field = (key: 'from' | 'to', label: string, min: string | undefined, max: string) => (
    <label className="flex min-w-0 flex-1 flex-col gap-1 text-xs font-semibold text-muted sm:flex-none">
      {label}
      <input
        type="date"
        value={value[key]}
        min={min}
        max={max}
        onChange={(e) => onChange({ ...value, [key]: e.target.value })}
        className="h-11 min-w-0 rounded-xl border border-line bg-white px-3 text-sm font-normal text-ink"
      />
    </label>
  )
  return (
    <div>
      <div className="flex flex-wrap gap-2" role="group" aria-label={t('Time range')}>
        {chip('today', t('Today'))}
        {chip('7', t('Last 7 days'))}
        {chip('30', t('Last 30 days'))}
        {chip('month', t('This month'))}
        {chip('custom', t('Custom dates'))}
      </div>
      {value.preset === 'custom' && (
        <>
          <div className="mt-3 flex gap-3">
            {field('from', t('From date'), undefined, value.to || today)}
            {field('to', t('To date'), value.from || undefined, today)}
          </div>
          {!toRange(value) && (
            <p role="alert" className="mt-2 text-sm font-semibold text-red-700">
              {t('Pick a from date before the to date, at most one year apart.')}
            </p>
          )}
        </>
      )}
    </div>
  )
}
