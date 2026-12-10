import { Capacitor } from '@capacitor/core'
import i18n from '@/i18n'
import type { Block, CleaningRequest, Feedback, FreeTime, NewRequestInput, RequestStatus, Session, Student } from '@/lib/types'
import { ApiError, type Api } from './types'

// Talks to Sohum's Fastify backend (/server in the repo). Shapes follow server/openapi.json.
//
// Web sign-in uses the backend's httpOnly session cookie, while Capacitor Android
// sends `Authorization: Bearer <token>` stored in localStorage.

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''
const COOKIE_TOKEN = 'cookie'
const TOKEN_KEY = 'cleanvit-token'
const IS_NATIVE = Capacitor.isNativePlatform()

function getStoredToken(): string | null {
  if (typeof window === 'undefined') return null
  const val = window.localStorage.getItem(TOKEN_KEY)
  return val && val !== COOKIE_TOKEN ? val : null
}

function setStoredToken(token: string | null) {
  if (typeof window === 'undefined') return
  if (token) window.localStorage.setItem(TOKEN_KEY, token)
  else window.localStorage.removeItem(TOKEN_KEY)
}

// ---------- backend shapes ----------

type ApiStatus = 'PENDING' | 'ASSIGNED' | 'CLEANING_DONE' | 'CANCELLED' | 'COULD_NOT_COMPLETE' | 'UNCONFIRMED'

interface ApiMe {
  id: string
  role: 'STUDENT' | 'SUPERVISOR' | 'ADMIN'
  name: string
  mustChangePassword: boolean
  block: { id: string; name: string } | null
  profile: { roomId: string; blockId: string; blockName: string; roomNumber: string; status: Student['profileStatus'] } | null
}

interface ApiRequest {
  id: string
  roomId: string
  createdById: string
  status: ApiStatus
  preferredTime: string | null
  note: string | null
  assignedNote: string | null
  closeReason: string | null
  createdAt: string
  assignedAt: string | null
  closedAt: string | null
  roomNumber?: string
  feedbackCount?: number
}

interface ApiFeedback {
  id: string
  requestId: string
  authorId: string
  authorRole: 'STUDENT' | 'SUPERVISOR' | 'ADMIN'
  body: string
  createdAt: string
}

type Page<T> = { items: T[] }

// ---------- fetch ----------

function translateError(code: string | undefined, fallback?: string): string {
  if (code && i18n.exists(`errors.${code}`)) {
    return i18n.t(`errors.${code}`)
  }
  return fallback || 'Something went wrong. Try again.'
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? 'GET'
  const token = getStoredToken()
  const headers: Record<string, string> = {}
  if (token) headers['Authorization'] = `Bearer ${token}`
  if (method !== 'GET') headers['Content-Type'] = 'application/json'

  let res: Response
  try {
    res = await fetch(BASE + path, {
      method,
      ...(IS_NATIVE ? {} : { credentials: 'include' as const }),
      ...(Object.keys(headers).length ? { headers } : {}),
      // Fastify rejects an empty JSON body, so POSTs always send at least {}.
      ...(method === 'GET' ? {} : { body: JSON.stringify(init.body ?? {}) }),
    })
  } catch {
    throw new ApiError(i18n.t('errors.NETWORK'), 0, 'NETWORK')
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) {
    const code: string | undefined = data?.error?.code
    const message = translateError(
      code,
      data?.error?.message ||
        (res.status === 429 ? 'Too many tries. Wait a minute and try again.' : undefined),
    )
    throw new ApiError(message, res.status, code)
  }
  return data as T
}

// ---------- mapping ----------

const STATUS: Record<ApiStatus, RequestStatus> = {
  PENDING: 'PENDING',
  ASSIGNED: 'ASSIGNED',
  CLEANING_DONE: 'DONE',
  CANCELLED: 'CANCELLED',
  COULD_NOT_COMPLETE: 'NOT_DONE',
  UNCONFIRMED: 'UNCONFIRMED',
}

// The backend has no "areas" field and stores one preferred start time. The app keeps both
// by writing a readable first line into the note: "Cleaning: Full room, Washroom (left wing) | free until 16:00".
const AREAS_PREFIX = 'Cleaning: '
const UNTIL = ' | free until '
const NOTE_MAX = 300

function encodeNote({ areas, note, freeTime }: NewRequestInput) {
  const head = `${AREAS_PREFIX}${areas.join(', ')}${freeTime ? `${UNTIL}${freeTime.to}` : ''}`
  const body = note.trim()
  return (body ? `${head}\n${body}` : head).slice(0, NOTE_MAX)
}

function decodeNote(raw: string | null): { areas: string[]; note: string; until: string | null } {
  const text = raw ?? ''
  if (!text.startsWith(AREAS_PREFIX)) return { areas: [], note: text, until: null }
  const [head, ...rest] = text.split('\n')
  const [areaPart, until] = head.slice(AREAS_PREFIX.length).split(UNTIL)
  return { areas: areaPart.split(',').map((a) => a.trim()).filter(Boolean), note: rest.join('\n'), until: until?.trim() || null }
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

/** Single-letter block names ("A") read better as "A-block", like the mock. */
const blockLabel = (name: string) => (/^[A-Z0-9]{1,3}$/i.test(name) ? `${name.toUpperCase()}-block` : name)

// Who is signed in, so request rows can carry block, room and name the backend leaves out.
let current: Session | null = null

function toRequest(r: ApiRequest): CleaningRequest {
  const { areas, note, until } = decodeNote(r.note)
  const student = current?.role === 'student' ? current.user : null
  return {
    id: r.id,
    studentId: r.createdById,
    studentName: student?.name ?? null,
    blockId: current?.user.blockId ?? '',
    roomNo: r.roomNumber ?? student?.roomNo ?? '',
    areas,
    note,
    freeTime: toFreeTime(r.preferredTime, until),
    status: STATUS[r.status],
    createdAt: r.createdAt,
    assignedAt: r.assignedAt,
    doneAt: r.closedAt,
    closeReason: r.closeReason,
    feedbackCount: r.feedbackCount ?? 0,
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
      },
    }
  }
  if (me.role === 'SUPERVISOR' && me.block) {
    return { token: COOKIE_TOKEN, role: 'supervisor', user: { id: me.id, username: '', name: me.name, blockId: me.block.id } }
  }
  throw new ApiError('This app is for students and block supervisors. Admins use the admin tools.', 403, 'INVALID_ROLE')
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
  authorRole: f.authorRole === 'STUDENT' ? 'student' : 'supervisor',
  authorName: null,
  message: f.body,
  createdAt: f.createdAt,
})

