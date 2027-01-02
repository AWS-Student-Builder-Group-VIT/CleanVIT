// Shapes shared with the backend. Keep in sync with the API list in the plan.

export type Role = 'student' | 'cleaner' | 'supervisor' | 'superadmin'

export type ServiceType = 'ROOM_CLEANING' | 'DUSTBIN_CLEANING' | 'CORRIDOR_CLEANING'

export const SERVICE_TYPE_LABEL: Record<ServiceType, string> = {
  ROOM_CLEANING: 'Room Cleaning',
  DUSTBIN_CLEANING: 'Dustbin Cleaning',
  CORRIDOR_CLEANING: 'Corridor Cleaning',
}

/**
 * PENDING → ASSIGNED → CLEANING_PENDING → DONE is the normal path.
 */
export type RequestStatus =
  | 'PENDING'
  | 'ASSIGNED'
  | 'CLEANING_PENDING'
  | 'DONE'
  | 'REPORTED_UNCLEANED'
  | 'CANCELLED'
  | 'NOT_DONE'
  | 'UNCONFIRMED'

/** The four supervisor tabs. "DONE" lists every closed request that wasn't cancelled. */
export type TabStatus = 'PENDING' | 'ASSIGNED' | 'DONE' | 'CANCELLED'

export const isOpen = (s: RequestStatus) =>
  s === 'PENDING' || s === 'ASSIGNED' || s === 'CLEANING_PENDING'
/** Cleaned, whether or not the student confirmed it: the same rule as the Superadmin's numbers and Excel. */
export const isCleaned = (s: RequestStatus) => s === 'DONE' || s === 'UNCONFIRMED'
export const tabOf = (s: RequestStatus): TabStatus =>
  s === 'PENDING' ? 'PENDING' : s === 'ASSIGNED' || s === 'CLEANING_PENDING' ? 'ASSIGNED' : s === 'CANCELLED' ? 'CANCELLED' : 'DONE'

export type ProfileStatus = 'VERIFIED' | 'PENDING_APPROVAL' | 'REJECTED'

export interface Block {
  id: string
  name: string
}

export interface Student {
  id: string
  name: string
  /** Not returned by the real backend's /me. */
  email: string | null
  blockId: string | null
  roomNo: string | null
  /** Room approval. The mock always verifies; the backend may wait for an admin. */
  profileStatus: ProfileStatus | null
  regNo?: string | null
  roomId?: string | null
  /** The room's saved floor. Missing from an older server. */
  floor?: number | null
  /** False: ask the student to check the details the hostel list gave them. */
  detailsConfirmed?: boolean
}

export interface StaffUser {
  id: string
  username: string
  name: string
  blockId: string | null
  blocks?: Block[]
  /** False: signs in with Google only. Missing from an older server. */
  hasPassword?: boolean
}

export type Supervisor = StaffUser

export type Session =
  | { token: string; role: 'student'; user: Student }
  | { token: string; role: 'cleaner'; user: StaffUser }
  | { token: string; role: 'supervisor'; user: Supervisor }
  | { token: string; role: 'superadmin'; user: StaffUser }

/** When the student is free for cleaning. `date` is YYYY-MM-DD (local), times are 24-hour HH:MM. */
export interface FreeTime {
  date: string
  from: string
  to: string
}

export interface CleaningRequest {
  id: string
  /** Empty for requests from before the last year-end. */
  studentId: string | null
  /** The backend does not send names; the UI falls back to the room number. */
  studentName: string | null
  blockId: string
  /** Sent with report rows, so an all-blocks Excel can say which block. */
  blockName?: string
  roomNo: string
  serviceType?: ServiceType
  floor?: number
  slotDate?: string | null
  slotStart?: string | null
  slotEnd?: string | null
  /** The backup slot (a later day), kept until today's cleaning is confirmed. */
  backupSlotDate?: string | null
  backupSlotStart?: string | null
  backupSlotEnd?: string | null
  /** Set once the student has been asked "was your room cleaned?" for today's slot. */
  doneCheckAt?: string | null
  areas: string[]
  note: string
  /** When the student is free: usually one slot today and one tomorrow. Empty means "anytime". */
  freeTimes: FreeTime[]
  status: RequestStatus
  createdAt: string
  assignedAt: string | null
  assignedCleanerId?: string | null
  assignedCleanerName?: string | null
  /** The housekeeper the supervisor sent: name and employee ID. */
  workerName?: string | null
  workerEmpId?: string | null
  completedByRole?: Role | null
  completedAt?: string | null
  parentRequestId?: string | null
  /** When it was closed (confirmed clean, cancelled, could not complete...). */
  doneAt: string | null
  /** Supervisor's reason when it could not be completed. */
  closeReason: string | null
  feedbackCount: number
  /** Staff view: the student left a message that reads as unhappy. */
  badFeedback?: boolean
  /** Staff view: room cleanings this room has used this year (null for corridor requests). */
  roomUsage?: RoomUsage | null
  /** Staff view: the floors its slot is shared with, and how many bookings a slot takes there. */
  floorGroup?: FloorGroup | null
}

