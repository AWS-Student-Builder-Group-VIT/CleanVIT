// Shapes shared with the backend. Keep in sync with the API list in the plan.

export type Role = 'student' | 'supervisor'

export type RequestStatus = 'PENDING' | 'ASSIGNED' | 'DONE'

export interface Block {
  id: string
  name: string
}

export interface Student {
  id: string
  name: string
  email: string
  blockId: string | null
  roomNo: string | null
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
  id: number
  studentId: string
  studentName: string
  blockId: string
  roomNo: string
  areas: string[]
  note: string
  /** null means "anytime". */
  freeTime: FreeTime | null
  status: RequestStatus
  createdAt: string
  assignedAt: string | null
  doneAt: string | null
  feedbackCount: number
}

export interface Feedback {
  id: string
  requestId: number
  authorRole: Role
  authorName: string
  message: string
  createdAt: string
}

export interface NewRequestInput {
  areas: string[]
  note: string
  freeTime: FreeTime | null
}
