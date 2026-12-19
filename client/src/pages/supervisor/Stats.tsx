import { AlertTriangle, ArrowLeft, FileSpreadsheet, Star } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { Button, Card, Chip, ErrorNote, Page, Spinner } from '@/components/ui'
import { BlockPicker } from '@/components/BlockPicker'
import { useStaff } from '@/lib/auth'
import { dateLocale, t } from '@/lib/i18n'
import { useBlocks, useDownloadReport, useInsights, useOperationsAnalytics, useStaffBlock } from '@/lib/queries'
import { RATING_ISSUE_LABEL, type Insights, type OperationsAnalytics, type RatingIssue, type ReportDays } from '@/lib/types'
import { cn, localDate } from '@/lib/utils'

type RangePreset = '1' | '7' | '30' | 'month' | 'semester' | 'custom'

/**
 * A block's numbers: how many requests, how fast, how students rated it, busy hours.
 * The Superadmin sees the block picked above, or every block together.
 */
export default function Stats() {
  const [preset, setPreset] = useState<RangePreset>('7')
  const [customFrom, setCustomFrom] = useState(() => localDate(-6))
  const [customTo, setCustomTo] = useState(() => localDate())

  const days: ReportDays = preset === '1' ? 1 : preset === '30' || preset === 'month' || preset === 'semester' ? 30 : 7
  const analyticsParams =
    preset === 'custom'
      ? { from: customFrom, to: customTo }
      : preset === 'month'
        ? { from: `${localDate().slice(0, 7)}-01`, to: localDate() }
        : preset === 'semester'
          ? { days: 120 }
          : { days: Number(preset) }

  const { data, isLoading, error } = useInsights(days)
  const ops = useOperationsAnalytics(analyticsParams)
  const { user, isDirector, base } = useStaff()
  const blockId = useStaffBlock()
  const blocks = useBlocks().data ?? []
  const scope = isDirector ? (blocks.find((b) => b.id === blockId)?.name ?? t('All hostels')) : user.name.replace(' supervisor', '')
  const download = useDownloadReport()
  const getExcel = () =>
    data &&
    download.mutate(
      { days, scope, blockId, insights: data, analytics: ops.data, range: analyticsParams },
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
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('Time range')}>
            <Chip selected={preset === '1'} onClick={() => setPreset('1')}>{t('Today')}</Chip>
            <Chip selected={preset === '7'} onClick={() => setPreset('7')}>{t('Last 7 days')}</Chip>
            <Chip selected={preset === '30'} onClick={() => setPreset('30')}>{t('Last 30 days')}</Chip>
            <Chip selected={preset === 'month'} onClick={() => setPreset('month')}>This month</Chip>
            <Chip selected={preset === 'semester'} onClick={() => setPreset('semester')}>Semester</Chip>
            <Chip selected={preset === 'custom'} onClick={() => setPreset('custom')}>Custom</Chip>
          </div>
          <Button size="sm" variant="secondary" className="w-auto" disabled={!data || data.totals.requests === 0} loading={download.isPending} onClick={getExcel}>
            <FileSpreadsheet className="size-4" aria-hidden />
            Download Detailed Analytics (Excel)
          </Button>
        </div>
      </header>
      {preset === 'custom' && (
        <div className="mt-3 flex flex-wrap items-center gap-2 text-sm">
          <input type="date" value={customFrom} onChange={(e) => setCustomFrom(e.target.value)} className="rounded-xl border border-line bg-white px-3 py-1.5" />
          <span className="text-muted">to</span>
          <input type="date" value={customTo} onChange={(e) => setCustomTo(e.target.value)} className="rounded-xl border border-line bg-white px-3 py-1.5" />
        </div>
      )}
      {isDirector && <BlockPicker className="mt-4" />}

      {isLoading || ops.isLoading ? (
        <Spinner />
      ) : error || !data ? (
        <ErrorNote message={error?.message ?? t('Something went wrong. Try again.')} />
      ) : data.totals.requests === 0 && (ops.data?.overview.totalRequests ?? 0) === 0 ? (
        <Card className="mt-6 text-center text-muted">{t('No requests in this time yet.')}</Card>
      ) : (
        <StatsBody data={data} ops={ops.data} />
      )}
    </Page>
  )
}