/** Pages of 100, counted from 1. */
export interface FindRequests {
  page: number
  date?: string
  room?: string
}

export interface FloorGroup {
  minFloor: number
  maxFloor: number
  maxCapacity: number
}

/** Block numbers for the supervisor Stats page (see the server's /supervisor/insights). */
export interface Insights {
  days: number
  totals: { requests: number; done: number; unconfirmed: number; couldNotComplete: number; expired: number; cancelled: number; cancelledByStaff?: number; open: number }
  minutesToAssign: { average: number | null; median: number | null }
  hoursToDone: { average: number | null }
  perDay: { date: string; requests: number; done: number }[]
  byHour: number[]
}

/** A good or bad student message, for the supervisor's Feedback tab. */
export interface FeedbackReview {
  id: string
  requestId: string
  roomNo: string | null
  message: string
  sentiment: 'good' | 'bad'
  createdAt: string
}

export interface Feedback {
  id: string
  requestId: string
  authorId?: string
  authorRole: Role
  authorName: string | null
  message: string
  /** Decided automatically; only filled in for supervisor-side viewers. */
  sentiment?: 'good' | 'bad' | null
  createdAt: string
}

export type AlertKind =
  | 'assigned'
  | 'reassigned'
  | 'moved'
  | 'done'
  | 'cancelled'
  | 'missed'
  | 'not-done'
  | 'auto-closed'
  | 'message'
  | 'room-changed'
  | 'details-changed'

/** One line on the student's Alerts tab. */
export interface StudentAlert {
  id: string
  kind: AlertKind
  at: string
  /** The request it is about; null for account changes. */
  requestId: string | null
  /** The supervisor's words, or why the app cancelled it. */
  text: string | null
  /** For 'moved': the new slot. */
  slotDate: string | null
  slotStart: string | null
}

/** A housekeeper the supervisor sends (they have no app account). */
export interface Worker {
  /** Set when they were picked from the cleaning staff list. */
  id?: string
  name: string
  empId: string
}

export interface NewRequestInput {
  serviceType?: ServiceType
  floor?: number
  slotDate?: string
  slotStart?: string
  slotEnd?: string
  backupSlotDate?: string
  backupSlotStart?: string
  backupSlotEnd?: string
  areas: string[]
  note: string
  /** One slot per day (today, tomorrow). Empty means "anytime". */
  freeTimes: FreeTime[]
  parentRequestId?: string
}

export interface SlotAvailabilityItem {
  id: string
  label: string
  startTime: string
  endTime: string
  occupied: number
  maxCapacity: number
  available: number
  isFull: boolean
}

export interface SlotAvailabilityResponse {
  floor: number
  floorGroupName: string
  maxCapacity: number
  slots: SlotAvailabilityItem[]
}

export interface CleanerWorkload {
  id: string
  name: string
  username: string | null
  blockId: string | null
  activeCount: number
  /** The floors they usually work on. Missing from an older server. */
  minFloor?: number | null
  maxFloor?: number | null
  /** Already has a room in the slot asked about. */
  busy?: boolean
}

export interface FloorGroupConfig {
  id: string
  blockId: string
  name: string
  minFloor: number
  maxFloor: number
  maxCapacity: number
  isActive: boolean
}

export interface TimeSlotConfig {
  id: string
  label: string
  startTime: string
  endTime: string
  durationMinutes: number
  isActive: boolean
  sortOrder: number
}

export interface ManagedUser {
  id: string
  role: Role
  name: string
  username: string | null
  blockId: string | null
  blockName: string | null
  isActive: boolean
  mustChangePassword: boolean
  createdAt: string
}

export interface SuperadminAnalytics {
  totalRequests: number
  pendingRequests: number
  completedRequests: number
  reportedUncleaned: number
  activeCleaners: number
  activeSupervisors: number
}

export interface AuditLogItem {
  id: string
  actorId: string | null
  actorName?: string | null
  /** The person or block it was done to, if known. */
  targetName?: string | null
  /** Rows or rooms it covered, for imports and new rooms. */
  count?: number | null
  action: string
  target: string | null
  at: string
}

export type ActivityKind = 'blocks' | 'students' | 'supervisors' | 'staff'

