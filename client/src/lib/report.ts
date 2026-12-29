import { statusLabel } from '@/components/ui'
import { areasLabel, t } from '@/lib/i18n'
import { SERVICE_TYPE_LABEL, type BlockOverview, type CleaningRequest, type Insights, type OperationsAnalytics, type RequestStatus, type StudentExport } from '@/lib/types'
import { formatFreeTimes, localDate, shortId } from '@/lib/utils'
import { overviewSheets } from '@/lib/reportOverview'
import { downloadXlsx, type AnySheet, type Sheet } from '@/lib/xlsx'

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

const WHO: Record<string, string> = { student: 'Student', cleaner: 'Housekeeper', supervisor: 'Supervisor', superadmin: 'Superadmin' }

export interface ReportInput {
  /** What the file covers: a block name, or "All hostels". */
  scope: string
  insights: Insights
  analytics?: OperationsAnalytics
  requests: CleaningRequest[]
  /** Director only: one row per block, and the all-hostels totals. */
  blocks?: BlockOverview[]
  blockTotals?: Omit<BlockOverview, 'blockId' | 'blockName'>
}

/** Analytical workbook derived from the same backend source as the dashboard. */
export function reportSheets(input: ReportInput): AnySheet[] {
  const { scope, insights, analytics, requests, blocks, blockTotals } = input
  const { totals } = insights
  const from = analytics?.range.from ?? insights.perDay[0]?.date ?? localDate(1 - insights.days)
  const to = analytics?.range.to ?? insights.perDay.at(-1)?.date ?? localDate()
  const cleanedCount = analytics ? analytics.overview.completed : requests.filter((r) => r.status === 'DONE' || r.status === 'UNCONFIRMED').length
  const notCleaned = analytics ? analytics.overview.failed : requests.filter((r) => r.status === 'NOT_DONE' || r.status === 'REPORTED_UNCLEANED').length
  const summary: Sheet = {
    name: 'Executive Summary',
    columns: [
      { header: t('Metric'), width: 40 },
      { header: t('Value'), width: 24 },
    ],
    rows: [
      [t('Covers'), scope],
      [t('From'), from],
      [t('To'), to],
      [t('Total Requests'), analytics?.overview.totalRequests ?? totals.requests],
      [t('Completed'), cleanedCount],
      [t('Pending'), analytics?.overview.pending ?? 0],
      [t('In Progress'), analytics?.overview.inProgress ?? 0],
      [t('Unassigned'), analytics?.overview.unassigned ?? 0],
      [t('Cancelled'), analytics?.overview.cancelled ?? totals.cancelled],
      [t('Not cleaned / Failed'), notCleaned],
      // The first is the Overview's number; the second leaves out open and cancelled requests.
      [t('Cleaned % of all requests'), totals.requests ? Math.round((cleanedCount / totals.requests) * 100) : null],
      [t('Cleaned % of finished requests'), cleanedCount + notCleaned ? Math.round((cleanedCount / (cleanedCount + notCleaned)) * 100) : null],
      [t('Assignment Rate (%)'), analytics?.overview.assignmentRate ?? null],
      [t('Reassignment Rate (%)'), analytics?.overview.reassignmentRate ?? null],
      [t('Average Response Time (min)'), analytics?.overview.avgResponseMinutes ?? insights.minutesToAssign.average],
      [t('Median Response Time (min)'), analytics?.overview.medianResponseMinutes ?? insights.minutesToAssign.median],
      [t('Average Resolution Time (min)'), analytics?.overview.avgResolutionMinutes ?? null],
      // How each finished request ended, in full. The Overview groups these.
      [t('Cleaned and confirmed'), totals.done],
      [t('Closed without confirming'), totals.unconfirmed],
      [t('Could not be done'), totals.couldNotComplete],
      [t('Closed unhandled'), totals.expired],
      [t('Cancelled by student'), totals.cancelled - (totals.cancelledByStaff ?? 0)],
      [t('Cancelled by supervisor'), totals.cancelledByStaff ?? 0],
    ],
  }

  const [overview, chartData] = overviewSheets(input, {
    from,
    to,
    total: analytics?.overview.totalRequests ?? totals.requests,
    cleaned: cleanedCount,
    notCleaned,
    cancelled: analytics?.overview.cancelled ?? totals.cancelled,
  })
  const sheets: AnySheet[] = [overview, summary]

  if (analytics) {
    sheets.push({
      name: 'Room Analytics',
      filter: true,
      columns: [
        { header: 'Block', width: 10 },
        { header: 'Room No.', width: 14 },
        { header: 'Total Requests', width: 15 },
        { header: 'Completed', width: 12 },
        { header: 'Pending', width: 12 },
        { header: 'Cancelled', width: 12 },
        { header: 'Failed', width: 10 },
        { header: 'Repeated', width: 12 },
        { header: 'Avg Completion (min)', width: 20 },
        { header: 'Completion Rate (%)', width: 19 },
      ],
      rows: analytics.byRoom.map((r) => [
        r.blockName,
        r.roomNumber,
        r.total,
        r.completed,
        r.pending,
        r.cancelled,
        r.failed,
        r.repeated,
        r.avgCompletionMinutes,
        r.completionRate,
      ]),
    })

    sheets.push({
      name: 'Worker Analytics',
      filter: true,
      columns: [
        { header: 'Worker', width: 24 },
        { header: 'Employee ID', width: 14 },
        { header: 'Assigned', width: 12 },
        { header: 'Completed', width: 12 },
        { header: 'Pending', width: 12 },
        { header: 'Cancelled', width: 12 },
        { header: 'Reassigned Out', width: 15 },
        { header: 'Reassigned In', width: 14 },
        { header: 'Avg Completion (min)', width: 20 },
        { header: 'Completion Rate (%)', width: 19 },
        { header: 'Workload (%)', width: 14 },
      ],
      rows: analytics.byWorker.map((w) => [
        w.workerName,
        w.workerEmpId ?? '',
        w.assigned,
        w.completed,
        w.pending,
        w.cancelled,
        w.reassignedOut,
        w.reassignedIn,
        w.avgCompletionMinutes,
        w.completionRate,
        w.workloadPct,
      ]),
    })
  }
  if (blocks) {
    type Row = Omit<BlockOverview, 'blockId' | 'blockName'>
    const row = (name: string, b: Row) => [
      name,
      b.requests,
      b.done,
      b.failed,
      b.open,
      b.requests ? Math.round((b.done / b.requests) * 100) : null,
      b.doneRate,
      b.avgAssignMinutes,
      b.medianAssignMinutes,
      b.slowestAssignMinutes,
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
        { header: t('Cleaned % of all requests'), width: 14, wrap: true },
        { header: t('Cleaned % of finished requests'), width: 14, wrap: true },
        { header: t('Supervisor: average minutes to assign'), width: 18, wrap: true },
        { header: t('Supervisor: typical minutes to assign (median)'), width: 18, wrap: true },
        { header: t('Supervisor: slowest assign (minutes)'), width: 18, wrap: true },
        { header: t('Supervisors'), width: 12 },
        { header: t('Waiting for approval'), width: 14 },
      ],
      rows: [...blocks.map((b) => row(b.blockName, b)), ...(blockTotals ? [row(t('All hostels'), blockTotals)] : [])],
    })
  }

  const multiBlock = !!blocks || new Set(requests.map((r) => r.blockId)).size > 1
  sheets.push({
    name: 'Request Records',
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
      r.closeReason ? t(r.closeReason) : '',
      r.note,
      r.feedbackCount || null,
      `#${shortId(r.id)}`,
    ]),
  })

  if (analytics) {
    sheets.push({
      name: 'Category Analytics',
      filter: true,
      columns: [
        { header: 'Category', width: 24 },
        { header: 'Requests', width: 14 },
        { header: 'Percentage (%)', width: 16 },
      ],
      rows: analytics.categories.map((c) => [c.category, c.count, c.percentage]),
    })

    sheets.push({
      name: 'Time Analytics',
      filter: true,
      columns: [
        { header: 'Date', width: 14 },
        { header: 'Requests', width: 12 },
        { header: 'Completed', width: 12 },
      ],
      rows: analytics.time.perDay.map((d) => [d.date, d.requests, d.completed]),
    })

    sheets.push({
      name: 'Busy Hours',
      columns: [
        { header: 'Hour', width: 16 },
        { header: 'Requests', width: 12 },
      ],
      rows: insights.byHour.map((n, h) => [`${String(h).padStart(2, '0')}:00-${String(h).padStart(2, '0')}:59`, n]),
    })

    if (analytics.bottlenecks.length) {
      sheets.push({
        name: 'Things to Check',
        columns: [
          { header: 'What', width: 48 },
          { header: 'Why it matters', width: 64, wrap: true },
        ],
        rows: analytics.bottlenecks.map((b) => [b.title, b.detail]),
      })
    }

    sheets.push({
      name: 'Assignment History',
      filter: true,
      columns: [
        { header: 'Request ID', width: 14 },
        { header: 'Room', width: 14 },
        { header: 'Worker', width: 22 },
        { header: 'Employee ID', width: 14 },
        { header: 'Assigned At', width: 20 },
        { header: 'Ended At', width: 20 },
        { header: 'Status', width: 14 },
      ],
      rows: analytics.assignmentHistory.map((h) => [
        `#${shortId(h.requestId)}`,
        h.roomLabel,
        h.workerName,
        h.workerEmpId ?? '',
        new Date(h.assignedAt),
        h.endedAt ? new Date(h.endedAt) : null,
        h.status,
      ]),
    })
  }
  return [...sheets, chartData]
}

