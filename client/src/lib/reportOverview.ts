import { CHART } from '@/components/charts'
import { areasLabel, dateLocale, t } from '@/lib/i18n'
import type { ReportInput } from '@/lib/report'
import { sharePercents } from '@/lib/utils'
import type { DesignedSheet, DesignedRow, Sheet } from '@/lib/xlsx'
import type { Chart } from '@/lib/xlsxCharts'

/** Columns: a margin, then six cards with a thin gap after each. */
const WIDTHS = [2, ...Array.from({ length: 6 }, () => [21, 1.7]).flat()]
const CARD_COLS = [1, 3, 5, 7, 9, 11]
const LAST_COL = WIDTHS.length - 1
const CHART_ROWS = 14
const DATA = 'Overview data'
const TOP = 8

const WHITE = '#ffffff'

/** The first tab: the report at a glance. The numbers are the same ones the other tabs list. */
export function overviewSheets(input: ReportInput, sum: { from: string; to: string; total: number; cleaned: number; notCleaned: number; cancelled: number }): [DesignedSheet, Sheet] {
  const { scope, insights, analytics, blocks } = input
  const { total, cleaned, notCleaned, cancelled } = sum
  const open = Math.max(0, total - cleaned - notCleaned - cancelled)
  const dayFormat = new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'short', timeZone: 'UTC' })
  const day = (iso: string) => dayFormat.format(new Date(`${iso}T00:00:00Z`))
  const full = (iso: string) => new Intl.DateTimeFormat(dateLocale(), { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${iso}T00:00:00Z`))
  // Rounded so that they add up to 100, as on the app's Overview.
  const shares = sharePercents([cleaned, open, notCleaned, cancelled])
  const share = (i: number) => (total ? t('{n}% of all requests', { n: shares[i]! }) : '')

  const typical = analytics?.overview.medianResponseMinutes ?? insights.minutesToAssign.median
  const average = analytics?.overview.avgResponseMinutes ?? insights.minutesToAssign.average
  const time = (m: number | null) => (m === null ? '–' : m < 60 ? t('{n} min', { n: Math.round(m) }) : m < 60 * 48 ? t('{n} h', { n: +(m / 60).toFixed(1) }) : t('{n} days', { n: Math.round(m / 1440) }))
  const cards = [
    { label: t('Requests'), value: total, note: analytics ? analytics.roomsSummary.totalRoomsRequesting === 1 ? t('from 1 room') : t('from {n} rooms', { n: analytics.roomsSummary.totalRoomsRequesting }) : '' },
    { label: t('Cleaned'), value: cleaned, note: share(0), dot: CHART.cleaned },
    { label: t('Still open'), value: open, note: share(1), dot: CHART.open },
    { label: t('Not cleaned'), value: notCleaned, note: share(2), dot: CHART.failed },
    { label: t('Cancelled'), value: cancelled, note: share(3), dot: CHART.cancelled },
    { label: t('Usual wait to assign'), value: time(typical), note: average === null ? '' : t('average {time}', { time: time(average) }) },
  ]

  // The numbers behind the charts, side by side on one hidden sheet.
  const columns: { header: string; values: (string | number)[] }[] = []
  const put = (header: string, values: (string | number)[]) => {
    columns.push({ header, values })
    const col = String.fromCharCode(64 + columns.length)
    return `'${DATA}'!$${col}$2:$${col}$${values.length + 1}`
  }
  type Part = Omit<Chart, 'title' | 'from' | 'to' | 'categories' | 'series'> & { title: string; names: string[]; series: { name: string; values: number[]; color: string; label?: string }[] }
  const chart = ({ names, series, ...rest }: Part, from: [number, number], to: [number, number]): Chart => ({
    ...rest,
    categories: { ref: put(rest.title, names), values: names },
    series: series.map((s) => ({ ...s, ref: put(s.name, s.values) })),
    from,
    to,
  })

  /** How each block's or room's requests ended: the bar is as long as its number of requests. */
  const endings = (rows: { cleaned: number; open: number; failed: number; cancelled: number }[]) => [
    { name: t('Cleaned'), color: CHART.cleaned, label: WHITE, values: rows.map((r) => r.cleaned) },
    { name: t('Still open'), color: CHART.open, label: CHART.ink, values: rows.map((r) => r.open) },
    { name: t('Not cleaned'), color: CHART.failed, label: WHITE, values: rows.map((r) => r.failed) },
    { name: t('Cancelled'), color: CHART.cancelled, label: CHART.ink, values: rows.map((r) => r.cancelled) },
  ]
  const days = analytics ? analytics.time.perDay.map((d) => ({ date: d.date, requests: d.requests, done: d.completed })) : insights.perDay
  // Over three months, single days are too many to read.
  const byMonth = days.length > 92
  const month = new Intl.DateTimeFormat(dateLocale(), { month: 'short', year: '2-digit', timeZone: 'UTC' })
  const months = new Map<string, { date: string; requests: number; done: number }>()
  for (const d of days) {
    const m = months.get(d.date.slice(0, 7)) ?? { date: d.date, requests: 0, done: 0 }
    months.set(d.date.slice(0, 7), { ...m, requests: m.requests + d.requests, done: m.done + d.done })
  }
  const periods = byMonth ? [...months.values()] : days
  const trend: Part = {
    kind: periods.length > 31 ? 'line' : 'columns',
    title: byMonth ? t('Requests per month') : t('Requests per day'),
    names: periods.map((d) => (byMonth ? month.format(new Date(`${d.date}T00:00:00Z`)) : day(d.date))),
    series: [
      { name: t('Requests'), color: CHART.ink, values: periods.map((d) => d.requests), label: periods.length <= 8 ? CHART.ink : undefined },
      { name: t('Cleaned'), color: CHART.cleaned, values: periods.map((d) => d.done), label: periods.length <= 8 ? CHART.cleaned : undefined },
    ],
  }
  const ended = cards.slice(1, 5)
  const endedChart: Part = {
    kind: 'doughnut',
    title: t('How requests ended'),
    names: ended.map((c) => c.label),
    colors: ended.map((c) => c.dot!),
    series: [{ name: t('Requests'), color: CHART.ink, values: [cleaned, open, notCleaned, cancelled] }],
  }

  const halves: Part[] = []
  const busyBlocks = (blocks ?? []).filter((b) => b.requests > 0).sort((a, b) => b.requests - a.requests)
  if (busyBlocks.length) {
    const top = busyBlocks.slice(0, TOP)
    halves.push({
      kind: 'bars',
      stacked: true,
      title: busyBlocks.length > TOP ? t('The {n} busiest blocks', { n: TOP }) : t('Blocks compared'),
      names: top.map((b) => b.blockName),
      series: endings(top.map((b) => ({ cleaned: b.done, open: b.open, failed: b.failed, cancelled: Math.max(0, b.requests - b.done - b.open - b.failed) }))),
    })
  } else if (analytics?.categories.length) {
    const kinds = [...analytics.categories].sort((a, b) => b.count - a.count)
    halves.push({ kind: 'bars', title: t('What students ask for'), names: kinds.map((c) => areasLabel([c.category]) || t(c.category)), series: [{ name: t('Requests'), color: '#c2410c', label: CHART.ink, values: kinds.map((c) => c.count) }] })
  }
  if (insights.byHour.some((n) => n > 0))
    halves.push({
      kind: 'columns',
      title: t('When students ask, by hour'),
      names: insights.byHour.map((_, h) => `${h % 12 || 12} ${h < 12 ? 'am' : 'pm'}`),
      series: [{ name: t('Requests'), color: '#c2410c', values: insights.byHour }],
    })
  const rooms = [...(analytics?.byRoom ?? [])].sort((a, b) => b.total - a.total).slice(0, TOP)
  if (rooms.length)
    halves.push({
      kind: 'bars',
      stacked: true,
      title: t('Rooms with the most requests'),
      names: rooms.map((r) => `${r.blockName} ${r.roomNumber}`),
      series: endings(rooms.map((r) => ({ cleaned: r.completed, open: r.pending, failed: r.failed, cancelled: r.cancelled }))),
    })
  const workers = (analytics?.byWorker ?? []).filter((w) => w.completed > 0).sort((a, b) => b.completed - a.completed).slice(0, TOP)
  if (workers.length)
    halves.push({ kind: 'bars', title: t('Cleanings done by each housekeeper'), names: workers.map((w) => w.workerName), series: [{ name: t('Cleaned'), color: CHART.cleaned, label: CHART.ink, values: workers.map((w) => w.completed) }] })

  const charts: Chart[] = []
  const rows: DesignedRow[] = [
    { height: 10, fill: 'banner' },
    { height: 34, fill: 'banner', cells: { 1: { value: `CleanVIT · ${t('Overview')}`, look: 'title' } } },
    { height: 22, fill: 'banner', cells: { 1: { value: `${scope}  ·  ${sum.from === sum.to ? full(sum.from) : t('{from} to {to}', { from: full(sum.from), to: full(sum.to) })}`, look: 'subtitle' } } },
    { height: 12, fill: 'banner' },
    { height: 16 },
    { height: 26, cells: Object.fromEntries(CARD_COLS.map((c, i) => [c, { value: cards[i]!.label, look: 'cardLabel', dot: cards[i]!.dot }])) },
    { height: 38, cells: Object.fromEntries(CARD_COLS.map((c, i) => [c, { value: cards[i]!.value, look: 'cardValue' }])) },
    { height: 24, cells: Object.fromEntries(CARD_COLS.map((c, i) => [c, { value: cards[i]!.note, look: 'cardNote' }])) },
  ]
  /** A row of charts, each under its own heading and given as [first column, column after its last]. */
  const addCharts = (list: { part: Part; cols: [number, number] }[]) => {
    rows.push({ height: 18 }, { height: 24, cells: Object.fromEntries(list.map(({ part, cols }) => [cols[0], { value: part.title, look: 'heading' }])) })
    const top = rows.length
    for (let i = 0; i < CHART_ROWS; i++) rows.push({ height: 18 })
    for (const { part, cols } of list) charts.push(chart(part, [cols[0], top], [cols[1], rows.length]))
  }
  addCharts(total ? [{ part: trend, cols: [1, 8] }, { part: endedChart, cols: [9, 12] }] : [{ part: trend, cols: [1, 12] }])
  for (let i = 0; i < halves.length; i += 2) addCharts(halves.slice(i, i + 2).map((part, k) => ({ part, cols: k ? [7, 12] : [1, 6] })))
  rows.push({ height: 14 }, { height: 20, cells: { 1: { value: t('The other tabs have every number and request in full.'), look: 'cardNoteOnPage' } } }, { height: 14 })

  const longest = Math.max(...columns.map((c) => c.values.length))
  return [
    { designed: true, name: 'Overview', widths: WIDTHS, lastCol: LAST_COL, rows, charts },
    {
      name: DATA,
      hidden: true,
      columns: columns.map((c) => ({ header: c.header, width: 18 })),
      rows: Array.from({ length: longest }, (_, r) => columns.map((c) => c.values[r])),
    },
  ]
}
