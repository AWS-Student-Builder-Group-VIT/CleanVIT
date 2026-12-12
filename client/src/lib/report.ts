import { statusLabel } from '@/components/ui'
import { areasLabel, t } from '@/lib/i18n'
import { RATING_ISSUE_LABEL, type CleaningRequest, type Insights, type RatingIssue } from '@/lib/types'
import { formatFreeTimes, localDate, shortId } from '@/lib/utils'
import { downloadXlsx, type Sheet } from '@/lib/xlsx'

const issueText = (codes: string[]) => codes.map((c) => t(RATING_ISSUE_LABEL[c as RatingIssue] ?? c)).join(', ')
const minutesBetween = (a: string, b: string | null) => (b ? Math.round((Date.parse(b) - Date.parse(a)) / 60000) : null)

/** Two sheets: the block's numbers for the period, and one row per request. */
export function reportSheets(block: string, insights: Insights, requests: CleaningRequest[]): Sheet[] {
  const { totals, rating } = insights
  const closed = totals.requests - totals.open
  const from = insights.perDay[0]?.date ?? localDate(1 - insights.days)
  const to = insights.perDay.at(-1)?.date ?? localDate()
  const summary: Sheet = {
    name: t('Summary'),
    columns: [
      { header: t('What'), width: 36 },
      { header: t('Value'), width: 24 },
    ],
    rows: [
      [t('Block'), block],
      [t('From'), from],
      [t('To'), to],
      [t('Requests'), totals.requests],
      [t('Cleaned and confirmed'), totals.done],
      [t('Closed without confirming'), totals.unconfirmed],
      [t('Could not be done'), totals.couldNotComplete],
      [t('Closed unhandled'), totals.expired],
      [t('Cancelled by student'), totals.cancelled],
      [t('Still open'), totals.open],
      [t('Cleaned (% of closed)'), closed ? Math.round((totals.done / closed) * 100) : null],
      [t('Typical wait to assign (minutes, median)'), insights.minutesToAssign.median],
      [t('Average wait to assign (minutes)'), insights.minutesToAssign.average],
      [t('Average rating'), rating.average],
      [t('Ratings'), rating.count],
      ...[5, 4, 3, 2, 1].map((n) => [t('{n} stars', { n }), rating.distribution[n - 1] ?? 0]),
      ...rating.issues.map((i) => [t(RATING_ISSUE_LABEL[i.issue as RatingIssue] ?? i.issue), i.count]),
    ],
  }
  const list: Sheet = {
    name: t('Requests'),
    filter: true,
    columns: [
      { header: t('Request'), width: 11 },
      { header: t('Made at'), width: 19 },
      { header: t('Room'), width: 8 },
      { header: t('Student'), width: 22 },
      { header: t('What to clean'), width: 28, wrap: true },
      { header: t('Free times'), width: 30, wrap: true },
      { header: t('Status'), width: 16 },
      { header: t('Assigned at'), width: 19 },
      { header: t('Closed at'), width: 19 },
      { header: t('Minutes to assign'), width: 12 },
      { header: t('Stars'), width: 8 },
      { header: t('What could be better?'), width: 30, wrap: true },
      { header: t("Why it couldn't be cleaned"), width: 30, wrap: true },
      { header: t("Student's note"), width: 30, wrap: true },
      { header: t('Messages'), width: 10 },
    ],
    rows: requests.map((r) => [
      `#${shortId(r.id)}`,
      new Date(r.createdAt),
      r.roomNo,
      r.studentName ?? '',
      areasLabel(r.areas),
      formatFreeTimes(r.freeTimes),
      t(statusLabel[r.status]),
      r.assignedAt ? new Date(r.assignedAt) : null,
      r.doneAt ? new Date(r.doneAt) : null,
      minutesBetween(r.createdAt, r.assignedAt),
      r.rating,
      issueText(r.ratingIssues),
      r.closeReason ? t(r.closeReason) : '',
      r.note,
      r.feedbackCount || null,
    ]),
  }
  return [summary, list]
}

export function downloadReport(block: string, insights: Insights, requests: CleaningRequest[]) {
  const sheets = reportSheets(block, insights, requests)
  const from = insights.perDay[0]?.date ?? ''
  const to = insights.perDay.at(-1)?.date ?? ''
  const safe = block.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'block'
  downloadXlsx(`CleanVIT-${safe}-${from}-to-${to}.xlsx`, sheets)
}