const DEV_LOGIN = import.meta.env.VITE_DEV_LOGIN === 'true'

// ---------- API ----------

export const httpApi: Api = {
  mode: 'http',

  async loginStudent(credential) {
    // An email only works against a local backend with DEV_LOGIN_ENABLED=true (seeded students).
    if (credential.includes('@')) {
      if (!DEV_LOGIN) throw new ApiError('Use the Google button to sign in.', 400)
      const res = await call<{ token?: string }>('/dev/login', {
        method: 'POST',
        body: { email: credential.trim().toLowerCase() },
      })
      if (IS_NATIVE && res?.token) setStoredToken(res.token)
    } else {
      const res = await call<{ token?: string }>('/auth/google', {
        method: 'POST',
        body: { idToken: credential, client: IS_NATIVE ? 'android' : 'web' },
      })
      if (res?.token) setStoredToken(res.token)
    }
    return loadSessionAfterLogin()
  },

  async loginSupervisor(username, password) {
    try {
      const res = await call<{ token?: string }>('/auth/staff/login', {
        method: 'POST',
        body: {
          username: username.trim(),
          password,
          client: IS_NATIVE ? 'android' : 'web',
        },
      })
      if (res?.token) setStoredToken(res.token)
    } catch (err) {
      // The server says "Invalid username or password" (also while an account is briefly locked).
      if ((err as ApiError).status === 401) throw new ApiError('Wrong username or password. Usernames are case-sensitive, e.g. supA.', 401, 'BAD_LOGIN')
      throw err
    }
    return loadSessionAfterLogin()
  },

  getSession: () => loadSession(),

  async logout() {
    current = null
    await call('/auth/logout', { method: 'POST' }).catch(() => undefined)
    setStoredToken(null)
  },

  async getBlocks() {
    const { items } = await call<Page<Block>>('/blocks')
    return items.map((b) => ({ id: b.id, name: blockLabel(b.name) }))
  },

  async updateProfile(_token, { blockId, roomNo }) {
    const number = roomNo.trim().toUpperCase()
    const { items } = await call<Page<{ id: string; number: string }>>(`/blocks/${blockId}/rooms`)
    const room = items.find((r) => r.number.toUpperCase() === number)
    if (!room) throw new ApiError(`Room ${number} isn't on this block's list. Check the number or pick another block.`, 404)
    try {
      await call('/me/profile', { method: 'PUT', body: { roomId: room.id } })
    } catch (err) {
      if ((err as ApiError).code !== 'PROFILE_LOCKED') throw err
      // An approved room can only change through the hostel office.
      await call('/me/room-change', { method: 'POST', body: { requestedRoomId: room.id } })
      throw new ApiError(`Sent to the hostel office. Your room changes to ${number} once they approve it.`, 202, 'ROOM_CHANGE_SENT')
    }
    const s = await loadSession()
    if (s.role !== 'student') throw new ApiError('Only students have a room.', 403)
    return s.user
  },

  async createRequest(_token, input) {
    const preferredTime = input.freeTime ? new Date(`${input.freeTime.date}T${input.freeTime.from}`).toISOString() : undefined
    const r = await call<ApiRequest>('/requests', { method: 'POST', body: { note: encodeNote(input), preferredTime } })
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

  async getRequest(_token, id) {
    const path = current?.role === 'supervisor' ? `/supervisor/requests/${id}` : `/requests/${id}`
    return toRequest(await call<ApiRequest>(path))
  },

  confirmRequest: async (_token, id) => toRequest(await call<ApiRequest>(`/requests/${id}/confirm`, { method: 'POST' })),
  cancelRequest: async (_token, id) => toRequest(await call<ApiRequest>(`/requests/${id}/cancel`, { method: 'POST' })),

  async supervisorRequests() {
    const { items } = await call<Page<ApiRequest>>('/supervisor/requests?pageSize=100')
    return items.map(toRequest)
  },

  assignRequest: async (_token, id) => toRequest(await call<ApiRequest>(`/supervisor/requests/${id}/assign`, { method: 'POST' })),
  couldNotComplete: async (_token, id, reason) =>
    toRequest(await call<ApiRequest>(`/supervisor/requests/${id}/could-not-complete`, { method: 'POST', body: { reason: reason.trim() } })),

  async getFeedback(_token, id) {
    const { items } = await call<Page<ApiFeedback>>(`/requests/${id}/feedback`)
    return items.map(toFeedback)
  },

  postFeedback: async (_token, id, message) =>
    toFeedback(await call<ApiFeedback>(`/requests/${id}/feedback`, { method: 'POST', body: { body: message.trim() } })),
}
