import { AlertTriangle, ArrowDownUp, ChevronRight, FileSpreadsheet, Star } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { setDirectorBlock } from '@/lib/directorBlock'
import { dateLocale, t } from '@/lib/i18n'
import { REPORT_ROW_LIMIT, useDirectorOverview, useDownloadReport, useInsights, useOperationsAnalytics, useStaffBlock } from '@/lib/queries'
import { RATING_ISSUE_LABEL, type BlockOverview, type Insights, type OperationsAnalytics, type RatingIssue } from '@/lib/types'
import { cn } from '@/lib/utils'
import { BlockPicker } from '@/components/BlockPicker'
import { RangePicker, defaultRange, toRange, type RangeChoice } from '@/components/RangePicker'
import { Button, Card, ErrorNote, Page, Sheet, Spinner } from '@/components/ui'

type SortKey = 'blockName' | 'requests' | 'doneRate' | 'avgRating' | 'avgAssignMinutes' | 'avgStudentResponseMinutes' | 'open'

/** A block needs a look when under 70% of finished requests were cleaned, or a student gave 1-2 stars. */
const needsLook = (b: BlockOverview) => (b.doneRate !== null && b.doneRate < 70) || b.lowRatings > 0

const fmtMin = (m: number | null) => (m === null ? '–' : m < 60 ? t('{n} min', { n: Math.round(m) }) : t('{n} h', { n: Math.round(m / 6) / 10 }))

/** Superadmin home: every number for the picked dates, for all hostels or the block picked above. */
export default function Overview() {
  const [choice, setChoice] = useState<RangeChoice>(defaultRange)
  const [excelOpen, setExcelOpen] = useState(false)
  const range = toRange(choice)
  const blockId = useStaffBlock()
  const overview = useDirectorOverview(range)
  const insights = useInsights(range)
  const ops = useOperationsAnalytics(range)

  const block = blockId ? overview.data?.blocks.find((b) => b.blockId === blockId) : undefined
  const tot = blockId ? block : overview.data?.totals
  const scope = blockId ? (block?.blockName ?? '') : t('All hostels')
  const error = overview.error ?? insights.error ?? ops.error

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex flex-wrap items-center gap-3 pt-6 md:pt-10">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('Overview')}</h1>
          <p className="text-sm text-muted">{t('How every hostel is doing.')}</p>
        </div>
        <Button size="sm" variant="secondary" className="w-auto" onClick={() => setExcelOpen(true)}>
          <FileSpreadsheet className="size-4" aria-hidden />
          {t('Download Excel')}
        </Button>
      </header>
      <div className="mt-4">
        <RangePicker value={choice} onChange={setChoice} />
      </div>
      <BlockPicker className="mt-4" />

      {!range ? null : error ? (
        <ErrorNote message={error.message} />
      ) : !tot || !insights.data || !ops.data ? (
        <Spinner />
      ) : tot.requests === 0 ? (
        <Card className="mt-6 text-center text-muted">{t('No requests in this time yet.')}</Card>
      ) : (
        <Body tot={tot} blocks={blockId ? null : (overview.data?.blocks ?? [])} insights={insights.data} ops={ops.data} />
      )}

      <Sheet open={excelOpen} onClose={() => setExcelOpen(false)}>
        <ExcelForm start={choice} scope={scope} blockId={blockId} onDone={() => setExcelOpen(false)} />
      </Sheet>
    </Page>
  )
}

