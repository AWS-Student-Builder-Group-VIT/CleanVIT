import { blockLabel, floorName, isHostel } from '@/lib/blocks'
import type {
  Block,
  Campus,
  RemoveOutcome,
  CleanerWorkload,
  DirectorOverview,
  ImportResult,
  Worker,
  StudentAccount,
  ImportSummary,
  SupervisorAccount,
  CleaningRequest,
  Feedback,
  StudentAlert,
  FloorGroup,
  RoomTimetable,
  FreeTime,
  Insights,
  ManagedUser,
  NewRequestInput,
  OperationsAnalytics,
  ReportRange,
  RequestStatus,
  Role,
  ServiceType,
  Session,
  SlotAvailabilityResponse,
  Student,
  StudentTimetable,
  TimetableEntryInput,
  StaffMember,
  SuperadminAnalytics,
  TimeSlotConfig,
  RoomUsage,
  FeedbackReview,
} from '@/lib/types'
import { t } from '@/lib/i18n'
import { ApiError, type Api } from './types'

// Talks to Sohum's Fastify backend (/server in the repo). Shapes follow server/openapi.json.
//
// Web sign-in uses the backend's httpOnly session cookie, so every call sends
// `credentials: 'include'` and the "token" the app stores is just a marker.
// The backend must list this app's origin in CORS_ORIGINS.

/** The server address from VITE_API_URL. It must be a web address (https://…) or a path on
 *  this site (/api). Anything else, such as a Windows folder path that a shell slipped in at
 *  build time, would break every request, so it falls back to /api. */
export function apiBase(raw = import.meta.env.VITE_API_URL as string | undefined): string {
  const value = (raw ?? '').trim().replace(/\/$/, '')
  if (/^https?:\/\//i.test(value) || value.startsWith('/')) return value
  if (value) console.warn(`VITE_API_URL "${value}" is not a web address or path; using /api`)
  return '/api'
}

const BASE = apiBase()
const COOKIE_TOKEN = 'cookie'

// ---------- backend shapes ----------

type ApiStatus =
  | 'PENDING'
  | 'ASSIGNED'
  | 'CLEANING_PENDING'
  | 'CLEANING_DONE'
  | 'REPORTED_UNCLEANED'
  | 'CANCELLED'
  | 'COULD_NOT_COMPLETE'
  | 'UNCONFIRMED'

interface ApiMe {
  id: string
  role: 'STUDENT' | 'CLEANER' | 'SUPERVISOR' | 'ADMIN' | 'SUPERADMIN'
  name: string
  mustChangePassword: boolean
  /** Missing from an older server. */
  hasPassword?: boolean
  block: { id: string; name: string } | null
  blocks?: { id: string; name: string }[]
  profile: { roomId: string; blockId: string; blockName: string; roomNumber: string; floor?: number; status: Student['profileStatus']; confirmed?: boolean; regNo?: string | null } | null
}

interface ApiStaffLogin {
  user: { id: string; role: ApiMe['role']; name: string; mustChangePassword: boolean; blockId: string | null }
}

interface ApiRequest {
  id: string
  blockId?: string | null
  roomId: string | null
  createdById: string | null
  serviceType?: ServiceType
  floor?: number
  floorGroup?: FloorGroup | null
  slotDate?: string | null
  slotStart?: string | null
  slotEnd?: string | null
  backupSlotDate?: string | null
  backupSlotStart?: string | null
  backupSlotEnd?: string | null
  doneCheckAt?: string | null
  status: ApiStatus
  preferredTime: string | null
  note: string | null
  assignedNote: string | null
  assignedCleanerId?: string | null
  assignedCleanerName?: string | null
  workerName?: string | null
  workerEmpId?: string | null
  completedByRole?: ApiMe['role'] | null
  completedAt?: string | null
  parentRequestId?: string | null
  closeReason: string | null
  createdAt: string
  assignedAt: string | null
  closedAt: string | null
  roomNumber?: string | null
  feedbackCount?: number
  badFeedback?: boolean
  roomUsage?: RoomUsage | null
}

interface ApiFeedback {
  id: string
  requestId: string
  authorId: string
  authorRole: ApiMe['role']
  body: string
  sentiment?: 'GOOD' | 'BAD' | null
  createdAt: string
}

type Page<T> = { items: T[] }

// ---------- fetch ----------

/** Friendlier words for the backend's error codes. */
const MESSAGES: Record<string, string> = {
  PROFILE_NOT_VERIFIED: 'Your room is waiting for the hostel office to approve it. You can request cleaning once it is approved.',
  PROFILE_LOCKED: 'Your room is already approved. Ask the hostel office to change it.',
  ROOM_CHANGE_PENDING: 'You already asked to change rooms. Wait for the hostel office to approve it.',
  ACCOUNT_DISABLED: 'This account has been turned off. Contact the hostel office.',
  INVALID_ROLE: 'Google sign-in is only for students. Supervisors use their username.',
  UNAUTHORIZED: 'Your session has ended. Sign in again.',
  USE_STAFF_LOGIN: 'This is not a Superadmin account. Use the block supervisor sign-in.',
  USE_DIRECTOR_LOGIN: 'This is a Superadmin account. Use the Superadmin sign-in.',
  USERNAME_EXISTS: 'That username is already taken.',
  ALREADY_DECIDED: 'Someone has already decided this one.',
  BLOCK_NOT_FOUND: 'That block does not exist or is closed.',
  ROOM_NOT_FOUND: 'That room does not exist in this block. Add the room first.',
  BLOCK_EXISTS: 'A block with this name already exists.',
  BLOCK_EXISTS_CLOSED: 'A closed block has this name. Reopen it instead.',
  BLOCK_CLOSED: 'This block is closed.',
  REGNO_EXISTS: 'Another student already has this registration number.',
  EMAIL_EXISTS: 'Someone already has this email.',
  INVALID_TRANSITION: 'Someone already changed this request. Look at it again.',
  RATE_LIMITED: 'Too many tries. Wait a minute and try again.',
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? 'GET'
  let res: Response
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'include',
      // Fastify rejects an empty JSON body, so POSTs always send at least {}.
      ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body ?? {}) }),
    })
  } catch {
    throw new ApiError("Can't reach the server. Check your internet and try again.", 0, 'NETWORK')
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) {
    const code: string | undefined = data?.error?.code
    const message = (code && MESSAGES[code]) || data?.error?.message || (res.status === 429 ? 'Too many tries. Wait a minute and try again.' : 'Something went wrong. Try again.')
    throw new ApiError(message, res.status, code)
  }
  return data as T
}

