import {
  isOpen,
  RATING_WINDOW_DAYS,
  type AuditLogItem,
  type CleaningRequest,
  type Feedback,
  type FloorGroupConfig,
  type FreeTime,
  type Insights,
  type ManagedUser,
  type RequestStatus,
  type Session,
  type StaffUser,
  type Student,
  type Supervisor,
  type TimeSlotConfig,
} from '@/lib/types'
import { isVitEmail, localDate, VIT_EMAIL_DOMAIN } from '@/lib/utils'
import {
  DEFAULT_SLOTS,
  extractFloor,
  getFloorGroup,
  SEED_BLOCKS,
  SEED_CLEANERS,
  SEED_STUDENTS,
  SEED_SUPERADMIN,
  SEED_SUPERVISORS,
} from './seed'
import { t } from '@/lib/i18n'
import { ApiError, type Api } from './types'

// A fake backend that lives in localStorage, so the app works before Sohum's API is ready.
// It follows the same rules the real backend must enforce (block access, one open request per room).

const KEY = 'cleanvit-mock-db-v8' // v8: CleanVIT 2.0 services, floor groups, cleaners, superadmin
export const MOCK_DB_KEY = KEY

interface Db {
  students: Student[]
  cleaners: (StaffUser & { password: string; isActive: boolean })[]
  floorGroups: FloorGroupConfig[]
  timeSlots: TimeSlotConfig[]
  auditLogs: AuditLogItem[]
  requests: Omit<CleaningRequest, 'feedbackCount'>[]
  feedback: Feedback[]
  nextId: number
}

const minsAgo = (m: number) => new Date(Date.now() - m * 60000).toISOString()
const daysAgo = (d: number, h: number, m = 0) => {
  const t = new Date()
  t.setDate(t.getDate() - d)
  t.setHours(h, m, 0, 0)
  return t.toISOString()
}

