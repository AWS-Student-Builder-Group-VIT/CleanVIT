import { AlertTriangle, FileSpreadsheet } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { isHostel } from '@/lib/blocks'
import { setDirectorBlock } from '@/lib/directorBlock'
import { dateLocale, t } from '@/lib/i18n'
import { REPORT_ROW_LIMIT, useDirectorOverview, useDownloadReport, useInsights, useOperationsAnalytics, useStaffBlock } from '@/lib/queries'
import type { BlockOverview, Insights, OperationsAnalytics } from '@/lib/types'
import { cn, sharePercents } from '@/lib/utils'
import { BlockPicker } from '@/components/BlockPicker'
import { CHART, Donut, Legend, ShareBar, Trend, type Slice, type TrendPoint } from '@/components/charts'
import { RangePicker, defaultRange, toRange, type RangeChoice } from '@/components/RangePicker'
import { Button, Card, ErrorNote, Page, Sheet, Spinner } from '@/components/ui'

const fmtMin = (m: number | null) => (m === null ? '–' : m < 60 ? t('{n} min', { n: Math.round(m) }) : t('{n} h', { n: Math.round(m / 6) / 10 }))

/** Superadmin home: every number for the picked dates, for all hostels or the block picked above. */
export default function Overview() {
  const [choice, setChoice] = useState<RangeChoice>(defaultRange)
  const [excelOpen, setExcelOpen] = useState(false)
  const range = toRange(choice)
  const picked = useStaffBlock()
  const hostel = isHostel(picked) ? picked : undefined
  const blockId = hostel ? undefined : picked
  const overview = useDirectorOverview(range, hostel)
  const insights = useInsights(range)
  const ops = useOperationsAnalytics(range)

  const block = blockId ? overview.data?.blocks.find((b) => b.blockId === blockId) : undefined
  const tot = blockId ? block : overview.data?.totals
  const scope = blockId ? (block?.blockName ?? '') : hostel ? t('All {hostel} blocks', { hostel }) : t('All hostels')
  const error = overview.error ?? insights.error ?? ops.error

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex flex-wrap items-center gap-3 pt-6 md:pt-10">
        <div className="min-w-0 flex-1">
          <h1 className="text-[26px] font-bold tracking-tight md:text-[32px]">{t('Overview')}</h1>
          <p className="text-sm text-muted">{t('How cleaning is going, at a glance.')}</p>
        </div>
        <Button size="sm" variant="secondary" className="w-auto rounded-full" onClick={() => setExcelOpen(true)}>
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
      ) : blockId && overview.data && !block ? (
        <Card className="mt-6 text-center text-muted">{t('No requests in this time yet.')}</Card>
      ) : !tot || !insights.data || !ops.data ? (
        <Spinner />
      ) : tot.requests === 0 ? (
        <Card className="mt-6 text-center text-muted">{t('No requests in this time yet.')}</Card>
      ) : (
        <Body tot={tot} blocks={blockId ? null : (overview.data?.blocks ?? [])} insights={insights.data} ops={ops.data} />
      )}

      <Sheet open={excelOpen} onClose={() => setExcelOpen(false)}>
        <ExcelForm start={choice} scope={scope} blockId={picked} onDone={() => setExcelOpen(false)} />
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

/** Every request is in exactly one of these four, so they always make a whole. */
const statusSlices = (b: Totals): Slice[] => [
  { label: t('Cleaned'), value: b.done, color: CHART.cleaned },
  { label: t('Still open'), value: b.open, color: CHART.open },
  { label: t('Not cleaned'), value: b.failed, color: CHART.failed },
  { label: t('Cancelled'), value: Math.max(0, b.requests - b.done - b.open - b.failed), color: CHART.cancelled },
]

const KINDS: [category: string, color: string][] = [
  ['Room Cleaning', '#f59e0b'],
  ['Dustbin Cleaning', '#2a78d6'],
  ['Corridor Cleaning', '#1baf7a'],
  ['Washroom', '#4a3aa7'],
]

const kindSlices = (ops: OperationsAnalytics): Slice[] => {
  const known = KINDS.map(([category, color]) => ({ label: t(category), value: ops.categories.find((c) => c.category === category)?.count ?? 0, color }))
  const other = ops.categories.filter((c) => !KINDS.some(([k]) => k === c.category)).reduce((n, c) => n + c.count, 0)
  return [...known, { label: t('Other'), value: other, color: CHART.cancelled }].filter((s) => s.value > 0)
}

const timeSlices = (byHour: number[]): Slice[] => {
  const between = (from: number, to: number) => byHour.slice(from, to).reduce((a, b) => a + b, 0)
  return [
    { label: t('Morning'), note: t('5 am to 12 pm'), value: between(5, 12), color: '#fbc8a4' },
    { label: t('Afternoon'), note: t('12 to 5 pm'), value: between(12, 17), color: '#f08a47' },
    { label: t('Evening'), note: t('5 to 9 pm'), value: between(17, 21), color: '#c2410c' },
    { label: t('Night'), note: t('9 pm to 5 am'), value: between(21, 24) + between(0, 5), color: '#6e2408' },
  ]
}