// ---------- mapping ----------

const STATUS: Record<ApiStatus, RequestStatus> = {
  PENDING: 'PENDING',
  ASSIGNED: 'ASSIGNED',
  CLEANING_PENDING: 'CLEANING_PENDING',
  CLEANING_DONE: 'DONE',
  REPORTED_UNCLEANED: 'REPORTED_UNCLEANED',
  CANCELLED: 'CANCELLED',
  COULD_NOT_COMPLETE: 'NOT_DONE',
  UNCONFIRMED: 'UNCONFIRMED',
}

const ROLE_MAP: Record<ApiMe['role'], Role> = {
  STUDENT: 'student',
  CLEANER: 'cleaner',
  SUPERVISOR: 'supervisor',
  ADMIN: 'superadmin',
  SUPERADMIN: 'superadmin',
}

// The backend has no "areas" field and stores one preferred start time. The app keeps the rest
// in a readable first line of the note:
//   "Cleaning: Full room, Washroom (Wing A) | free until 16:00 | then 2026-12-13 10:00-12:00"
// preferredTime is the first slot's start; "free until" is its end; "then" is the next day's slot.
const AREAS_PREFIX = 'Cleaning: '
const UNTIL = 'free until '
const THEN = 'then '
const SEP = ' | '
const NOTE_MAX = 300

function encodeNote({ areas, note, freeTimes }: NewRequestInput) {
  const [first, ...more] = freeTimes
  const parts = [`${AREAS_PREFIX}${areas.join(', ')}`]
  if (first) parts.push(`${UNTIL}${first.to}`)
  for (const f of more) parts.push(`${THEN}${f.date} ${f.from}-${f.to}`)
  const head = parts.join(SEP)
  const body = note.trim()
  return (body ? `${head}\n${body}` : head).slice(0, NOTE_MAX)
}

function decodeNote(raw: string | null): { areas: string[]; note: string; until: string | null; more: FreeTime[] } {
  const text = raw ?? ''
  if (!text.startsWith(AREAS_PREFIX)) return { areas: [], note: text, until: null, more: [] }
  const [head, ...rest] = text.split('\n')
  const [areaPart, ...tags] = head.slice(AREAS_PREFIX.length).split(SEP)
  let until: string | null = null
  const more: FreeTime[] = []
  for (const tag of tags) {
    if (tag.startsWith(UNTIL)) until = tag.slice(UNTIL.length).trim() || null
    const m = tag.startsWith(THEN) && /^(\d{4}-\d{2}-\d{2}) (\d{2}:\d{2})-(\d{2}:\d{2})$/.exec(tag.slice(THEN.length).trim())
    if (m) more.push({ date: m[1], from: m[2], to: m[3] })
  }
  return { areas: areaPart.split(',').map((a) => a.trim()).filter(Boolean), note: rest.join('\n'), until, more }
}