export interface ActivityQuery {
  q?: string
  kind?: ActivityKind
  /** Id of the last entry already shown: the next ones are older. */
  before?: string
}

export interface ActivityPage {
  items: AuditLogItem[]
  /** Whether there are older ones. Missing from a server too old to search or page. */
  more?: boolean
}

/** Report and stats period: today, or the last 7 or 30 days (India time). */
/** The dates a report covers: the last `days` days, or `from`..`to` (YYYY-MM-DD, both included). */
export type ReportRange = { days: number } | { from: string; to: string }

/** One hostel block on the Superadmin's overview (see the server's /director/overview). */
export interface BlockOverview {
  blockId: string
  blockName: string
  requests: number
  done: number
  open: number
  failed: number
  /** Cleaned as a % of finished requests; null when none finished. */
  doneRate: number | null
  avgAssignMinutes: number | null
  /** Typical (median) and slowest wait from request to housekeeper assigned. */
  medianAssignMinutes: number | null
  slowestAssignMinutes: number | null
  supervisors: number
  cleaners: number
  pendingApprovals: number
}

export interface DirectorOverview {
  days: number
  totals: Omit<BlockOverview, 'blockId' | 'blockName'>
  blocks: BlockOverview[]
}

/** A new student waiting for their room to be approved. */
export interface PendingProfile {
  userId: string
  studentName: string
  blockName: string
  roomNumber: string
  updatedAt: string
}

/** A student asking to move rooms. */
export interface RoomChange {
  id: string
  userId: string
  studentName: string
  toBlock: string
  toRoom: string
  createdAt: string
}

/** Someone on the cleaning staff list. */
export interface StaffMember {
  id: string
  name: string
  empId: string | null
  /** Null: every block. */
  blockId: string | null
  blockName: string | null
  /** The floors they usually work on, if set. Missing from an older server. */
  minFloor?: number | null
  maxFloor?: number | null
  isActive: boolean
}

export interface StaffInput {
  name?: string
  empId?: string
  blockId?: string | null
  /** Null clears them. */
  floors?: { minFloor: number; maxFloor: number } | null
  isActive?: boolean
}

export interface SupervisorAccount {
  id: string
  username: string | null
  email?: string | null
  name: string
  blockId: string | null
  blockName: string | null
  blocks?: Block[]
  isActive: boolean
  mustChangePassword: boolean
  /** Null: never. Missing: the server is too old to say. */
  lastLoginAt?: string | null
}

export interface StudentAccount {
  id: string
  name: string
  email: string | null
  regNo: string | null
  blockId: string | null
  blockName: string | null
  roomId: string | null
  roomNumber: string | null
  isActive: boolean
  createdAt: string
}

/** One student in the Excel of the year. */
export type StudentExport = Pick<StudentAccount, 'name' | 'email' | 'regNo' | 'blockName' | 'roomNumber' | 'isActive'>

/** What ending the year removes, or removed. */
export interface YearEnd {
  students: number
  openRequests: number
  requests: number
  /** When the first of those requests was made. */
  since: string | null
}

/** A block on the Campus setup page, with what is in it. */
export interface CampusBlock extends Block {
  closedAt: string | null
  /** What its own supervisor signs in with from the block's button. */
  supervisorUsername?: string | null
  rooms: number
  /** Rooms with no bed count yet, so no limit. */
  roomsWithoutBeds: number
  /** Rooms with more students than beds. */
  overfullRooms: number
  students: number
  supervisors: number
  openRequests: number
  /** Deleting it removes it for good; otherwise it is closed and its history kept. */
  neverUsed: boolean
}

export interface Campus {
  blocks: CampusBlock[]
  studentsWithoutRoom: number
}

export interface CampusRoom {
  id: string
  number: string
  floor: number
  /** AC, non-AC or whatever the hostel calls it. Null until someone fills it in. */
  type?: string | null
  /** Null until someone fills it in. */
  beds: number | null
  students: number
  /** Has a student or past requests, so it can't be deleted. */
  used: boolean
}

/** How many students can book the same time on these floors. */
export interface SlotLimit extends FloorGroup {
  name: string
}

/** Anything left out stays as it is. */
export interface RoomLayout {
  numbers: string[]
  floor?: number
  beds?: number
  type?: string
  /** Also add the rooms the block does not have yet. */
  addRooms: boolean
}

export interface NewBlock {
  name: string
  /** `groundIs1`: 101 is on the ground floor, 201 on the first. */
  floors?: { first: number; last: number; roomsPerFloor: number; groundIs1?: boolean }
  supervisorId?: string
}

export interface RoomImportRow {
  block: string
  number: string
  beds?: string
  floor?: string
  type?: string
}

