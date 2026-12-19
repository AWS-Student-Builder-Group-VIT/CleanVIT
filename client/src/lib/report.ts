import { statusLabel } from '@/components/ui'
import { areasLabel, t } from '@/lib/i18n'
import { RATING_ISSUE_LABEL, SERVICE_TYPE_LABEL, type BlockOverview, type CleaningRequest, type Insights, type RatingIssue, type ReportDays, type RequestStatus } from '@/lib/types'
import { formatFreeTimes, localDate, shortId } from '@/lib/utils'
import { downloadXlsx, type Sheet } from '@/lib/xlsx'

const issueText = (codes: string[]) => codes.map((c) => t(RATING_ISSUE_LABEL[c as RatingIssue] ?? c)).join(', ')
const minutesBetween = (a: string, b: string | null) => (b ? Math.round((Date.parse(b) - Date.parse(a)) / 60000) : null)

/** The plain answer a warden looks for first: was the room cleaned? */
const CLEANED: Record<RequestStatus, string> = {
  DONE: 'Yes',
  UNCONFIRMED: 'Yes (student did not confirm)',
  NOT_DONE: 'No',
  REPORTED_UNCLEANED: 'No (student reported)',
  CANCELLED: 'Cancelled',
  PENDING: 'Not yet',
  ASSIGNED: 'Not yet',
  CLEANING_PENDING: 'Not yet',
}

const WHO: Record<string, string> = { student: 'Student', cleaner: 'Housekeeper', supervisor: 'Supervisor', superadmin: 'MH Director' }

export interface ReportInput {
  /** What the file covers: a block name, or "All hostels". */
  scope: string
  days: ReportDays
  insights: Insights
  requests: CleaningRequest[]
  /** Director only: one row per block, and the all-hostels totals. */
  blocks?: BlockOverview[]
  blockTotals?: Omit<BlockOverview, 'blockId' | 'blockName'>
}