const pad = (n: number) => String(n).padStart(2, '0')

function toFreeTime(preferredTime: string | null, until: string | null): FreeTime | null {
  if (!preferredTime) return null
  const d = new Date(preferredTime)
  const from = `${pad(d.getHours())}:${pad(d.getMinutes())}`
  const end = new Date(d.getTime() + 2 * 3600_000) // slots are 2 hours when the note has no end time
  const to = until ?? (end.getDate() === d.getDate() ? `${pad(end.getHours())}:${pad(end.getMinutes())}` : '23:59')
  return { date: `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`, from, to }
}

// Who is signed in, so request rows can carry block, room and name the backend leaves out.
let current: Session | null = null

/** The Superadmin's block filter: one block, every MH or LH block, or nothing for all of them. */
const scopeOf = (picked?: string): Record<string, string> => (isHostel(picked) ? { hostel: picked } : picked ? { blockId: picked } : {})
/** `days=7` or `from=...&to=...`, plus the block or hostel when one is picked. */
const rangeQs = (range: ReportRange, picked?: string) =>
  new URLSearchParams({ ...('from' in range ? { from: range.from, to: range.to } : { days: String(range.days) }), ...scopeOf(picked) }).toString()
const blockQs = (blockId: string | undefined, sep: '?' | '&') => (blockId ? `${sep}blockId=${encodeURIComponent(blockId)}` : '')

/** A booked slot as a free time; the server sends the date as midnight UTC. */
const slotTime = (date: string | null | undefined, from: string | null | undefined, to: string | null | undefined): FreeTime | null =>
  date && from && to ? { date: date.slice(0, 10), from, to } : null

/** Someone on the staff list goes by id; anyone else by name and employee ID. */
const workerBody = (w: Worker) => (w.id ? { cleanerId: w.id } : { workerName: w.name.trim(), workerEmpId: w.empId.trim() })

function toRequest(r: ApiRequest): CleaningRequest {
  const { areas, note, until, more } = decodeNote(r.note)
  const first = toFreeTime(r.preferredTime, until)
  // Booked slots are the truth (they change when a request moves to its backup slot).
  const slot = slotTime(r.slotDate, r.slotStart, r.slotEnd)
  const backup = slotTime(r.backupSlotDate, r.backupSlotStart, r.backupSlotEnd)
  const student = current?.role === 'student' ? current.user : null
  return {
    id: r.id,
    studentId: r.createdById,
    studentName: student?.name ?? null,
    blockId: r.blockId ?? current?.user.blockId ?? '',
    roomNo: r.roomNumber ?? (r.serviceType === 'CORRIDOR_CLEANING' ? floorName(r.floor ?? 1) : student?.roomNo ?? ''),
    serviceType: r.serviceType ?? 'ROOM_CLEANING',
    floor: r.floor ?? 1,
    slotDate: r.slotDate ?? null,
    slotStart: r.slotStart ?? null,
    slotEnd: r.slotEnd ?? null,
    backupSlotDate: backup?.date ?? null,
    backupSlotStart: backup?.from ?? null,
    backupSlotEnd: backup?.to ?? null,
    doneCheckAt: r.doneCheckAt ?? null,
    areas,
    note,
    freeTimes: slot ? [slot, ...(backup ? [backup] : [])] : first ? [first, ...more] : more,
    status: STATUS[r.status],
    createdAt: r.createdAt,
    assignedAt: r.assignedAt,
    assignedCleanerId: r.assignedCleanerId ?? null,
    assignedCleanerName: r.assignedCleanerName ?? null,
    workerName: r.workerName ?? null,
    workerEmpId: r.workerEmpId ?? null,
    completedByRole: r.completedByRole ? ROLE_MAP[r.completedByRole] : null,
    completedAt: r.completedAt ?? null,
    parentRequestId: r.parentRequestId ?? null,
    doneAt: r.closedAt,
    closeReason: r.closeReason,
    feedbackCount: r.feedbackCount ?? 0,
    badFeedback: r.badFeedback ?? false,
    roomUsage: r.roomUsage ?? null,
    floorGroup: r.floorGroup ?? null,
  }
}