function seed(): Db {
  const s = (id: string) => SEED_STUDENTS.find((x) => x.id === id)!
  const req = (
    id: string,
    sid: string,
    status: RequestStatus,
    createdAt: string,
    assignedAt: string | null,
    doneAt: string | null,
    areas: string[],
    note = '',
    freeTimes: FreeTime[] = [],
  ) => ({ id, studentId: sid, studentName: s(sid).name, blockId: s(sid).blockId!, roomNo: s(sid).roomNo!, areas, note, freeTimes, status, createdAt, assignedAt, doneAt, closeReason: null as string | null, rating: null as number | null, ratingIssues: [] as string[] })
  return {
    students: SEED_STUDENTS.map((x) => ({ ...x })),
    cleaners: SEED_CLEANERS.map((c) => ({ ...c, isActive: true })),
    floorGroups: [
      { id: 'fg-a-2-4', blockId: 'A', name: 'Floors 2-4', minFloor: 2, maxFloor: 4, maxCapacity: 5, isActive: true },
      { id: 'fg-a-5-7', blockId: 'A', name: 'Floors 5-7', minFloor: 5, maxFloor: 7, maxCapacity: 5, isActive: true },
    ],
    timeSlots: DEFAULT_SLOTS.map((s) => ({ ...s })),
    auditLogs: [
      { id: 'aud-1', actorId: 'sa-1', action: 'SYSTEM_INIT', target: 'CleanVIT 2.0', at: minsAgo(120) },
    ],
    requests: [
      req('1031', 'stu-rahul', 'DONE', daysAgo(3, 9, 30), daysAgo(3, 10, 5), daysAgo(3, 11, 0), ['Full room']),
      req('1036', 'stu-sahil', 'DONE', daysAgo(1, 16, 10), daysAgo(1, 16, 40), daysAgo(1, 17, 45), ['Full room', 'Washroom (right wing)']),
      { ...req('1039', 'stu-sahil', 'ASSIGNED', minsAgo(85), minsAgo(60), null, ['Washroom (left wing)'], 'The tap is leaking too', [{ date: localDate(), from: '10:00', to: '18:00' }, { date: localDate(1), from: '10:00', to: '12:00' }]), assignedCleanerId: 'cln-ramesh', assignedCleanerName: 'Ramesh Kumar', serviceType: 'ROOM_CLEANING', floor: 3, slotDate: localDate(), slotStart: '10:00', slotEnd: '10:30' },
      { ...req('1040', 'stu-rahul', 'PENDING', minsAgo(35), null, null, ['Full room'], 'Leaving the key with the warden', [{ date: localDate(), from: '14:00', to: '16:00' }, { date: localDate(1), from: '08:00', to: '10:00' }]), serviceType: 'ROOM_CLEANING', floor: 4, slotDate: localDate(), slotStart: '14:00', slotEnd: '14:30' },
      { ...req('1041', 'stu-arjun', 'PENDING', minsAgo(12), null, null, ['Washroom (right wing)'], '', [{ date: localDate(1), from: '08:00', to: '10:00' }]), serviceType: 'DUSTBIN_CLEANING', floor: 1, slotDate: localDate(), slotStart: '10:30', slotEnd: '11:00' },
      req('1038', 'stu-kabir', 'PENDING', minsAgo(20), null, null, ['Full room']),
      ...history(),
    ],
    feedback: [
      { id: 'f1', requestId: '1036', authorRole: 'student', authorName: 'Sahil Rao', message: 'Thanks, quick work today.', createdAt: daysAgo(1, 17, 50) },
      { id: 'f2', requestId: '1039', authorRole: 'supervisor', authorName: 'A-block supervisor', message: 'Ravi will come by around 11.', createdAt: minsAgo(58) },
    ],
    nextId: 1042,
  }

  // Two weeks of closed requests so the supervisor's Stats page has something to show.
  function history() {
    const who = ['stu-rahul', 'stu-sahil', 'stu-arjun', 'stu-kabir']
    const plan: [number, number, number, RequestStatus, number | null, string[]][] = [
      // days ago, hour made, minutes to assign, outcome, stars, issues
      [13, 9, 25, 'DONE', 5, []], [12, 10, 40, 'DONE', 4, []], [12, 15, 90, 'DONE', 3, ['LATE']],
      [11, 9, 20, 'DONE', 5, []], [10, 11, 35, 'UNCONFIRMED', null, []], [9, 9, 15, 'DONE', 4, []],
      [9, 16, 120, 'DONE', 2, ['WASHROOM', 'LATE']], [8, 10, 30, 'DONE', 5, []], [7, 9, 45, 'NOT_DONE', null, []],
      [6, 14, 25, 'DONE', 4, ['MISSED_AREAS']], [5, 9, 20, 'DONE', 5, []], [5, 10, 60, 'DONE', 4, []],
      [4, 15, 30, 'DONE', 3, ['MISSED_AREAS']], [4, 18, 0, 'NOT_DONE', null, []], [3, 9, 20, 'DONE', 5, []],
      [2, 11, 50, 'DONE', 4, []], [2, 16, 35, 'CANCELLED', null, []],
    ]
    return plan.map(([d, h, mins, status, stars, issues], i) => {
      const made = daysAgo(d, h, (i * 7) % 60)
      const assigned = status === 'CANCELLED' || mins === 0 ? null : new Date(new Date(made).getTime() + mins * 60000).toISOString()
      const closed = new Date(new Date(made).getTime() + (mins + 90) * 60000).toISOString()
      const r = req(String(1000 + i), who[i % who.length]!, status, made, assigned, closed, [i % 3 ? 'Full room' : 'Washroom (left wing)'])
      r.rating = stars
      r.ratingIssues = issues
      if (status === 'NOT_DONE') r.closeReason = mins === 0 ? 'No housekeeper was assigned in time. Please request again.' : 'Room was locked'
      return r
    })
  }
}

function load(): Db {
  try {
    const raw = localStorage.getItem(KEY)
    if (raw) return JSON.parse(raw) as Db
  } catch {
    /* fall through to a fresh seed */
  }
  const db = seed()
  save(db)
  return db
}

function save(db: Db) {
  try {
    localStorage.setItem(KEY, JSON.stringify(db))
  } catch {
    /* storage full or blocked: the demo still works for this tab */
  }
}

export function resetMockDb() {
  save(seed())
}

const wait = (ms = 250 + Math.random() * 250) => new Promise((r) => setTimeout(r, ms))

