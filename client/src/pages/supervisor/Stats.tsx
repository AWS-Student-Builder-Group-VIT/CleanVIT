import { ArrowLeft, FileSpreadsheet, Star } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button, Card, Chip, ErrorNote, Page, Spinner } from '@/components/ui'
import { BlockPicker } from '@/components/BlockPicker'
import { useStaff } from '@/lib/auth'
import { dateLocale, t } from '@/lib/i18n'
import { useBlocks, useDownloadReport, useInsights, useStaffBlock } from '@/lib/queries'
import { RATING_ISSUE_LABEL, type Insights, type RatingIssue, type ReportDays } from '@/lib/types'
import { cn } from '@/lib/utils'

/**
 * A block's numbers: how many requests, how fast, how students rated it, busy hours.
 * The MH Director sees the block picked above, or every block together.
 */
export default function Stats() {
  const [days, setDays] = useState<ReportDays>(7)
  const { data, isLoading, error } = useInsights(days)
  const { user, isDirector, base } = useStaff()
  const blockId = useStaffBlock()
  const blocks = useBlocks().data ?? []
  const scope = isDirector ? (blocks.find((b) => b.id === blockId)?.name ?? t('All hostels')) : user.name.replace(' supervisor', '')
  const download = useDownloadReport()
  const getExcel = () =>
    data &&
    download.mutate(
      { days, scope, blockId, insights: data },
      { onSuccess: () => toast.success(t('Excel report downloaded')), onError: (e) => toast.error(e.message) },
    )

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex flex-wrap items-center gap-3 pt-6 md:pt-10">
        {!isDirector && (
          <Link to={base} aria-label={t('Back')} className="grid size-11 place-items-center rounded-full bg-white ring-1 ring-line md:hidden">
            <ArrowLeft className="size-5" />
          </Link>
        )}
        <h1 className="flex-1 text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('Stats')}</h1>
        {/* One filter row above everything; changing it refreshes every chart below. */}
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-2" role="group" aria-label={t('Time range')}>
            <Chip selected={days === 1} onClick={() => setDays(1)}>{t('Today')}</Chip>
            <Chip selected={days === 7} onClick={() => setDays(7)}>{t('Last 7 days')}</Chip>
            <Chip selected={days === 30} onClick={() => setDays(30)}>{t('Last 30 days')}</Chip>
          </div>
          <Button size="sm" variant="secondary" className="w-auto" disabled={!data || data.totals.requests === 0} loading={download.isPending} onClick={getExcel}>
            <FileSpreadsheet className="size-4" aria-hidden />
            {t('Download Excel')}
          </Button>
        </div>
      </header>
      {isDirector && <BlockPicker className="mt-4" />}

      {isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorNote message={error?.message ?? t('Something went wrong. Try again.')} />
      ) : data.totals.requests === 0 ? (
        <Card className="mt-6 text-center text-muted">{t('No requests in this time yet.')}</Card>
      ) : (
        <StatsBody data={data} />
      )}
    </Page>
  )
}