/** Pick the dates for the Excel file. Starts on the dates the page is showing. */
function ExcelForm({ start, scope, blockId, onDone }: { start: RangeChoice; scope: string; blockId?: string; onDone: () => void }) {
  const [choice, setChoice] = useState(start)
  const range = toRange(choice)
  const download = useDownloadReport()
  const go = () =>
    range &&
    download.mutate(
      { range, scope, blockId },
      {
        onSuccess: (count) => {
          if (!count) return void toast.error(t('No requests in these dates, so there is nothing to download.'))
          if (count >= REPORT_ROW_LIMIT) toast.warning(t('The Request Records sheet has only the first {n} requests. Pick fewer days to get them all.', { n: REPORT_ROW_LIMIT }))
          else toast.success(t('Excel report downloaded'))
          onDone()
        },
        onError: (e) => toast.error(e.message),
      },
    )
  return (
    <div>
      <h2 className="text-2xl font-extrabold">{t('Download Excel')}</h2>
      <p className="mb-5 mt-1 text-muted">{t('Pick the dates for {scope}.', { scope })}</p>
      <RangePicker value={choice} onChange={setChoice} />
      <Button size="lg" className="mt-6 h-14" disabled={!range} loading={download.isPending} onClick={go}>
        <FileSpreadsheet className="size-4" aria-hidden />
        {t('Download')}
      </Button>
    </div>
  )
}

type Totals = Omit<BlockOverview, 'blockId' | 'blockName'>