type Who =
  | { role: 'student'; user: Student }
  | { role: 'cleaner'; user: StaffUser }
  | { role: 'supervisor'; user: Supervisor }
  | { role: 'superadmin'; user: StaffUser }

function whoami(db: Db, token: string): Who {
  const [, role, id] = token.split('.')
  if (role === 'student') {
    const user = db.students.find((s) => s.id === id)
    if (user) return { role, user }
  }
  if (role === 'cleaner') {
    const c = db.cleaners.find((x) => x.id === id && x.isActive)
    if (c) {
      const { password: _pw, isActive: _act, ...user } = c
      void _pw
      void _act
      return { role, user }
    }
  }
  if (role === 'supervisor') {
    const sup = SEED_SUPERVISORS.find((s) => s.id === id)
    if (sup) {
      const { password: _pw, ...user } = sup
      void _pw
      return { role, user }
    }
  }
  if (role === 'superadmin' && id === SEED_SUPERADMIN.id) {
    const { password: _pw, ...user } = SEED_SUPERADMIN
    void _pw
    return { role, user }
  }
  throw new ApiError('Your session has ended. Sign in again.', 401)
}

const withCount = (db: Db, r: Db['requests'][number]): CleaningRequest => ({
  ...r,
  serviceType: r.serviceType ?? 'ROOM_CLEANING',
  floor: r.floor ?? extractFloor(r.roomNo || '101'),
  freeTimes: r.freeTimes ?? [],
  closeReason: r.closeReason ?? null,
  rating: r.rating ?? null,
  ratingIssues: r.ratingIssues ?? [],
  feedbackCount: db.feedback.filter((f) => f.requestId === r.id).length,
})

const newest = (a: { createdAt: string }, b: { createdAt: string }) => b.createdAt.localeCompare(a.createdAt)

function canSee(who: Who, r: Db['requests'][number]) {
  if (who.role === 'student') return r.studentId === who.user.id
  if (who.role === 'cleaner') return r.assignedCleanerId === who.user.id
  if (who.role === 'superadmin') return true
  return r.blockId === who.user.blockId
}