/** What an import did, or would do. `row` counts from 1 in the rows that were sent. */
export interface ImportSummary {
  created: number
  updated: number
  /** Already saved just like this. */
  unchanged: number
  failed: { row: number; reason: string }[]
}

export interface StaffImportRow {
  name: string
  empId: string
  block: string
  /** "2 to 4" */
  floors?: string
}

export interface SupervisorImportRow {
  name: string
  username: string
  email: string
  /** "MH J, MH K" */
  blocks: string
}

/** A new supervisor's first password. The server gives it out only once. */
export interface NewPassword {
  name: string
  username: string
  password: string
}

/** Deleting someone with history only turns their account off. */
export type RemoveOutcome = 'deleted' | 'turned_off'

export interface ImportResult {
  created: number
  updated: number
  skipped: number
}

export interface StudentImportRow {
  regNo: string
  email: string
  name: string
  block: string
  room: string
}


/** A weekly class occurrence parsed from a VIT Vellore VTOP slot code. */
export interface TimetableEntry {
  id: string
  courseCode: string
  courseTitle: string
  classType: string | null
  slotCode: string
  dayOfWeek: number
  dayLabel: string
  startMinute: number
  endMinute: number
  venue: string | null
}

/** Writable fields for a student-managed weekly class slot. */
export interface TimetableEntryInput {
  courseCode: string
  courseTitle: string
  classType: string | null
  slotCode: string
  dayOfWeek: number
  startMinute: number
  endMinute: number
  venue: string | null
}

/** The authenticated student's currently imported VTOP timetable. */
export interface StudentTimetable {
  id: string
  semester: string | null
  source: string
  importedAt: string
  courseCount: number
  sessionCount: number
  entries: TimetableEntry[]
}

export interface RoomAnalyticsItem {
  roomKey: string
  blockName: string
  roomNumber: string
  total: number
  completed: number
  pending: number
  cancelled: number
  failed: number
  repeated: number
  avgCompletionMinutes: number | null
  completionRate: number | null
}

export interface WorkerAnalyticsItem {
  workerKey: string
  workerName: string
  workerEmpId: string | null
  assigned: number
  completed: number
  pending: number
  cancelled: number
  failed: number
  reassignedOut: number
  reassignedIn: number
  avgCompletionMinutes: number | null
  completionRate: number | null
  workloadPct: number
}

export interface BottleneckAlert {
  kind: string
  severity: 'info' | 'warning'
  title: string
  detail: string
}

export interface OperationsAnalytics {
  range: { from: string; to: string; days: number }
  overview: {
    totalRequests: number
    completed: number
    pending: number
    inProgress: number
    unassigned: number
    cancelled: number
    failed: number
    eligible: number
    completionRate: number | null
    assignmentRate: number | null
    reassignmentRate: number | null
    avgResponseMinutes: number | null
    medianResponseMinutes: number | null
    avgResolutionMinutes: number | null
  }
  roomsSummary: {
    totalRoomsRequesting: number
    avgRequestsPerRoom: number
    topCategory: string | null
    byBlock: { blockName: string; count: number; percentage: number }[]
    demandBuckets: { label: string; rooms: number }[]
  }
  workersSummary: {
    totalActiveWorkers: number
    totalAssignments: number
    unassignedCount: number
    overallCompletionRate: number | null
    avgWorkload: number
    highestWorkloadWorker: { name: string; count: number; workloadPct: number } | null
    workersWithPending: number
  }
  categories: { category: string; count: number; percentage: number }[]
  time: {
    perDay: { date: string; requests: number; completed: number }[]
    byHour: number[]
    byWeekday: { day: string; count: number }[]
    heatmap: number[][]
    peakHour: number | null
    avgDailyRequests: number
    avgDailyCompletions: number
  }
  bottlenecks: BottleneckAlert[]
  byRoom: RoomAnalyticsItem[]
  byWorker: WorkerAnalyticsItem[]
  assignmentHistory: {
    id: string
    requestId: string
    roomLabel: string
    workerName: string
    workerEmpId: string | null
    assignedAt: string
    endedAt: string | null
    status: string
  }[]
}

/** Room cleaning is about 3 times a week: 3 x 52 = 156 a year per room (the server sets it). */
export interface RoomUsage {
  year: number
  used: number
  limit: number
}

/** How many people in the student's room have uploaded a timetable, and each uploader's class times. */
export interface RoomTimetable {
  roommates: number
  uploaded: number
  selfUploaded: boolean
  /** One list of class times per person who uploaded (no names). */
  schedules: { dayOfWeek: number; startMinute: number; endMinute: number }[][]
}