function toSession(me: ApiMe): Session {
  if (me.mustChangePassword) {
    throw new ApiError('This account still has its temporary password. Ask the hostel office to set a new one.', 403, 'MUST_CHANGE_PASSWORD')
  }
  if (me.role === 'STUDENT') {
    return {
      token: COOKIE_TOKEN,
      role: 'student',
      user: {
        id: me.id,
        name: me.name,
        email: null,
        blockId: me.profile?.blockId ?? null,
        roomNo: me.profile?.roomNumber ?? null,
        profileStatus: me.profile?.status ?? null,
        regNo: me.profile?.regNo ?? null,
        roomId: me.profile?.roomId ?? null,
        floor: me.profile?.floor ?? null,
        detailsConfirmed: me.profile?.confirmed,
      },
    }
  }
  if (me.role === 'CLEANER') {
    return { token: COOKIE_TOKEN, role: 'cleaner', user: { id: me.id, username: '', name: me.name, blockId: me.block?.id ?? null } }
  }
  if (me.role === 'SUPERVISOR') {
    const blocks = (me.blocks && me.blocks.length > 0 ? me.blocks : me.block ? [me.block] : []).map((b) => ({ id: b.id, name: blockLabel(b.name) }))
    return {
      token: COOKIE_TOKEN,
      role: 'supervisor',
      user: { id: me.id, username: '', name: me.name, blockId: blocks[0]?.id ?? null, blocks, hasPassword: me.hasPassword },
    }
  }
  if (me.role === 'SUPERADMIN' || me.role === 'ADMIN') {
    return { token: COOKIE_TOKEN, role: 'superadmin', user: { id: me.id, username: '', name: me.name, blockId: null } }
  }
  throw new ApiError('This account cannot access this portal.', 403, 'INVALID_ROLE')
}

async function loadSession() {
  current = toSession(await call<ApiMe>('/me'))
  return current
}

/** Right after a successful sign-in, a 401 from /me means the browser didn't keep the sign-in cookie. */
async function loadSessionAfterLogin() {
  try {
    return await loadSession()
  } catch (err) {
    if ((err as ApiError).status === 401) {
      throw new ApiError(
        "You signed in, but your browser didn't keep the sign-in. Allow cookies for this site (iPhone: Settings → Safari → turn off Block All Cookies), then try again.",
        401,
        'COOKIE_BLOCKED',
      )
    }
    throw err
  }
}

const toFeedback = (f: ApiFeedback): Feedback => ({
  id: f.id,
  requestId: f.requestId,
  authorId: f.authorId,
  authorRole: f.authorRole === 'STUDENT' ? 'student' : 'supervisor',
  authorName: null,
  message: f.body,
  sentiment: f.sentiment === 'GOOD' ? 'good' : f.sentiment === 'BAD' ? 'bad' : null,
  createdAt: f.createdAt,
})

/** Checking has its own address, so a server that doesn't know it refuses instead of saving. */
const sendRows = <T extends ImportSummary>(what: string, rows: object[], check?: object) =>
  call<T>(`/superadmin/${what}/import${check ? '/check' : ''}`, { method: 'POST', body: { rows, ...check } })

const DEV_LOGIN = import.meta.env.VITE_DEV_LOGIN === 'true'

// ---------- API ----------

/**
 * The sign-out still on its way to the server, if any. The server ends whichever account the browser's
 * cookie belongs to, so a new sign-in has to wait for it: otherwise the new account is signed out instead.
 */
let leaving: Promise<unknown> = Promise.resolve()
/** Longest a sign-out waits for its clean-up, so a bad connection can't hold up the next sign-in. */
const CLEAN_UP_MS = 3000