export const mockApi: Api = {
  mode: 'mock',

  async loginStudent(email, name) {
    await wait()
    const clean = email.trim().toLowerCase()
    if (!isVitEmail(clean)) throw new ApiError(t('Use your @{domain} account.', { domain: VIT_EMAIL_DOMAIN }), 403)
    const db = load()
    let user = db.students.find((s) => s.email === clean)
    if (!user) {
      const guess = clean.split('@')[0].replace(/[0-9]+$/, '').split(/[._]/).filter(Boolean)
      const display = name?.trim() || guess.map((p) => p[0].toUpperCase() + p.slice(1)).join(' ') || 'Student'
      user = { id: `stu-${Date.now().toString(36)}`, name: display, email: clean, blockId: null, roomNo: null, profileStatus: null }
      db.students.push(user)
      save(db)
    }
    return { token: `mock.student.${user.id}`, role: 'student', user }
  },

  async loginSupervisor(username, password) {
    await wait()
    const cleanUser = username.trim().toLowerCase()
    const db = load()
    if (SEED_SUPERADMIN.username.toLowerCase() === cleanUser && SEED_SUPERADMIN.password === password) {
      const { password: _pw, ...user } = SEED_SUPERADMIN
      void _pw
      return { token: `mock.superadmin.${user.id}`, role: 'superadmin', user }
    }
    const cln = db.cleaners.find((c) => c.username.toLowerCase() === cleanUser && c.isActive)
    if (cln && cln.password === password) {
      const { password: _pw, isActive: _act, ...user } = cln
      void _pw
      void _act
      return { token: `mock.cleaner.${user.id}`, role: 'cleaner', user }
    }
    const sup = SEED_SUPERVISORS.find((s) => s.username.toLowerCase() === cleanUser)
    if (!sup || sup.password !== password) throw new ApiError('Wrong username or password.', 401)
    const { password: _pw, ...user } = sup
    void _pw
    return { token: `mock.supervisor.${user.id}`, role: 'supervisor', user }
  },

  async getSession(token) {
    const db = load()
    const who = whoami(db, token)
    return { token, ...who } as Session
  },

  async logout() {},

  async getBlocks() {
    return SEED_BLOCKS
  },

  async updateProfile(token, { blockId, roomNo }) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student') throw new ApiError('Only students have a room.', 403)
    if (!SEED_BLOCKS.some((b) => b.id === blockId)) throw new ApiError('Pick a block from the list.')
    if (!/^\d{1,4}[A-Za-z]?$/.test(roomNo.trim())) throw new ApiError('Enter a room number like 223.')
    const s = db.students.find((x) => x.id === who.user.id)!
    s.blockId = blockId
    s.roomNo = roomNo.trim().toUpperCase()
    s.profileStatus = 'VERIFIED'
    save(db)
    return s
  },

  async slotAvailability(_token, blockId, floor, date) {
    await wait(80)
    const db = load()
    const range = getFloorGroup(floor)
    const cfg = db.floorGroups.find((g) => g.blockId === blockId && floor >= g.minFloor && floor <= g.maxFloor && g.isActive)
    const maxCapacity = cfg?.maxCapacity ?? 5
    const minF = cfg?.minFloor ?? range.minFloor
    const maxF = cfg?.maxFloor ?? range.maxFloor
    const activeSlots = db.timeSlots.filter((s) => s.isActive).sort((a, b) => a.sortOrder - b.sortOrder)
    return {
      floor,
      floorGroupName: cfg?.name ?? range.name,
      maxCapacity,
      slots: activeSlots.map((s) => {
        const occupied = db.requests.filter((r) => {
          const rFloor = r.floor ?? extractFloor(r.roomNo || '101')
          return (
            r.blockId === blockId &&
            rFloor >= minF &&
            rFloor <= maxF &&
            r.slotDate === date &&
            r.slotStart === s.startTime &&
            r.status !== 'CANCELLED'
          )
        }).length
        const available = Math.max(0, maxCapacity - occupied)
        return { id: s.id, label: s.label, startTime: s.startTime, endTime: s.endTime, occupied, maxCapacity, available, isFull: available === 0 }
      }),
    }
  },

  async createRequest(token, { serviceType = 'ROOM_CLEANING', floor: inputFloor, slotDate, slotStart, slotEnd, areas, note, freeTimes, parentRequestId }) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student') throw new ApiError('Only students can request cleaning.', 403)
    const s = who.user
    if (!s.blockId || !s.roomNo) throw new ApiError('Add your block and room first.')
    const floor = inputFloor ?? extractFloor(s.roomNo)
    const range = getFloorGroup(floor)
    const cfg = db.floorGroups.find((g) => g.blockId === s.blockId && floor >= g.minFloor && floor <= g.maxFloor && g.isActive)
    const maxCapacity = cfg?.maxCapacity ?? 5
    const minF = cfg?.minFloor ?? range.minFloor
    const maxF = cfg?.maxFloor ?? range.maxFloor

    if (slotDate && slotStart) {
      const occupied = db.requests.filter((r) => {
        const rFloor = r.floor ?? extractFloor(r.roomNo || '101')
        return (
          r.blockId === s.blockId &&
          rFloor >= minF &&
          rFloor <= maxF &&
          r.slotDate === slotDate &&
          r.slotStart === slotStart &&
          r.status !== 'CANCELLED'
        )
      }).length
      if (occupied >= maxCapacity) {
        throw new ApiError(`Time slot ${slotStart} is full for ${cfg?.name ?? range.name} (${occupied}/${maxCapacity}).`, 409, 'SLOT_FULL')
      }
    }

    const effectiveAreas = areas.length > 0 ? areas : [serviceType === 'CORRIDOR_CLEANING' ? `Corridor Floor ${floor}` : serviceType === 'DUSTBIN_CLEANING' ? 'Dustbin' : 'Full room']
    const r: Db['requests'][number] = {
      id: String(db.nextId++),
      studentId: s.id,
      studentName: s.name,
      blockId: s.blockId,
      roomNo: serviceType === 'CORRIDOR_CLEANING' ? `Floor ${floor}` : s.roomNo,
      serviceType,
      floor,
      slotDate: slotDate ?? null,
      slotStart: slotStart ?? null,
      slotEnd: slotEnd ?? null,
      areas: effectiveAreas,
      note: note.trim().slice(0, 200),
      freeTimes,
      status: 'PENDING' as const,
      createdAt: new Date().toISOString(),
      assignedAt: null,
      assignedCleanerId: null,
      assignedCleanerName: null,
      completedByRole: null,
      completedAt: null,
      parentRequestId: parentRequestId ?? null,
      doneAt: null,
      closeReason: null,
      rating: null,
      ratingIssues: [],
    }
    db.requests.push(r)
    save(db)
    return withCount(db, r)
  },

  async myRequests(token) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    return db.requests.filter((r) => canSee(who, r) && who.role === 'student').sort(newest).map((r) => withCount(db, r))
  },

  async getRequest(token, id) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || !canSee(who, r)) throw new ApiError('Request not found.', 404)
    return withCount(db, r)
  },

  async confirmRequest(token, id, rating) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (r.status !== 'ASSIGNED' && r.status !== 'CLEANING_PENDING') throw new ApiError('You can confirm once a cleaner is assigned.', 409)
    r.status = 'DONE'
    r.doneAt = new Date().toISOString()
    r.completedByRole = 'student'
    r.completedAt = r.doneAt
    if (rating) Object.assign(r, { rating: rating.rating, ratingIssues: [...new Set(rating.issues)] })
    save(db)
    return withCount(db, r)
  },

  async reportUncleaned(token, id, input) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (!['ASSIGNED', 'CLEANING_PENDING', 'DONE'].includes(r.status)) throw new ApiError('Cannot report this request.', 409)
    r.status = 'REPORTED_UNCLEANED'
    r.closeReason = input.reason.trim()
    r.doneAt = new Date().toISOString()
    let followUp: CleaningRequest | null = null
    if (input.createFollowUp) {
      const f: Db['requests'][number] = {
        id: String(db.nextId++),
        studentId: r.studentId,
        studentName: r.studentName,
        blockId: r.blockId,
        roomNo: r.roomNo,
        serviceType: r.serviceType ?? 'ROOM_CLEANING',
        floor: r.floor ?? extractFloor(r.roomNo || '101'),
        slotDate: input.slotDate ?? localDate(),
        slotStart: input.slotStart ?? '10:00',
        slotEnd: input.slotEnd ?? '10:30',
        areas: r.areas,
        note: `Follow-up for #${r.id}: ${input.reason.trim()}`,
        freeTimes: [],
        status: 'PENDING',
        createdAt: new Date().toISOString(),
        assignedAt: null,
        assignedCleanerId: null,
        assignedCleanerName: null,
        completedByRole: null,
        completedAt: null,
        parentRequestId: r.id,
        doneAt: null,
        closeReason: null,
        rating: null,
        ratingIssues: [],
      }
      db.requests.push(f)
      followUp = withCount(db, f)
    }
    save(db)
    return { reported: withCount(db, r), followUp }
  },

  async rateRequest(token, id, rating) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (r.status !== 'DONE' || !r.doneAt) throw new ApiError('You can rate a cleaning after you mark it done.', 409)
    if (Date.now() - new Date(r.doneAt).getTime() > RATING_WINDOW_DAYS * 86_400_000) throw new ApiError('This cleaning is too old to rate.', 409)
    Object.assign(r, { rating: rating.rating, ratingIssues: [...new Set(rating.issues)] })
    save(db)
    return withCount(db, r)
  },

  async supervisorInsights(token, days) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'supervisor') throw new ApiError('Request not found.', 404)
    return computeInsights(db.requests.filter((r) => r.blockId === who.user.blockId), days)
  },

  async supervisorReport(token, days) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'supervisor') throw new ApiError('Request not found.', 404)
    const since = Date.parse(istDate(Date.now()) + 'T00:00:00Z') - IST - (days - 1) * 86_400_000
    return db.requests
      .filter((r) => r.blockId === who.user.blockId && Date.parse(r.createdAt) >= since)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => withCount(db, r))
  },

  async supervisorRequests(token) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'supervisor') throw new ApiError('Supervisors only.', 403)
    // Same order as the backend: pending first (oldest first), then everything else newest first.
    return db.requests
      .filter((r) => r.blockId === who.user.blockId)
      .sort((a, b) => {
        const ap = a.status === 'PENDING' ? 0 : 1
        const bp = b.status === 'PENDING' ? 0 : 1
        if (ap !== bp) return ap - bp
        return ap === 0 ? a.createdAt.localeCompare(b.createdAt) : newest(a, b)
      })
      .map((r) => withCount(db, r))
  },

  async cancelRequest(token, id) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (r.status !== 'PENDING') throw new ApiError('You can only cancel before a housekeeper is assigned.', 409)
    r.status = 'CANCELLED'
    r.doneAt = new Date().toISOString()
    save(db)
    return withCount(db, r)
  },

  async couldNotComplete(token, id, reason) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (who.role !== 'supervisor' || !r || r.blockId !== who.user.blockId) throw new ApiError('Request not found.', 404)
    if (r.status !== 'ASSIGNED') throw new ApiError('Only assigned requests can be marked as not cleaned.', 409)
    if (!reason.trim()) throw new ApiError('Say why it could not be cleaned.')
    r.status = 'NOT_DONE'
    r.doneAt = new Date().toISOString()
    r.closeReason = reason.trim().slice(0, 300)
    save(db)
    return withCount(db, r)
  },

  async cleanerRequests(token) {
    await wait(120)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'cleaner') throw new ApiError('Cleaners only.', 403)
    return db.requests
      .filter((r) => r.assignedCleanerId === who.user.id)
      .sort(newest)
      .map((r) => withCount(db, r))
  },

  async cleanerStart(token, id) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'cleaner' || r.assignedCleanerId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (r.status !== 'ASSIGNED') throw new ApiError('Request is not in assigned state.', 409)
    r.status = 'CLEANING_PENDING'
    save(db)
    return withCount(db, r)
  },

  async cleanerComplete(token, id) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'cleaner' || r.assignedCleanerId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (r.status !== 'ASSIGNED' && r.status !== 'CLEANING_PENDING') throw new ApiError('Request cannot be completed.', 409)
    r.status = 'DONE'
    r.doneAt = new Date().toISOString()
    r.completedByRole = 'cleaner'
    r.completedAt = r.doneAt
    save(db)
    return withCount(db, r)
  },

  async supervisorCleaners(token) {
    await wait(100)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'supervisor') throw new ApiError('Supervisors only.', 403)
    return db.cleaners
      .filter((c) => c.isActive && (!c.blockId || c.blockId === who.user.blockId))
      .map((c) => ({
        id: c.id,
        name: c.name,
        username: c.username,
        blockId: c.blockId,
        activeCount: db.requests.filter((r) => r.assignedCleanerId === c.id && (r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING')).length,
      }))
  },

  async assignRequest(token, id, cleanerId) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (who.role !== 'supervisor' || !r || r.blockId !== who.user.blockId) throw new ApiError('Request not found.', 404)
    if (r.status !== 'PENDING') throw new ApiError('This request is already assigned.', 409)
    const cleaner = cleanerId ? db.cleaners.find((c) => c.id === cleanerId && c.isActive) : db.cleaners.find((c) => c.blockId === who.user.blockId && c.isActive)
    r.status = 'ASSIGNED'
    r.assignedAt = new Date().toISOString()
    if (cleaner) {
      r.assignedCleanerId = cleaner.id
      r.assignedCleanerName = cleaner.name
    }
    save(db)
    return withCount(db, r)
  },

  async reassignRequest(token, id, cleanerId) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (who.role !== 'supervisor' || !r || r.blockId !== who.user.blockId) throw new ApiError('Request not found.', 404)
    const cleaner = db.cleaners.find((c) => c.id === cleanerId && c.isActive)
    if (!cleaner) throw new ApiError('Cleaner not found.', 404)
    r.assignedCleanerId = cleaner.id
    r.assignedCleanerName = cleaner.name
    save(db)
    return withCount(db, r)
  },

  async supervisorComplete(token, id) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (who.role !== 'supervisor' || !r || r.blockId !== who.user.blockId) throw new ApiError('Request not found.', 404)
    r.status = 'DONE'
    r.doneAt = new Date().toISOString()
    r.completedByRole = 'supervisor'
    r.completedAt = r.doneAt
    save(db)
    return withCount(db, r)
  },

  async superadminUsers(token, role) {
    await wait(100)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    const list: ManagedUser[] = [
      ...db.students.map((s) => ({
        id: s.id,
        role: 'student' as const,
        name: s.name,
        username: s.email,
        blockId: s.blockId,
        blockName: SEED_BLOCKS.find((b) => b.id === s.blockId)?.name ?? null,
        isActive: true,
        mustChangePassword: false,
        createdAt: new Date().toISOString(),
      })),
      ...db.cleaners.map((c) => ({
        id: c.id,
        role: 'cleaner' as const,
        name: c.name,
        username: c.username,
        blockId: c.blockId,
        blockName: SEED_BLOCKS.find((b) => b.id === c.blockId)?.name ?? null,
        isActive: c.isActive,
        mustChangePassword: false,
        createdAt: new Date().toISOString(),
      })),
      ...SEED_SUPERVISORS.map((s) => ({
        id: s.id,
        role: 'supervisor' as const,
        name: s.name,
        username: s.username,
        blockId: s.blockId,
        blockName: SEED_BLOCKS.find((b) => b.id === s.blockId)?.name ?? null,
        isActive: true,
        mustChangePassword: false,
        createdAt: new Date().toISOString(),
      })),
    ]
    return role ? list.filter((u) => u.role === role) : list
  },

  async superadminCreateCleaner(token, input) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    const id = `cln-${Date.now().toString(36)}`
    db.cleaners.push({ id, name: input.name, username: input.username, blockId: input.blockId ?? null, password: 'TempPass!123', isActive: true })
    db.auditLogs.unshift({ id: `aud-${Date.now()}`, actorId: who.user.id, action: 'CREATE_CLEANER', target: input.username, at: new Date().toISOString() })
    save(db)
    return { id, name: input.name, username: input.username, temporaryPassword: 'TempPass!123' }
  },

  async superadminToggleUser(token, id, isActive) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    const cln = db.cleaners.find((c) => c.id === id)
    if (cln) cln.isActive = isActive
    db.auditLogs.unshift({ id: `aud-${Date.now()}`, actorId: who.user.id, action: isActive ? 'ACTIVATE_USER' : 'DEACTIVATE_USER', target: id, at: new Date().toISOString() })
    save(db)
    return { id, isActive }
  },

  async superadminFloorGroups(token, blockId) {
    await wait(80)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    return blockId ? db.floorGroups.filter((g) => g.blockId === blockId) : db.floorGroups
  },

  async superadminUpsertFloorGroup(token, input) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    const existing = db.floorGroups.find((g) => g.blockId === input.blockId && g.minFloor === input.minFloor && g.maxFloor === input.maxFloor)
    if (existing) {
      Object.assign(existing, input)
      save(db)
      return existing
    }
    const created = { id: `fg-${Date.now().toString(36)}`, ...input }
    db.floorGroups.push(created)
    save(db)
    return created
  },

  async superadminTimeSlots(token) {
    await wait(80)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    return db.timeSlots
  },

  async superadminUpsertTimeSlot(token, input) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    const existing = db.timeSlots.find((s) => s.startTime === input.startTime && s.endTime === input.endTime)
    if (existing) {
      Object.assign(existing, input)
      save(db)
      return existing
    }
    const created = { id: `slot-${Date.now().toString(36)}`, ...input }
    db.timeSlots.push(created)
    save(db)
    return created
  },

  async superadminAnalytics(token) {
    await wait(100)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    return {
      totalRequests: db.requests.length,
      pendingRequests: db.requests.filter((r) => isOpen(r.status)).length,
      completedRequests: db.requests.filter((r) => r.status === 'DONE').length,
      reportedUncleaned: db.requests.filter((r) => r.status === 'REPORTED_UNCLEANED').length,
      activeCleaners: db.cleaners.filter((c) => c.isActive).length,
      activeSupervisors: SEED_SUPERVISORS.length,
    }
  },

  async superadminAuditLogs(token) {
    await wait(80)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    return db.auditLogs
  },

  async getFeedback(token, requestId) {
    await wait(120)
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === requestId)
    if (!r || !canSee(who, r)) throw new ApiError('Request not found.', 404)
    return db.feedback.filter((f) => f.requestId === requestId).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
  },

  async postFeedback(token, requestId, message) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === requestId)
    if (!r || !canSee(who, r)) throw new ApiError('Request not found.', 404)
    const text = message.trim()
    if (!text) throw new ApiError('Write a message first.')
    const f: Feedback = {
      id: `f${Date.now().toString(36)}`,
      requestId,
      authorRole: who.role,
      authorName: who.user.name,
      message: text.slice(0, 500),
      createdAt: new Date().toISOString(),
    }
    db.feedback.push(f)
    save(db)
    return f
  },

  // The demo has no server to send notifications from.
  async pushPublicKey() {
    return null
  },
  async savePushSubscription() {},
  async removePushSubscription() {},
  async saveLanguage() {},
}