function Body({ tot, blocks, insights, ops }: { tot: Totals; blocks: BlockOverview[] | null; insights: Insights; ops: OperationsAnalytics }) {
  const status = statusSlices(tot)
  const late = ops.bottlenecks.some((b) => b.kind === 'LONG_UNASSIGNED')
  const { unassigned } = ops.overview
  const trend = insights.perDay.length > 1
  return (
    <div className="mt-6 space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="lg:col-span-2">
          <h2 className="text-lg font-bold">{tot.requests === 1 ? t('1 request') : t('{n} requests', { n: tot.requests })}</h2>
          <Donut className="mt-4" slices={status} center={`${sharePercents(status.map((s) => s.value))[0]}%`} centerLabel={t('cleaned')} />
        </Card>
        <div className="grid grid-cols-2 gap-4 lg:grid-cols-1">
          <Tile
            label={t('Waiting for a housekeeper')}
            value={unassigned}
            alert={late ? t('Some have waited over 3 hours') : undefined}
            sub={unassigned ? undefined : t('Nobody is waiting')}
          />
          <Tile label={t('Usual wait to assign')} value={fmtMin(tot.medianAssignMinutes)} sub={t('Half are faster than this')} />
        </div>
      </div>

      {trend && <TrendCard perDay={insights.perDay} />}
      {blocks && <Blocks blocks={blocks} />}

      <div className="grid gap-4 lg:grid-cols-2">
        <Card>
          <h2 className="text-lg font-bold">{t('What students ask for')}</h2>
          <Donut className="mt-4" slices={kindSlices(ops)} />
        </Card>
        <Card>
          <h2 className="text-lg font-bold">{t('When students ask')}</h2>
          <Donut className="mt-4" slices={timeSlices(insights.byHour)} />
        </Card>
      </div>
      <p className="text-sm text-muted">{t('Rooms, housekeepers and hour-by-hour numbers are in the Excel file.')}</p>
    </div>
  )
}

/** Every block as one bar of shares, the least cleaned first. Tap one to see only its numbers. */
function Blocks({ blocks }: { blocks: BlockOverview[] }) {
  const cleaned = (b: BlockOverview) => sharePercents(statusSlices(b).map((s) => s.value))[0]!
  const busy = blocks.filter((b) => b.requests > 0).sort((a, b) => cleaned(a) - cleaned(b) || b.requests - a.requests)
  const quiet = blocks.filter((b) => b.requests === 0)
  const openBlock = (id: string) => {
    setDirectorBlock(id)
    window.scrollTo({ top: 0 })
  }
  return (
    <Card>
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-2">
        <div>
          <h2 className="text-lg font-bold">{t('Blocks compared')}</h2>
          <p className="text-sm text-muted">{t('Least cleaned first. Tap a block to see only its numbers.')}</p>
        </div>
        <Legend slices={statusSlices(busy[0]!)} />
      </div>
      <ul className="mt-3 -mx-2">
        {busy.map((b) => {
          const slices = statusSlices(b)
          const shares = sharePercents(slices.map((s) => s.value))
          return (
            <li key={b.blockId}>
              <button type="button" onClick={() => openBlock(b.blockId)} className="flex w-full items-center gap-3 rounded-xl px-2 py-2 text-left hover:bg-brand-50">
                <span className="w-24 shrink-0 sm:w-32">
                  <span className="block truncate text-sm font-bold">{b.blockName}</span>
                  <span className="block text-xs text-muted">{b.requests === 1 ? t('1 request') : t('{n} requests', { n: b.requests })}</span>
                </span>
                <ShareBar slices={slices} label={slices.map((s, i) => `${s.label} ${shares[i]}%`).join(', ')} />
                <span className="w-11 shrink-0 text-right text-sm font-bold tabular-nums">{shares[0]}%</span>
              </button>
            </li>
          )
        })}
      </ul>
      {quiet.length > 0 && <p className="mt-2 text-sm text-muted">{t('No requests: {blocks}', { blocks: quiet.map((b) => b.blockName).join(', ') })}</p>}
    </Card>
  )
}

/** One point a day, or one a week when there are too many days to read. */
function TrendCard({ perDay }: { perDay: Insights['perDay'] }) {
  const weekly = perDay.length > 62
  const step = weekly ? 7 : 1
  const points: TrendPoint[] = []
  for (let i = 0; i < perDay.length; i += step) {
    const part = perDay.slice(i, i + step)
    const first = dayLabel(part[0]!.date)
    const last = dayLabel(part.at(-1)!.date)
    points.push({
      label: first,
      title: first === last ? first : `${first} – ${last}`,
      requests: part.reduce((n, d) => n + d.requests, 0),
      cleaned: part.reduce((n, d) => n + d.done, 0),
    })
  }
  const title = weekly ? t('Requests per week') : t('Requests per day')
  return (
    <Card>
      <h2 className="text-lg font-bold">{title}</h2>
      <p className="mb-3 text-sm text-muted">{t('By the day the student asked')}</p>
      <Trend points={points} caption={title} />
    </Card>
  )
}

function Tile({ label, value, sub, alert }: { label: string; value: string | number; sub?: string; alert?: string }) {
  return (
    <Card className={cn('flex min-w-0 flex-col justify-center', alert && 'bg-amber-50 ring-amber-200')}>
      <div className="text-sm font-semibold break-words text-muted">{label}</div>
      <div className="mt-1 whitespace-nowrap text-3xl font-extrabold tracking-tight sm:text-4xl">{value}</div>
      {alert ? (
        <div className="mt-2 flex items-start gap-1.5 text-sm font-semibold text-amber-900">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden />
          <span className="min-w-0 break-words">{alert}</span>
        </div>
      ) : (
        sub && <div className="mt-2 text-sm text-muted">{sub}</div>
      )}
    </Card>
  )
}

const dayLabel = (date: string) => new Date(date + 'T12:00:00').toLocaleDateString(dateLocale(), { day: 'numeric', month: 'short' })