function Body({ tot, blocks, insights, ops }: { tot: Totals; blocks: BlockOverview[] | null; insights: Insights; ops: OperationsAnalytics }) {
  const { totals, rating } = insights
  return (
    <div className="mt-6 space-y-6">
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-5">
        <Tile label={t('Requests')} value={tot.requests} />
        <Tile label={t('Cleaned')} value={tot.doneRate === null ? '–' : `${tot.doneRate}%`} sub={t('{done} of {n} finished', { done: tot.done, n: tot.done + tot.failed })} />
        <Tile label={t('Still open')} value={tot.open} sub={t('{n} with no housekeeper yet', { n: ops.overview.unassigned })} />
        <Tile
          label={t('Average rating')}
          value={tot.avgRating ?? '–'}
          icon={tot.avgRating !== null}
          sub={tot.lowRatings ? t('{n} low (1-2 stars)', { n: tot.lowRatings }) : t('{n} ratings', { n: tot.ratedCount })}
        />
        <Tile label={t('Wait to assign')} value={fmtMin(tot.avgAssignMinutes)} sub={tot.medianAssignMinutes === null ? undefined : t('average · usually {time}', { time: fmtMin(tot.medianAssignMinutes) })} />
      </div>

      {!blocks && (
        <Link to="/admin/requests" className="inline-flex items-center gap-1 text-sm font-semibold text-brand-700 hover:underline">
          {t("See this block's requests")}
          <ChevronRight className="size-4" aria-hidden />
        </Link>
      )}

      {ops.bottlenecks.length > 0 && (
        <Card className="bg-amber-50 ring-amber-200">
          <h2 className="flex items-center gap-2 font-bold text-amber-900">
            <AlertTriangle className="size-4" aria-hidden />
            {t('Needs attention')}
          </h2>
          <ul className="mt-2 space-y-1.5 text-sm text-amber-900">
            {ops.bottlenecks.map((b, i) => (
              <li key={i}>
                <span className="font-semibold">{b.title}</span>: {b.detail}
              </li>
            ))}
          </ul>
        </Card>
      )}

      {blocks && <BlockTable blocks={blocks} />}

      <div className="grid gap-4 lg:grid-cols-2">
        {insights.perDay.length > 1 && <PerDay perDay={insights.perDay} />}
        <Card>
          <h2 className="font-bold">{t('Busy hours')}</h2>
          <p className="text-sm text-muted">{t('When students send requests')}</p>
          <Columns
            className="mt-4"
            bars={insights.byHour.map((n, h) => ({ key: String(h), value: n, label: hourLabel(h), tip: t('{hour}: {n} requests', { hour: hourLabel(h), n }) }))}
            labelEvery={4}
            caption={t('Busy hours')}
          />
        </Card>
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
            ]}
          />
        </Card>
        <Card>
          <h2 className="font-bold">{t('Ratings')}</h2>
          {rating.count === 0 ? (
            <p className="mt-3 text-sm text-muted">{t('No ratings yet.')}</p>
          ) : (
            <>
              <BarList className="mt-3" rows={[5, 4, 3, 2, 1].map((n) => ({ label: t('{n} stars', { n }), value: rating.distribution[n - 1] ?? 0 }))} />
              {rating.issues.length > 0 && (
                <>
                  <h3 className="mt-4 text-sm font-semibold text-muted">{t('What students said could be better')}</h3>
                  <ul className="mt-1 text-sm">
                    {rating.issues.slice(0, 4).map((i) => (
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
        <Card>
          <h2 className="font-bold">{t('Housekeeper workload')}</h2>
          <p className="text-sm text-muted">{t('Times each one was sent, and how many got cleaned')}</p>
          {ops.byWorker.some((w) => w.assigned > 0) ? (
            <BarList
              className="mt-3"
              rows={ops.byWorker
                .filter((w) => w.assigned > 0)
                .slice(0, 8)
                .map((w) => ({ key: w.workerKey, label: t('{name} ({done} cleaned)', { name: w.workerName, done: w.completed }), value: w.assigned }))}
            />
          ) : (
            <p className="mt-3 text-sm text-muted">{t('No housekeepers sent in this time.')}</p>
          )}
        </Card>
        <Card>
          <h2 className="font-bold">{t('What students asked for')}</h2>
          <p className="text-sm text-muted">{t('Requests of each kind')}</p>
          <BarList className="mt-3" rows={ops.categories.map((c) => ({ label: c.category, value: c.count }))} />
        </Card>
      </div>
    </div>
  )
}

/** Every block side by side. Tap one to see only its numbers. */
function BlockTable({ blocks }: { blocks: BlockOverview[] }) {
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'blockName', desc: false })
  const openBlock = (id: string) => {
    setDirectorBlock(id)
    window.scrollTo({ top: 0 })
  }
  const rows = [...(blocks)].sort((a, b) => {
    const x = a[sort.key]
    const y = b[sort.key]
    // Blocks with no number yet go last either way.
    if (x === null) return 1
    if (y === null) return -1
    const cmp = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)
    return sort.desc ? -cmp : cmp
  })
  const sortBy = (key: SortKey) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'blockName' && key !== 'avgAssignMinutes' && key !== 'avgStudentResponseMinutes' }))
  const th = (key: SortKey, label: string, className?: string) => (
    <th scope="col" className={cn('px-3 py-3 font-semibold', className)} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" onClick={() => sortBy(key)} className="inline-flex items-center gap-1 hover:text-ink">
        {label}
        <ArrowDownUp className={cn('size-3', sort.key === key ? 'text-brand-600' : 'opacity-40')} aria-hidden />
      </button>
    </th>
  )

  return (
    <div>
      <Card className="overflow-hidden p-0">
        <div className="overflow-x-auto">
          <table className="w-full min-w-[920px] text-left text-sm">
            <caption className="sr-only">{t('Every hostel block compared')}</caption>
            <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
              <tr>
                {th('blockName', t('Block'), 'pl-5')}
                {th('requests', t('Requests'))}
                {th('doneRate', t('Cleaned'))}
                <th scope="col" className="px-3 py-3 font-semibold">{t('Not cleaned')}</th>
                {th('open', t('Still open'))}
                {th('avgRating', t('Rating'))}
                {th('avgAssignMinutes', t('Wait to assign'))}
                {th('avgStudentResponseMinutes', t('Student reply'))}
                <th scope="col" className="px-3 py-3 pr-5 font-semibold">{t('Staff')}</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((b) => (
                <tr key={b.blockId} onClick={() => openBlock(b.blockId)} className="cursor-pointer border-b border-line/60 last:border-0 hover:bg-brand-50/50">
                  <th scope="row" className="py-3 pl-5 pr-3 font-bold">
                    <button type="button" onClick={(e) => (e.stopPropagation(), openBlock(b.blockId))} className="flex items-center gap-2 whitespace-nowrap text-left hover:text-brand-700">
                      {b.blockName}
                      {needsLook(b) && (
                        <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                          <AlertTriangle className="size-3" aria-hidden />
                          {t('Check')}
                        </span>
                      )}
                    </button>
                  </th>
                  <td className="px-3 py-3 tabular-nums">{b.requests}</td>
                  <td className="px-3 py-3">
                    {b.doneRate === null ? (
                      <span className="text-muted">–</span>
                    ) : (
                      <div className="flex items-center gap-2" title={t('{done} of {n} finished', { done: b.done, n: b.done + b.failed })}>
                        <div className="h-2 w-20 overflow-hidden rounded-full bg-sand" aria-hidden>
                          <div className="h-full rounded-full bg-brand-500" style={{ width: `${b.doneRate}%` }} />
                        </div>
                        <span className="tabular-nums font-semibold">{b.doneRate}%</span>
                      </div>
                    )}
                  </td>
                  <td className="px-3 py-3 tabular-nums">{b.failed}</td>
                  <td className="px-3 py-3 tabular-nums">{b.open}</td>
                  <td className="px-3 py-3 tabular-nums">
                    {b.avgRating === null ? (
                      <span className="text-muted">–</span>
                    ) : (
                      <span className="inline-flex items-center gap-1">
                        <Star className="size-3.5 fill-brand-500 text-brand-500" aria-hidden />
                        {b.avgRating}
                        {b.lowRatings > 0 && <span className="text-xs text-muted">({t('{n} low', { n: b.lowRatings })})</span>}
                      </span>
                    )}
                  </td>
                  <td className="px-3 py-3 tabular-nums">{fmtMin(b.avgAssignMinutes)}</td>
                  <td className="px-3 py-3 tabular-nums">{fmtMin(b.avgStudentResponseMinutes)}</td>
                  <td className="px-3 py-3 pr-5 text-muted">
                    {t('{s} sup', { s: b.supervisors })}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Card>
      <p className="mt-3 text-xs text-muted">
        {t('Cleaned = rooms cleaned out of requests that finished (cleaned, or closed without cleaning). "Check" marks a block under 70% or with a 1-2 star rating.')}
      </p>
    </div>
  )
}

/** One bar a day, or one a week when there are too many days to read. */
function PerDay({ perDay }: { perDay: Insights['perDay'] }) {
  const weekly = perDay.length > 62
  const step = weekly ? 7 : 1
  const bars = []
  for (let i = 0; i < perDay.length; i += step) {
    const part = perDay.slice(i, i + step)
    const first = part[0]!.date
    const last = part.at(-1)!.date
    const n = part.reduce((sum, d) => sum + d.requests, 0)
    const done = part.reduce((sum, d) => sum + d.done, 0)
    const day = first === last ? dayLabel(first) : `${dayLabel(first)} – ${dayLabel(last)}`
    bars.push({ key: first, value: n, label: dayLabel(first), tip: t('{day}: {n} requests, {done} cleaned', { day, n, done }) })
  }
  const title = weekly ? t('Requests per week') : t('Requests per day')
  return (
    <Card>
      <h2 className="font-bold">{title}</h2>
      <p className="text-sm text-muted">{t('By the day the student asked')}</p>
      <Columns className="mt-4" bars={bars} labelEvery={Math.max(1, Math.ceil(bars.length / 6))} caption={title} />
    </Card>
  )
}

function Tile({ label, value, sub, icon }: { label: string; value: string | number; sub?: string; icon?: boolean }) {
  return (
    <div className="rounded-3xl bg-white p-4 ring-1 ring-line">
      <div className="flex items-center gap-1 text-2xl font-extrabold tabular-nums">
        {icon && <Star className="size-5 fill-brand-500 text-brand-500" aria-hidden />}
        {value}
      </div>
      <div className="text-sm font-semibold text-muted">{label}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  )
}

/** Horizontal bars with the label and number in text ink beside each bar. */
function BarList({ rows, className }: { rows: { key?: string; label: string; value: number }[]; className?: string }) {
  const max = Math.max(1, ...rows.map((r) => r.value))
  return (
    <ul className={cn('space-y-2', className)}>
      {rows.map((r) => (
        <li key={r.key ?? r.label} className="text-sm">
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

const dayLabel = (date: string) => new Date(date + 'T12:00:00').toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })

function hourLabel(h: number) {
  const d = new Date(2026, 0, 1, h)
  return d.toLocaleTimeString(dateLocale(), { hour: 'numeric' })
}