export const httpApi: Api = {
  mode: 'http',

  async ownGoogle() {
    return (await call<{ email: string | null }>('/auth/google/link')).email
  },

  async linkGoogle(_token, credential, password) {
    return (await call<{ email: string }>('/auth/google/link', { method: 'POST', body: { idToken: credential, password } })).email
  },

  async loginGoogle(credential) {
    await leaving
    // An email only works against a local backend with DEV_LOGIN_ENABLED=true (seeded students).
    if (credential.includes('@')) {
      if (!DEV_LOGIN) throw new ApiError('Use the Google button to sign in.', 400)
      await call('/dev/login', { method: 'POST', body: { email: credential.trim().toLowerCase() } })
    } else {
      await call('/auth/google', { method: 'POST', body: { idToken: credential, client: 'web' } })
    }
    return loadSessionAfterLogin()
  },

  async loginSupervisor(username, password, portal) {
    await leaving
    let res: ApiStaffLogin
    try {
      res = await call<ApiStaffLogin>('/auth/staff/login', { method: 'POST', body: { username: username.trim(), password, portal } })
    } catch (err) {
      // The server says "Invalid username or password" (also while an account is briefly locked).
      if ((err as ApiError).status === 401) throw new ApiError('Wrong username or password. Usernames are case-sensitive, e.g. supA.', 401, 'BAD_LOGIN')
      throw err
    }
    // A new account (or one the Director reset) must set its own password before anything else.
    // The server already signed it in, but only to change the password.
    if (res.user.mustChangePassword) throw new ApiError('Set a new password to finish signing in.', 403, 'MUST_CHANGE_PASSWORD')
    // The login reply has only one block and no names. A supervisor can have two, so ask for the full account.
    return loadSessionAfterLogin()
  },

  async changePassword(currentPassword, newPassword, token) {
    try {
      await call('/auth/change-password', { method: 'POST', body: { currentPassword, newPassword } })
    } catch (err) {
      // The server answers a wrong password and an ended session the same way, so ask if we are still signed in.
      if (token && (err as ApiError).status === 401) {
        await call('/me')
        throw new ApiError('Current password is incorrect', 400)
      }
      if ((err as ApiError).status === 401) throw new ApiError('Your sign-in expired. Go back and sign in again with the temporary password.', 401)
      throw err
    }
  },

  getSession: () => loadSession(),

  async logout(_token, cleanUp) {
    current = null
    leaving = Promise.race([cleanUp, new Promise((r) => setTimeout(r, CLEAN_UP_MS))])
      .catch(() => undefined)
      .then(() => call('/auth/logout', { method: 'POST' }))
      .catch(() => undefined)
    await leaving
  },

  async getBlocks() {
    const { items } = await call<Page<Block>>('/blocks')
    return items.map((b) => ({ id: b.id, name: blockLabel(b.name) }))
  },

  async blockNames() {
    const { items, usernames } = await call<{ items: string[]; usernames?: Record<string, string> }>('/blocks/names')
    return { items, usernames: usernames ?? {} }
  },

  async roomTimetable() {
    return call<RoomTimetable>('/me/room-timetable')
  },

  async getTimetable() {
    return call<StudentTimetable | null>('/me/timetable')
  },

  async importTimetable(_token, input) {
    return call<StudentTimetable>('/me/timetable', { method: 'PUT', body: input })
  },

  async saveTimetableEntries(_token, entries: TimetableEntryInput[]) {
    return call<StudentTimetable>('/me/timetable/entries', { method: 'PUT', body: { entries } })
  },

  async deleteTimetable() {
    await call<void>('/me/timetable', { method: 'DELETE' })
  },

  roomUsage: () => call<RoomUsage>('/requests/room-usage'),

  slotAvailability: (_token, blockId, floor, date) =>
    call<SlotAvailabilityResponse>(`/slots/availability?blockId=${encodeURIComponent(blockId)}&floor=${floor}&date=${encodeURIComponent(date)}`),

  async createRequest(_token, input) {
    const first = input.freeTimes[0]
    const preferredTime = first ? new Date(`${first.date}T${first.from}`).toISOString() : undefined
    const r = await call<ApiRequest>('/requests', {
      method: 'POST',
      body: {
        serviceType: input.serviceType ?? 'ROOM_CLEANING',
        floor: input.floor,
        slotDate: input.slotDate,
        slotStart: input.slotStart,
        slotEnd: input.slotEnd,
        backupSlotDate: input.backupSlotDate,
        backupSlotStart: input.backupSlotStart,
        backupSlotEnd: input.backupSlotEnd,
        note: encodeNote(input),
        preferredTime,
        parentRequestId: input.parentRequestId,
      },
    })
    return toRequest(r)
  },

  async myRequests() {
    try {
      const { items } = await call<Page<ApiRequest>>('/requests?pageSize=100')
      return items.map(toRequest)
    } catch (err) {
      if ((err as ApiError).code === 'PROFILE_NOT_VERIFIED') return []
      throw err
    }
  },

  myAlerts: async () => (await call<Page<StudentAlert>>('/me/alerts')).items,

  async getRequest(_token, id) {
    const staff = current?.role === 'supervisor' || current?.role === 'superadmin'
    const path = staff ? `/supervisor/requests/${id}` : `/requests/${id}`
    return toRequest(await call<ApiRequest>(path))
  },

  confirmRequest: async (_token, id) =>
    toRequest(await call<ApiRequest>(`/requests/${id}/confirm`, { method: 'POST', body: {} })),
  reportUncleaned: async (_token, id, reason) =>
    toRequest((await call<{ reported: ApiRequest }>(`/requests/${id}/report-uncleaned`, { method: 'POST', body: { reason: reason.trim() } })).reported),
  cancelRequest: async (_token, id, reason) =>
    toRequest(await call<ApiRequest>(`/requests/${id}/cancel`, { method: 'POST', body: { reason: reason.trim() } })),
  skipToday: async (_token, id, reason) =>
    toRequest(await call<ApiRequest>(`/requests/${id}/skip-today`, { method: 'POST', body: { reason: reason.trim() } })),
  dayCheck: async (_token, id, done, reason) =>
    toRequest(await call<ApiRequest>(`/requests/${id}/day-check`, { method: 'POST', body: { done, reason: reason?.trim() || undefined } })),

  async cleanerRequests() {
    const { items } = await call<Page<ApiRequest>>('/cleaner/requests')
    return items.map(toRequest)
  },
  cleanerStart: async (_token, id) => toRequest(await call<ApiRequest>(`/cleaner/requests/${id}/start`, { method: 'POST' })),
  cleanerComplete: async (_token, id) => toRequest(await call<ApiRequest>(`/cleaner/requests/${id}/complete`, { method: 'POST' })),

  async supervisorRequests(_token, blockId) {
    const { items } = await call<Page<ApiRequest>>(`/supervisor/requests?pageSize=100${blockQs(blockId, '&')}`)
    return items.map(toRequest)
  },
  async supervisorFeedback(_token, blockId) {
    const { items } = await call<{ items: { id: string; requestId: string; body: string; sentiment: 'GOOD' | 'BAD'; createdAt: string; roomNumber: string | null }[] }>(
      `/supervisor/feedback${blockQs(blockId, '?')}`,
    )
    return items.map((f): FeedbackReview => ({ id: f.id, requestId: f.requestId, roomNo: f.roomNumber, message: f.body, sentiment: f.sentiment === 'GOOD' ? 'good' : 'bad', createdAt: f.createdAt }))
  },
  async findRequests(_token, { page, date, room }, blockId) {
    const query = new URLSearchParams({ pageSize: '100', page: String(page), ...(date ? { slotDate: date } : {}), ...(room ? { q: room } : {}) })
    const { items, total } = await call<Page<ApiRequest> & { total: number }>(`/supervisor/requests?${query}${blockQs(blockId, '&')}`)
    return { items: items.map(toRequest), total }
  },
  async closedCounts(_token, blockId) {
    const [done, unconfirmed, cancelled] = await Promise.all(
      (['CLEANING_DONE', 'UNCONFIRMED', 'CANCELLED'] as const).map((s) => call<{ total: number }>(`/supervisor/requests?pageSize=1&status=${s}${blockQs(blockId, '&')}`)),
    )
    return { DONE: done!.total + unconfirmed!.total, CANCELLED: cancelled!.total }
  },
  async supervisorCleaners(_token, blockId, slot) {
    const when = slot ? `&slotDate=${slot.date}&slotStart=${encodeURIComponent(slot.start)}` : ''
    const { items } = await call<Page<CleanerWorkload>>(`/supervisor/cleaners${blockQs(blockId, '?')}${when}`)
    return items
  },

  supervisorInsights: (_token, range, blockId) => call<Insights>(`/superadmin/insights?${rangeQs(range, blockId)}`),
  supervisorAnalytics: (_token, range, blockId) => call<OperationsAnalytics>(`/superadmin/operations-analytics?${rangeQs(range, blockId)}`),
  async supervisorReport(_token, range, blockId) {
    const { items } = await call<{ items: (ApiRequest & { studentName: string | null; blockName: string; cleanerName: string | null })[] }>(
      `/superadmin/report?${rangeQs(range, blockId)}`,
    )
    return items.map((r) => ({ ...toRequest(r), studentName: r.studentName, blockName: r.blockName, assignedCleanerName: r.cleanerName }))
  },

  directorOverview: (_token, range, hostel) => call<DirectorOverview>(`/director/overview?${rangeQs(range, hostel)}`),

  async supervisors() {
    const { items } = await call<Page<SupervisorAccount>>('/admin/supervisors')
    return items
  },
  createSupervisor: (_token, input) => call<{ temporaryPassword: string }>('/admin/supervisors', { method: 'POST', body: input }),
  resetSupervisorPassword: (_token, id) => call<{ temporaryPassword: string }>(`/admin/supervisors/${id}/reset-password`, { method: 'POST' }),
  async setUserActive(_token, id, isActive) {
    await call(`/admin/users/${id}/active`, { method: 'PATCH', body: { isActive } })
  },
  importStudents: (_token, rows) => call<ImportResult>('/admin/students/import', { method: 'POST', body: { rows } }),
  importRooms: (_token, rows) => call<ImportResult>('/admin/rooms/import', { method: 'POST', body: { rows } }),

  async superadminStudents(_token, params = {}) {
    const qs = new URLSearchParams()
    if (params.q) qs.set('q', params.q)
    for (const [key, value] of Object.entries(scopeOf(params.blockId))) qs.set(key, value)
    if (params.noRoom) qs.set('noRoom', 'true')
    if (params.roomId) qs.set('roomId', params.roomId)
    if (params.page) qs.set('page', String(params.page))
    if (params.pageSize) qs.set('pageSize', String(params.pageSize))
    const page = await call<{ items: StudentAccount[]; page: number; pageSize: number; total: number }>(`/superadmin/students?${qs.toString()}`)
    // An older server ignores the room and sends everyone.
    if (params.roomId && page.items.some((s) => s.roomId !== params.roomId)) throw new ApiError(t('The CleanVIT server is older than this page and cannot show who lives in a room yet.'), 404)
    return { ...page, items: page.items.map((s) => ({ ...s, blockName: s.blockName && blockLabel(s.blockName) })) }
  },
  superadminCreateStudent: (_token, input) => call<StudentAccount>('/superadmin/students', { method: 'POST', body: input }),
  superadminUpdateStudent: (_token, id, input) => call<StudentAccount>(`/superadmin/students/${id}`, { method: 'PATCH', body: input }),
  async superadminDeleteStudent(_token, id) {
    return (await call<{ outcome: RemoveOutcome }>(`/superadmin/students/${id}`, { method: 'DELETE' })).outcome
  },
  async allStudents() {
    const { items } = await call<{ items: Awaited<ReturnType<Api['allStudents']>> }>('/superadmin/students/export')
    return items.map((s) => ({ ...s, blockName: s.blockName && blockLabel(s.blockName) }))
  },
  yearEnd: () => call('/superadmin/year-end'),
  endYear: (_token, students) => call('/superadmin/year-end', { method: 'POST', body: { students } }),
  superadminImportStudents: (_token, rows, check) => sendRows('students', rows, check),
  importStaff: (_token, rows, check) => sendRows('staff', rows, check),
  importSupervisors: (_token, rows, check) => sendRows('supervisors', rows, check),

  async superadminSupervisors() {
    const { items } = await call<Page<SupervisorAccount>>('/superadmin/supervisors')
    return items.map((s) => ({ ...s, blocks: s.blocks?.map((b) => ({ ...b, name: blockLabel(b.name) })) }))
  },
  superadminCreateSupervisor: (_token, input) =>
    call<SupervisorAccount & { temporaryPassword: string }>('/superadmin/supervisors', { method: 'POST', body: input }),
  superadminUpdateSupervisor: (_token, id, input) => call<SupervisorAccount>(`/superadmin/supervisors/${id}`, { method: 'PATCH', body: input }),
  async superadminDeleteSupervisor(_token, id) {
    return (await call<{ outcome: RemoveOutcome }>(`/superadmin/supervisors/${id}`, { method: 'DELETE' })).outcome
  },

  async staff() {
    return (await call<{ items: StaffMember[] }>('/superadmin/staff')).items
  },
  saveStaff: (_token, id, input) => call(id ? `/superadmin/staff/${id}` : '/superadmin/staff', { method: id ? 'PATCH' : 'POST', body: input }),

  async campus() {
    const data = await call<Campus>('/superadmin/campus')
    return { ...data, blocks: data.blocks.map((b) => ({ ...b, name: blockLabel(b.name) })) }
  },
  async createBlock(_token, input) {
    const made = await call<{ id: string; name: string; rooms: number }>('/superadmin/blocks', { method: 'POST', body: input })
    return { ...made, name: blockLabel(made.name) }
  },
  async renameBlock(_token, id, name) {
    await call(`/superadmin/blocks/${id}`, { method: 'PATCH', body: { name } })
  },
  async deleteBlock(_token, id) {
    return (await call<{ outcome: 'deleted' | 'closed' }>(`/superadmin/blocks/${id}`, { method: 'DELETE' })).outcome
  },
  async reopenBlock(_token, id) {
    await call(`/superadmin/blocks/${id}/reopen`, { method: 'POST' })
  },
  blockRooms: (_token, blockId) => call(`/superadmin/blocks/${blockId}/rooms`),
  editLayout: (_token, blockId, layout) => call(`/superadmin/blocks/${blockId}/layout`, { method: 'PUT', body: layout }),
  setGroundFloor: (_token, blockId, floorOf101) => call(`/superadmin/blocks/${blockId}/ground-floor`, { method: 'PUT', body: { floorOf101 } }),
  async saveFloorGroups(_token, blockId, groups) {
    await call(`/superadmin/blocks/${blockId}/floor-groups`, { method: 'PUT', body: { groups } })
  },
  async deleteRoom(_token, id) {
    await call(`/superadmin/rooms/${id}`, { method: 'DELETE' })
  },
  async campusImportRooms(_token, rows, options, check) {
    const { skipped, ...res } = await call<Omit<ImportSummary, 'unchanged'> & { skipped: number }>(`/superadmin/rooms/import${check ? '/check' : ''}`, { method: 'POST', body: { rows, ...options } })
    return { ...res, unchanged: skipped }
  },

  assignRequest: async (_token, id, worker) =>
    toRequest(
      await call<ApiRequest>(`/supervisor/requests/${id}/assign`, {
        method: 'POST',
        body: worker ? workerBody(worker) : {},
      }),
    ),
  reassignRequest: async (_token, id, worker) =>
    toRequest(await call<ApiRequest>(`/supervisor/requests/${id}/reassign`, { method: 'POST', body: workerBody(worker) })),
  supervisorComplete: async (_token, id) =>
    toRequest(await call<ApiRequest>(`/supervisor/requests/${id}/complete`, { method: 'POST' })),
  couldNotComplete: async (_token, id, reason) =>
    toRequest(await call<ApiRequest>(`/supervisor/requests/${id}/could-not-complete`, { method: 'POST', body: { reason: reason.trim() } })),
  supervisorCancel: async (_token, id, reason) =>
    toRequest(await call<ApiRequest>(`/supervisor/requests/${id}/cancel`, { method: 'POST', body: { reason: reason.trim() } })),

  async superadminUsers(_token, role) {
    const qs = role ? `?role=${role.toUpperCase()}` : ''
    const { items } = await call<Page<Omit<ManagedUser, 'role'> & { role: ApiMe['role'] }>>(`/superadmin/users${qs}`)
    return items.map((u) => ({ ...u, role: ROLE_MAP[u.role] }))
  },
  superadminCreateCleaner: (_token, input) =>
    call('/superadmin/cleaners', { method: 'POST', body: input }),
  superadminToggleUser: (_token, id, isActive) =>
    call(`/superadmin/users/${id}/status`, { method: 'PATCH', body: { isActive } }),
  async superadminTimeSlots() {
    const { items } = await call<Page<TimeSlotConfig>>('/superadmin/time-slots')
    return items
  },
  superadminUpsertTimeSlot: (_token, input) =>
    call('/superadmin/time-slots', { method: 'PUT', body: input }),
  superadminAnalytics: () => call<SuperadminAnalytics>('/superadmin/analytics'),
  superadminAuditLogs(_token, { q, kind, before } = {}) {
    const qs = new URLSearchParams({ ...(q ? { q } : {}), ...(kind ? { kind } : {}), ...(before ? { before } : {}) }).toString()
    return call(`/superadmin/audit-logs${qs && `?${qs}`}`)
  },

  async getFeedback(_token, id) {
    const { items } = await call<Page<ApiFeedback>>(`/requests/${id}/feedback`)
    return items.map(toFeedback)
  },

  postFeedback: async (_token, id, message) =>
    toFeedback(await call<ApiFeedback>(`/requests/${id}/feedback`, { method: 'POST', body: { body: message.trim() } })),

  async pushPublicKey() {
    const { publicKey } = await call<{ publicKey: string | null }>('/push/public-key')
    return publicKey
  },
  async savePushSubscription(sub) {
    await call('/push/subscriptions', { method: 'POST', body: { endpoint: sub.endpoint, keys: sub.keys } })
  },
  async confirmDetails(_token, student) {
    await call('/me/profile/confirm', { method: 'POST', body: { roomId: student.roomId } })
  },

  async saveLanguage(language) {
    await call('/me/language', { method: 'PUT', body: { language } })
  },
  async removePushSubscription(endpoint) {
    await call('/push/subscriptions', { method: 'DELETE', body: { endpoint } })
  },
}
