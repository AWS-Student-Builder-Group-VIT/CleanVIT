// Shapes shared with the backend. Keep in sync with the API list in the plan.

export type Role = 'student' | 'supervisor'

/**
 * PENDING → ASSIGNED → DONE is the normal path. The backend can also close a request as
 * CANCELLED (student, while pending), NOT_DONE (supervisor: could not complete) or
 * UNCONFIRMED (auto-closed when the student never confirmed).
 */
export type RequestStatus = 'PENDING' | 'ASSIGNED' | 'DONE' | 'CANCELLED' | 'NOT_DONE' | 'UNCONFIRMED'

/** The three supervisor tabs. "DONE" lists every closed request. */
export type TabStatus = 'PENDING' | 'ASSIGNED' | 'DONE'

export const isOpen = (s: RequestStatus) => s === 'PENDING' || s === 'ASSIGNED'
export const tabOf = (s: RequestStatus): TabStatus => (isOpen(s) ? (s as TabStatus) : 'DONE')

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
}

export interface Supervisor {
  id: string
  username: string
  name: string
  blockId: string
}

export type Session =
  | { token: string; role: 'student'; user: Student }
  | { token: string; role: 'supervisor'; user: Supervisor }

/** When the student is free for cleaning. `date` is YYYY-MM-DD (local), times are 24-hour HH:MM. */
export interface FreeTime {
  date: string
  from: string
  to: string
}

export interface CleaningRequest {
  id: string
  studentId: string
  /** The backend does not send names; the UI falls back to the room number. */
  studentName: string | null
  blockId: string
  roomNo: string
  areas: string[]
  note: string
  /** When the student is free: usually one slot today and one tomorrow. Empty means "anytime". */
  freeTimes: FreeTime[]
  status: RequestStatus
  createdAt: string
  assignedAt: string | null
  /** When it was closed (confirmed clean, cancelled, could not complete...). */
  doneAt: string | null
  /** Supervisor's reason when it could not be completed. */
  closeReason: string | null
  feedbackCount: number
  /** Student's 1-5 stars after confirming, and issue codes (see RATING_ISSUES). */
  rating: number | null
  ratingIssues: string[]
}

/** What a student can say went wrong. The server stores these codes. */
export const RATING_ISSUES = ['LATE', 'MISSED_AREAS', 'WASHROOM', 'STILL_DIRTY', 'BEHAVIOUR', 'OTHER'] as const
export type RatingIssue = (typeof RATING_ISSUES)[number]
export const RATING_ISSUE_LABEL: Record<RatingIssue, string> = {
  LATE: 'Came late',
  MISSED_AREAS: 'Some areas missed',
  WASHROOM: 'Washroom not cleaned well',
  STILL_DIRTY: 'Still dirty',
  BEHAVIOUR: 'Behaviour',
  OTHER: 'Something else',
}
export const RATING_WINDOW_DAYS = 7

export interface RatingInput {
  rating: number
  issues: RatingIssue[]
}

/** Block numbers for the supervisor Stats page (see the server's /supervisor/insights). */
export interface Insights {
  days: number
  totals: { requests: number; done: number; unconfirmed: number; couldNotComplete: number; expired: number; cancelled: number; open: number }
  minutesToAssign: { average: number | null; median: number | null }
  hoursToDone: { average: number | null }
  rating: { count: number; average: number | null; distribution: number[]; issues: { issue: string; count: number }[] }
  perDay: { date: string; requests: number; done: number }[]
  byHour: number[]
}

export interface Feedback {
  id: string
  requestId: string
  authorRole: Role
  authorName: string | null
  message: string
  createdAt: string
}

export interface NewRequestInput {
  areas: string[]
  note: string
  /** One slot per day (today, tomorrow). Empty means "anytime". */
  freeTimes: FreeTime[]
}