function StatsBody({ data, ops }: { data: Insights; ops?: OperationsAnalytics }) {
  const { totals } = data
  const closed = totals.requests - totals.open
  const cleanedPct = ops?.overview.completionRate ?? (closed ? Math.round((totals.done / closed) * 100) : null)
  const wait = ops?.overview.medianResponseMinutes ?? data.minutesToAssign.median

  return (
    <div className="mt-6 space-y-6 md:max-w-5xl">
      {/* Section 1: Overview */}
      <div className="grid grid-cols-2 gap-2 md:grid-cols-5">
        <Tile label={t('Total Requests')} value={String(ops?.overview.totalRequests ?? totals.requests)} />
        <Tile label={t('Completed')} value={String(ops?.overview.completed ?? totals.done)} />
        <Tile label={t('Pending')} value={String(ops?.overview.pending ?? 0)} />
        <Tile label="Unassigned" value={String(ops?.overview.unassigned ?? 0)} />
        <Tile label="Completion Rate" value={cleanedPct === null ? '—' : `${cleanedPct}%`} note={wait !== null ? `${formatMinutes(wait)} median assign` : undefined} />
      </div>

      {ops && ops.bottlenecks.length > 0 && (
        <Card className="border-amber-200 bg-amber-50/60">
          <div className="flex items-center gap-2 font-bold text-amber-900">
            <AlertTriangle className="size-4" aria-hidden />
            Operational Bottlenecks
          </div>
          <ul className="mt-2 space-y-1.5 text-sm">
            {ops.bottlenecks.map((b, i) => (
              <li key={i} className="text-amber-900">
                <span className="font-semibold">{b.title}</span> — <span className="text-amber-800">{b.detail}</span>
              </li>
            ))}
          </ul>
        </Card>
      )}

      {/* Section 2: Room & Category Analytics (aggregated; individual rooms in Excel) */}
      {ops && (
        <div className="grid gap-4 md:grid-cols-2">
          <Card>
            <h2 className="font-bold">Room & Block Analytics</h2>
            <p className="mt-1 text-xs text-muted">
              {ops.roomsSummary.totalRoomsRequesting} rooms requesting · {ops.roomsSummary.avgRequestsPerRoom} avg requests/room
              {ops.roomsSummary.topCategory ? ` · Top: ${ops.roomsSummary.topCategory}` : ''}
            </p>
            <BarList
              className="mt-3"
              rows={ops.roomsSummary.demandBuckets.map((b) => ({ label: b.label, value: b.rooms }))}
            />
            {ops.roomsSummary.byBlock.length > 1 && (
              <>
                <h3 className="mt-4 text-xs font-semibold uppercase text-muted">By Block</h3>
                <BarList
                  className="mt-2"
                  rows={ops.roomsSummary.byBlock.map((b) => ({ label: `${b.blockName} (${b.percentage}%)`, value: b.count }))}
                />
              </>
            )}
          </Card>

          <Card>
            <h2 className="font-bold">Cleaning Categories</h2>
            <BarList
              className="mt-3"
              rows={ops.categories.map((c) => ({ label: `${c.category} (${c.percentage}%)`, value: c.count }))}
            />
          </Card>
        </div>
      )}

      {/* Section 3: Worker Analytics */}
      {ops && (
        <Card>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 className="font-bold">Worker Workload & Performance</h2>
              <p className="text-xs text-muted">
                {ops.workersSummary.totalActiveWorkers} active workers · {ops.workersSummary.totalAssignments} assignments · {ops.workersSummary.unassignedCount} unassigned
                {ops.workersSummary.highestWorkloadWorker ? ` · Highest: ${ops.workersSummary.highestWorkloadWorker.name} (${ops.workersSummary.highestWorkloadWorker.workloadPct}%)` : ''}
              </p>
            </div>
            {ops.workersSummary.overallCompletionRate !== null && (
              <span className="rounded-full bg-emerald-50 px-3 py-1 text-xs font-bold text-emerald-700">
                {ops.workersSummary.overallCompletionRate}% worker completion
              </span>
            )}
          </div>
          {ops.byWorker.length === 0 ? (
            <p className="mt-3 text-sm text-muted">No worker assignments recorded in this period.</p>
          ) : (
            <BarList
              className="mt-3"
              rows={ops.byWorker.slice(0, 8).map((w) => ({
                label: `${w.workerName} (${w.completed}/${w.assigned} done · ${w.workloadPct}%)`,
                value: w.assigned,
              }))}
            />
          )}
        </Card>
      )}

      {/* Section 4: Operational Efficiency */}
      {ops && (
        <div className="grid grid-cols-2 gap-2 md:grid-cols-4">
          <Tile label="Avg Response" value={ops.overview.avgResponseMinutes === null ? '—' : formatMinutes(ops.overview.avgResponseMinutes)} />
          <Tile label="Avg Resolution" value={ops.overview.avgResolutionMinutes === null ? '—' : formatMinutes(ops.overview.avgResolutionMinutes)} />
          <Tile label="Assignment Rate" value={ops.overview.assignmentRate === null ? '—' : `${ops.overview.assignmentRate}%`} />
          <Tile label="Reassignment Rate" value={ops.overview.reassignmentRate === null ? '—' : `${ops.overview.reassignmentRate}%`} />
        </div>
      )}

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
              { label: t('Cancelled by student'), value: totals.cancelled - (totals.cancelledByStaff ?? 0) },
              { label: t('Cancelled by supervisor'), value: totals.cancelledByStaff ?? 0 },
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