function StatsBody({ data }: { data: Insights }) {
  const { totals } = data
  const closed = totals.requests - totals.open
  const cleanedPct = closed ? Math.round((totals.done / closed) * 100) : null
  const wait = data.minutesToAssign.median

  return (
    <div className="mt-6 space-y-4 md:max-w-4xl">
      {/* Headline numbers are tiles, not charts. */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
        <Tile label={t('Requests')} value={String(totals.requests)} />
        <Tile label={t('Cleaned')} value={cleanedPct === null ? '—' : `${cleanedPct}%`} note={t('{n} of {total} closed', { n: totals.done, total: closed })} />
        <Tile label={t('Typical wait to assign')} value={wait === null ? '—' : formatMinutes(wait)} note={t('median')} />
        <Tile
          label={t('Average rating')}
          value={data.rating.average === null ? '—' : String(data.rating.average)}
          icon={data.rating.average !== null}
          note={t('{n} ratings', { n: data.rating.count })}
        />
      </div>

      <div className="grid gap-4 md:grid-cols-2">
        <Card>
          <h2 className="font-bold">{t('How requests ended')}</h2>
          <BarList
            className="mt-3"
            rows={[
              { label: t('Cleaned and confirmed'), value: totals.done },
              { label: t('Closed without confirming'), value: totals.unconfirmed },
              { label: t('Could not be done'), value: totals.couldNotComplete },
              { label: t('Closed unhandled'), value: totals.expired },
              { label: t('Cancelled by student'), value: totals.cancelled },
              { label: t('Still open'), value: totals.open },
            ]}
          />
        </Card>

        <Card>
          <h2 className="font-bold">{t('Ratings')}</h2>
          {data.rating.count === 0 ? (
            <p className="mt-3 text-sm text-muted">{t('No ratings yet.')}</p>
          ) : (
            <>
              <BarList
                className="mt-3"
                rows={[5, 4, 3, 2, 1].map((n) => ({ label: t('{n} stars', { n }), value: data.rating.distribution[n - 1] ?? 0 }))}
              />
              {data.rating.issues.length > 0 && (
                <>
                  <h3 className="mt-4 text-sm font-semibold text-muted">{t('What students said could be better')}</h3>
                  <ul className="mt-1 text-sm">
                    {data.rating.issues.slice(0, 4).map((i) => (
                      <li key={i.issue} className="flex justify-between border-b border-line py-1.5 last:border-0">
                        <span>{t(RATING_ISSUE_LABEL[i.issue as RatingIssue] ?? i.issue)}</span>
                        <span className="font-semibold tabular-nums">{i.count}</span>
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
        </Card>
      </div>

      {data.days > 1 && (
      <Card>
        <h2 className="font-bold">{t('Requests per day')}</h2>
        <Columns
          className="mt-4"
          bars={data.perDay.map((d) => ({
            key: d.date,
            value: d.requests,
            label: dayLabel(d.date, data.days),
            tip: t('{day}: {n} requests, {done} cleaned', { day: dayLabel(d.date, 30), n: d.requests, done: d.done }),
          }))}
          labelEvery={data.days === 7 ? 1 : 5}
          caption={t('Requests per day')}
        />
      </Card>
      )}

      <Card>
        <h2 className="font-bold">{t('Busy hours')}</h2>
        <p className="text-sm text-muted">{t('When students send requests')}</p>
        <Columns
          className="mt-4"
          bars={data.byHour.map((n, h) => ({ key: String(h), value: n, label: hourLabel(h), tip: t('{hour}: {n} requests', { hour: hourLabel(h), n }) }))}
          labelEvery={3}
          caption={t('Busy hours')}
        />
      </Card>

      {data.hoursToDone.average !== null && (
        <p className="px-1 text-sm text-muted">
          {t('After a housekeeper is assigned, students confirm it clean in {time} on average.', { time: formatMinutes(data.hoursToDone.average * 60) })}
        </p>
      )}
    </div>
  )
}

function Tile({ label, value, note, icon }: { label: string; value: string; note?: string; icon?: boolean }) {
  return (
    <div className="rounded-3xl bg-white p-4 ring-1 ring-line">
      <div className="text-xs font-semibold text-muted">{label}</div>
      <div className="mt-1 flex items-center gap-1 text-2xl font-extrabold tabular-nums md:text-3xl">
        {value}
        {icon && <Star className="size-5 fill-amber-400 text-amber-400" aria-hidden />}
      </div>
      {note && <div className="text-xs text-muted">{note}</div>}
    </div>
  )
}

/** Horizontal bars with the label and number in text ink beside each bar. */
function BarList({ rows, className }: { rows: { label: string; value: number }[]; className?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className={cn('space-y-2', className)}>
      {rows.map((r) => (
        <li key={r.label} className="text-sm">
          <div className="flex justify-between gap-2">
            <span>{r.label}</span>
            <span className="font-semibold tabular-nums">{r.value}</span>
          </div>
          <div className="mt-1 h-2 rounded-full bg-sand">
            <div className="h-2 rounded-full bg-brand-500" style={{ width: `${(r.value / max) * 100}%` }} />
          </div>
        </li>
      ))}
    </ul>
  )
}

/** Vertical bars on one axis. Hover or tap a bar to see its number; a hidden table reads the same data. */
function Columns({
  bars,
  labelEvery,
  caption,
  className,
}: {
  bars: { key: string; value: number; label: string; tip: string }[]
  labelEvery: number
  caption: string
  className?: string
}) {
  const [active, setActive] = useState<number | null>(null)
  const max = Math.max(1, ...bars.map((b) => b.value))
  const shown = active === null ? null : bars[active]
  return (
    <div className={className}>
      <div className="h-5 text-sm font-semibold" aria-live="polite">
        {shown ? shown.tip : <span className="font-normal text-muted">{t('Tap a bar to see the number')}</span>}
      </div>
      <div className="relative mt-2 flex h-36 items-end gap-0.5 border-b border-line" onMouseLeave={() => setActive(null)} aria-hidden>
        {bars.map((b, i) => (
          <button
            key={b.key}
            type="button"
            tabIndex={-1}
            onMouseEnter={() => setActive(i)}
            onClick={() => setActive(i)}
            className="group flex h-full min-w-0 flex-1 items-end"
          >
            <span
              className={cn('block w-full rounded-t bg-brand-500 transition-opacity', active !== null && active !== i && 'opacity-40')}
              style={{ height: b.value ? `${Math.max(4, (b.value / max) * 100)}%` : '0' }}
            />
          </button>
        ))}
      </div>
      <div className="mt-1 flex gap-0.5 text-[10px] text-muted" aria-hidden>
        {bars.map((b, i) => (
          <span key={b.key} className="min-w-0 flex-1 overflow-visible whitespace-nowrap text-center">
            {i % labelEvery === 0 ? b.label : ''}
          </span>
        ))}
      </div>
      <table className="sr-only">
        <caption>{caption}</caption>
        <tbody>
          {bars.map((b) => (
            <tr key={b.key}>
              <th scope="row">{b.label}</th>
              <td>{b.value}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}

function formatMinutes(mins: number) {
  if (mins < 60) return t('{n} min', { n: Math.round(mins) })
  const h = Math.floor(mins / 60)
  const m = Math.round(mins % 60)
  return m ? t('{h} h {m} min', { h, m }) : t('{h} h', { h })
}

function dayLabel(date: string, days: number) {
  const d = new Date(date + 'T12:00:00')
  return days === 7 ? d.toLocaleDateString(dateLocale(), { weekday: 'short' }) : d.toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })
}

function hourLabel(h: number) {
  const d = new Date(2026, 0, 1, h)
  return d.toLocaleTimeString(dateLocale(), { hour: 'numeric' })
}