/** Summary, (Director) a block-by-block sheet, and one row per request. */
export function reportSheets({ scope, insights, requests, blocks, blockTotals }: ReportInput): Sheet[] {
  const { totals, rating } = insights
  const closed = totals.requests - totals.open
  const from = insights.perDay[0]?.date ?? localDate(1 - insights.days)
  const to = insights.perDay.at(-1)?.date ?? localDate()
  const cleanedCount = requests.filter((r) => r.status === 'DONE' || r.status === 'UNCONFIRMED').length
  const notCleaned = requests.filter((r) => r.status === 'NOT_DONE' || r.status === 'REPORTED_UNCLEANED').length
  const summary: Sheet = {
    name: t('Summary'),
    columns: [
      { header: t('What'), width: 36 },
      { header: t('Value'), width: 24 },
    ],
    rows: [
      [t('Covers'), scope],
      [t('From'), from],
      [t('To'), to],
      [t('Requests'), totals.requests],
      [t('Rooms cleaned'), cleanedCount],
      [t('Rooms not cleaned'), notCleaned],
      [t('Still open'), totals.open],
      [t('Cleaned and confirmed'), totals.done],
      [t('Closed without confirming'), totals.unconfirmed],
      [t('Could not be done'), totals.couldNotComplete],
      [t('Closed unhandled'), totals.expired],
      [t('Cancelled by student'), totals.cancelled],
      [t('Cleaned (% of closed)'), closed ? Math.round((totals.done / closed) * 100) : null],
      [t('Typical wait to assign (minutes, median)'), insights.minutesToAssign.median],
      [t('Average wait to assign (minutes)'), insights.minutesToAssign.average],
      [t('Average rating'), rating.average],
      [t('Ratings'), rating.count],
      ...[5, 4, 3, 2, 1].map((n) => [t('{n} stars', { n }), rating.distribution[n - 1] ?? 0]),
      ...rating.issues.map((i) => [t(RATING_ISSUE_LABEL[i.issue as RatingIssue] ?? i.issue), i.count]),
    ],
  }

  const sheets: Sheet[] = [summary]
  if (blocks) {
    type Row = Omit<BlockOverview, 'blockId' | 'blockName'>
    const row = (name: string, b: Row) => [
      name,
      b.requests,
      b.done,
      b.failed,
      b.open,
      b.doneRate,
      b.avgAssignMinutes,
      b.medianAssignMinutes,
      b.slowestAssignMinutes,
      b.avgStudentResponseMinutes,
      b.studentConfirmed,
      b.noStudentReply,
      b.avgRating,
      b.lowRatings,
      b.supervisors,
      b.pendingApprovals,
    ]
    sheets.push({
      name: t('Hostels compared'),
      filter: true,
      columns: [
        { header: t('Block'), width: 12 },
        { header: t('Requests'), width: 11 },
        { header: t('Cleaned'), width: 10 },
        { header: t('Not cleaned'), width: 12 },
        { header: t('Still open'), width: 11 },
        { header: t('Cleaned %'), width: 11 },
        { header: t('Supervisor: average minutes to assign'), width: 18, wrap: true },
        { header: t('Supervisor: typical minutes to assign (median)'), width: 18, wrap: true },
        { header: t('Supervisor: slowest assign (minutes)'), width: 18, wrap: true },
        { header: t('Students: average minutes to confirm'), width: 18, wrap: true },
        { header: t('Confirmed by student'), width: 14, wrap: true },
        { header: t('Student never replied'), width: 14, wrap: true },
        { header: t('Average rating'), width: 14 },
        { header: t('Low ratings (1-2 stars)'), width: 14 },
        { header: t('Supervisors'), width: 12 },
        { header: t('Waiting for approval'), width: 14 },
      ],
      rows: [...blocks.map((b) => row(b.blockName, b)), ...(blockTotals ? [row(t('All hostels'), blockTotals)] : [])],
    })
  }

  const multiBlock = !!blocks || new Set(requests.map((r) => r.blockId)).size > 1
  sheets.push({
    name: t('Requests'),
    filter: true,
    columns: [
      { header: t('Date'), width: 11 },
      ...(multiBlock ? [{ header: t('Block'), width: 10 }] : []),
      { header: t('Room'), width: 9 },
      { header: t('Floor'), width: 7 },
      { header: t('Student'), width: 22 },
      { header: t('Service'), width: 17 },
      { header: t('What to clean'), width: 26, wrap: true },
      { header: t('Cleaning completed'), width: 18 },
      { header: t('Status'), width: 16 },
      { header: t('Completed by'), width: 13 },
      { header: t('Housekeeper'), width: 20 },
      { header: t('Employee ID'), width: 13 },
      { header: t('Slot / free times'), width: 26, wrap: true },
      { header: t('Made at'), width: 19 },
      { header: t('Assigned at'), width: 19 },
      { header: t('Closed at'), width: 19 },
      { header: t('Minutes to assign'), width: 12 },
      { header: t('Minutes for student to confirm'), width: 14, wrap: true },
      { header: t('Stars'), width: 8 },
      { header: t('What could be better?'), width: 28, wrap: true },
      { header: t("Why it couldn't be cleaned"), width: 28, wrap: true },
      { header: t("Student's note"), width: 28, wrap: true },
      { header: t('Messages'), width: 10 },
      { header: t('Request'), width: 11 },
    ],
    rows: requests.map((r) => [
      localDate(0, new Date(r.createdAt)),
      ...(multiBlock ? [r.blockName ?? r.blockId] : []),
      r.roomNo,
      r.floor ?? null,
      r.studentName ?? '',
      t(SERVICE_TYPE_LABEL[r.serviceType ?? 'ROOM_CLEANING']),
      areasLabel(r.areas),
      t(CLEANED[r.status]),
      t(statusLabel[r.status]),
      r.completedByRole ? t(WHO[r.completedByRole] ?? r.completedByRole) : '',
      r.workerName ?? '',
      r.workerEmpId ?? '',
      r.slotStart && r.slotEnd ? `${r.slotDate ?? ''} ${r.slotStart}-${r.slotEnd}`.trim() : formatFreeTimes(r.freeTimes),
      new Date(r.createdAt),
      r.assignedAt ? new Date(r.assignedAt) : null,
      r.doneAt ? new Date(r.doneAt) : null,
      minutesBetween(r.createdAt, r.assignedAt),
      r.completedByRole === 'student' && r.assignedAt && r.completedAt ? minutesBetween(r.assignedAt, r.completedAt) : null,
      r.rating,
      issueText(r.ratingIssues),
      r.closeReason ? t(r.closeReason) : '',
      r.note,
      r.feedbackCount || null,
      `#${shortId(r.id)}`,
    ]),
  })
  return sheets
}

export function downloadReport(input: ReportInput) {
  const sheets = reportSheets(input)
  const from = input.insights.perDay[0]?.date ?? localDate()
  const to = input.insights.perDay.at(-1)?.date ?? localDate()
  const safe = input.scope.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'CleanVIT'
  downloadXlsx(from === to ? `CleanVIT-${safe}-${from}.xlsx` : `CleanVIT-${safe}-${from}-to-${to}.xlsx`, sheets)
}