const IST = (5 * 60 + 30) * 60_000
const istDate = (iso: string | number) => new Date(new Date(iso).getTime() + IST).toISOString().slice(0, 10)

/** Same numbers as the server's /supervisor/insights, worked out from the demo data. */
function computeInsights(rows: Db['requests'], days: 7 | 30): Insights {
  const todayStart = Date.parse(istDate(Date.now()) + 'T00:00:00Z') - IST
  const since = todayStart - (days - 1) * 86_400_000
  const inWindow = rows.filter((r) => new Date(r.createdAt).getTime() >= since)
  const totals = { requests: inWindow.length, done: 0, unconfirmed: 0, couldNotComplete: 0, expired: 0, cancelled: 0, open: 0 }
  const assign: number[] = []
  const done: number[] = []
  const distribution = [0, 0, 0, 0, 0]
  const issues = new Map<string, number>()
  const byHour = Array<number>(24).fill(0)
  const perDay = new Map<string, { requests: number; done: number }>()
  for (let i = 0; i < days; i++) perDay.set(istDate(since + i * 86_400_000), { requests: 0, done: 0 })
  for (const r of inWindow) {
    if (r.status === 'DONE') totals.done++
    else if (r.status === 'UNCONFIRMED') totals.unconfirmed++
    else if (r.status === 'CANCELLED') totals.cancelled++
    else if (r.status === 'NOT_DONE') r.closeReason?.startsWith('No housekeeper') ? totals.expired++ : totals.couldNotComplete++
    else totals.open++
    if (r.assignedAt) assign.push((Date.parse(r.assignedAt) - Date.parse(r.createdAt)) / 60000)
    if (r.status === 'DONE' && r.assignedAt && r.doneAt) done.push((Date.parse(r.doneAt) - Date.parse(r.assignedAt)) / 3_600_000)
    if (r.rating) distribution[r.rating - 1] = (distribution[r.rating - 1] ?? 0) + 1
    for (const x of r.ratingIssues ?? []) issues.set(x, (issues.get(x) ?? 0) + 1)
    const hour = new Date(Date.parse(r.createdAt) + IST).getUTCHours()
    byHour[hour] = (byHour[hour] ?? 0) + 1
    const day = perDay.get(istDate(r.createdAt))
    if (day) {
      day.requests++
      if (r.status === 'DONE') day.done++
    }
  }
  const round1 = (n: number) => Math.round(n * 10) / 10
  const avg = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null)
  const sorted = [...assign].sort((a, b) => a - b)
  const mid = Math.floor(sorted.length / 2)
  const count = distribution.reduce((a, b) => a + b, 0)
  return {
    days,
    totals,
    minutesToAssign: { average: avg(assign), median: sorted.length ? round1(sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2) : null },
    hoursToDone: { average: avg(done) },
    rating: {
      count,
      average: count ? round1(distribution.reduce((a, n, i) => a + n * (i + 1), 0) / count) : null,
      distribution,
      issues: [...issues].map(([issue, c]) => ({ issue, count: c })).sort((a, b) => b.count - a.count),
    },
    perDay: [...perDay].map(([date, v]) => ({ date, ...v })),
    byHour,
  }
}