const TURNED_OFF = 'Turned off students'

/** Students in the shape the import takes. Turned off ones are apart, as importing a student turns their account on. */
function studentSheets(students: StudentExport[]): Sheet[] {
  const sorted = [...students].sort(
    (a, b) => (a.blockName ?? '').localeCompare(b.blockName ?? '') || (a.roomNumber ?? '').localeCompare(b.roomNumber ?? '', undefined, { numeric: true }) || a.name.localeCompare(b.name),
  )
  const list = (name: string, isActive: boolean): Sheet => ({
    name,
    filter: true,
    columns: [
      { header: 'Reg No', width: 15 },
      { header: 'Email', width: 38 },
      { header: 'Name', width: 28 },
      { header: 'Block', width: 12 },
      { header: 'Room', width: 12 },
    ],
    rows: sorted.filter((s) => s.isActive === isActive).map((s) => [s.regNo, s.email, s.name, s.blockName, s.roomNumber]),
  })
  const off = students.some((s) => !s.isActive) ? [list(TURNED_OFF, false)] : []
  return [list('Students', true), ...off]
}

export function downloadStudents(students: StudentExport[], scope: string) {
  downloadXlsx(`CleanVIT-students${scope && `-${scope.replace(/[^\w-]+/g, '-')}`}-${localDate()}.xlsx`, studentSheets(students))
}

/** The Overview still comes first, then the students. */
function withStudents(input: ReportInput, students: StudentExport[]): AnySheet[] {
  const [overview, ...rest] = reportSheets(input)
  return [overview!, ...studentSheets(students), ...rest]
}

/** The whole year in one file: every student, then the usual report. */
export function downloadYear(input: ReportInput, students: StudentExport[]) {
  downloadXlsx(`CleanVIT-year-until-${localDate()}.xlsx`, withStudents(input, students))
}

export function downloadReport(input: ReportInput) {
  const sheets = reportSheets(input)
  // Name the file after the range it really covers (the dashboard's, when it has one).
  const from = input.analytics?.range.from ?? input.insights.perDay[0]?.date ?? localDate()
  const to = input.analytics?.range.to ?? input.insights.perDay.at(-1)?.date ?? localDate()
  const safe = input.scope.replace(/[^\w-]+/g, '-').replace(/^-+|-+$/g, '') || 'CleanVIT'
  downloadXlsx(from === to ? `CleanVIT-${safe}-${from}.xlsx` : `CleanVIT-${safe}-${from}-to-${to}.xlsx`, sheets)
}
