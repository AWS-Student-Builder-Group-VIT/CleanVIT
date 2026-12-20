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
  type OperationsAnalytics,
  type RequestStatus,
  type ReportDays,
  type Session,
  type StaffUser,
  type Student,
  type StudentTimetable,
  type TimetableEntryInput,
  type Supervisor,
  type TimeSlotConfig,
  type RoomUsage,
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
import { parseVtopTimetable, WEEKDAYS } from '../timetable/vtopTimetable'

// A fake backend that lives in localStorage, so the app works before Sohum's API is ready.
// It follows the same rules the real backend must enforce (block access, one open request per room).

const KEY = 'cleanvit-mock-db-v9' // v9: Superadmin, approvals, supervisor accounts, more blocks
export const MOCK_DB_KEY = KEY

type SupAccount = Supervisor & { password: string; isActive: boolean; mustChangePassword: boolean }

interface Db {
  students: Student[]
  supervisors: SupAccount[]
  roomChanges: { id: string; userId: string; toBlockId: string; toRoom: string; createdAt: string }[]
  cleaners: (StaffUser & { password: string; isActive: boolean })[]
  floorGroups: FloorGroupConfig[]
  timeSlots: TimeSlotConfig[]
  auditLogs: AuditLogItem[]
  requests: Omit<CleaningRequest, 'feedbackCount'>[]
  feedback: Feedback[]
  timetables: Record<string, StudentTimetable>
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
    supervisors: SEED_SUPERVISORS.map((x) => ({ ...x, isActive: true, mustChangePassword: false })),
    roomChanges: [{ id: 'rc-1', userId: 'stu-kabir', toBlockId: 'C', toRoom: '1108', createdAt: minsAgo(240) }],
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
      req('1036', 'stu-sahil', 'DONE', daysAgo(1, 16, 10), daysAgo(1, 16, 40), daysAgo(1, 17, 45), ['Full room', 'Washroom (Wing B)']),
      { ...req('1039', 'stu-sahil', 'ASSIGNED', minsAgo(85), minsAgo(60), null, ['Washroom (Wing A)'], 'The tap is leaking too', [{ date: localDate(), from: '10:00', to: '18:00' }, { date: localDate(1), from: '10:00', to: '12:00' }]), assignedCleanerId: 'cln-ramesh', assignedCleanerName: 'Ramesh Kumar', serviceType: 'ROOM_CLEANING', floor: 3, slotDate: localDate(), slotStart: '10:00', slotEnd: '10:30' },
      { ...req('1040', 'stu-rahul', 'PENDING', minsAgo(35), null, null, ['Full room'], 'Leaving the key with the warden', [{ date: localDate(), from: '14:00', to: '16:00' }, { date: localDate(1), from: '08:00', to: '10:00' }]), serviceType: 'ROOM_CLEANING', floor: 4, slotDate: localDate(), slotStart: '14:00', slotEnd: '14:30' },
      { ...req('1041', 'stu-arjun', 'PENDING', minsAgo(12), null, null, ['Dustbin (Wing B)'], '', [{ date: localDate(1), from: '08:00', to: '10:00' }]), serviceType: 'DUSTBIN_CLEANING', floor: 1, slotDate: localDate(), slotStart: '10:30', slotEnd: '11:00' },
      req('1038', 'stu-kabir', 'PENDING', minsAgo(20), null, null, ['Full room']),
      { ...req('1032', 'stu-dev', 'DONE', minsAgo(300), minsAgo(270), minsAgo(200), ['Full room']), rating: 2, ratingIssues: ['STILL_DIRTY'] },
      req('1033', 'stu-dev', 'ASSIGNED', minsAgo(150), minsAgo(95), null, ['Washroom (Wing A)']),
      { ...req('1034', 'stu-nikhil', 'DONE', minsAgo(400), minsAgo(380), minsAgo(320), ['Full room']), rating: 5 },
      { ...req('1035', 'stu-nikhil', 'NOT_DONE', daysAgo(1, 10, 0), daysAgo(1, 10, 30), daysAgo(1, 13, 0), ['Full room']), closeReason: 'Room was locked' },
      ...history(),
    ],
    timetables: {},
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
      const r = req(String(1000 + i), who[i % who.length]!, status, made, assigned, closed, [i % 3 ? 'Full room' : 'Washroom (Wing A)'])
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
    if (raw) {
      const db = JSON.parse(raw) as Db
      db.timetables ??= {}
      return db
    }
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
    const sup = db.supervisors.find((s) => s.id === id && s.isActive)
    if (sup) return { role, user: { id: sup.id, username: sup.username, name: sup.name, blockId: sup.blockId } }
  }
  if (role === 'superadmin' && id === SEED_SUPERADMIN.id) {
    const { password: _pw, ...user } = SEED_SUPERADMIN
    void _pw
    return { role, user }
  }
  throw new ApiError('Your session has ended. Sign in again.', 401)
}

/** Same rule as the server: this year's room cleanings for the room, not counting cancelled ones. */
function roomUsageIn(db: Db, blockId: string, roomNo: string): RoomUsage {
  const year = new Date().getFullYear()
  const used = db.requests.filter(
    (r) => r.blockId === blockId && r.roomNo === roomNo && (r.serviceType ?? 'ROOM_CLEANING') === 'ROOM_CLEANING' && r.status !== 'CANCELLED' && new Date(r.createdAt).getFullYear() === year,
  ).length
  return { year, used, limit: 3 * 52 }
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

/** The supervisor who just signed in with a temporary password and must set a new one. */
let mustChangeFor: string | null = null

const NO_BACKUP = { backupSlotDate: null, backupSlotStart: null, backupSlotEnd: null, doneCheckAt: null }

/** Same rule as the server: a slot is taken by a request booked in it or holding it as backup. */
function holdsSlot(r: Db['requests'][number], date: string, start: string) {
  if (r.status === 'CANCELLED' || r.status === 'NOT_DONE') return false
  return (r.slotDate === date && r.slotStart === start) || (r.backupSlotDate === date && r.backupSlotStart === start)
}

/** Today wasn't cleaned (or the student can't make it): use the backup slot, back in Pending. */
function moveToBackupIn(r: Db['requests'][number]) {
  if (!r.backupSlotDate || !r.backupSlotStart || !r.backupSlotEnd) throw new ApiError('This request has no backup slot left.', 409, 'NO_BACKUP_SLOT')
  const slot = { date: r.backupSlotDate, from: r.backupSlotStart, to: r.backupSlotEnd }
  Object.assign(r, { status: 'PENDING', slotDate: slot.date, slotStart: slot.from, slotEnd: slot.to, freeTimes: [slot] }, NO_BACKUP, {
    assignedAt: null,
    assignedCleanerId: null,
    assignedCleanerName: null,
    doneAt: null,
    completedAt: null,
    completedByRole: null,
    closeReason: null,
  })
}

function cancelIn(db: Db, r: Db['requests'][number], reason: string, by: 'student' | 'supervisor' | 'superadmin') {
  if (!['PENDING', 'ASSIGNED', 'CLEANING_PENDING'].includes(r.status)) throw new ApiError('This request is already closed.', 409)
  Object.assign(r, { status: 'CANCELLED', doneAt: new Date().toISOString(), closeReason: reason.trim().slice(0, 300) || null, completedByRole: by }, NO_BACKUP)
  save(db)
  return withCount(db, r)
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

  async loginSupervisor(username, password, portal) {
    await wait()
    const cleanUser = username.trim().toLowerCase()
    const db = load()
    const isDirector = SEED_SUPERADMIN.username.toLowerCase() === cleanUser && SEED_SUPERADMIN.password === password
    // Same rule as the server: each sign-in page takes only its own kind of account.
    if (portal === 'staff' && isDirector) throw new ApiError('This is a Superadmin account. Use the Superadmin sign-in.', 403, 'USE_DIRECTOR_LOGIN')
    if (isDirector) {
      const { password: _pw, ...user } = SEED_SUPERADMIN
      void _pw
      return { token: `mock.superadmin.${user.id}`, role: 'superadmin', user }
    }
    if (portal === 'director') {
      const known = db.cleaners.some((c) => c.username.toLowerCase() === cleanUser && c.password === password) || db.supervisors.some((s) => s.username.toLowerCase() === cleanUser && s.password === password)
      if (known) throw new ApiError('This is not a Superadmin account. Use the block supervisor sign-in.', 403, 'USE_STAFF_LOGIN')
      throw new ApiError('Wrong username or password.', 401)
    }
    // Housekeeper (cleaner) logins are switched off, same as the server.
    const sup = db.supervisors.find((s) => s.username.toLowerCase() === cleanUser && s.isActive)
    if (!sup || sup.password !== password) throw new ApiError('Wrong username or password.', 401)
    if (sup.mustChangePassword) {
      mustChangeFor = sup.id
      throw new ApiError('Set a new password to finish signing in.', 403, 'MUST_CHANGE_PASSWORD')
    }
    return { token: `mock.supervisor.${sup.id}`, role: 'supervisor', user: { id: sup.id, username: sup.username, name: sup.name, blockId: sup.blockId } }
  },

  async getSession(token) {
    const db = load()
    const who = whoami(db, token)
    return { token, ...who } as Session
  },

  async logout() {},

  async changePassword(currentPassword, newPassword) {
    await wait()
    const db = load()
    const sup = db.supervisors.find((s) => s.id === mustChangeFor)
    if (!sup) throw new ApiError('Your sign-in expired. Go back and sign in again with the temporary password.', 401)
    if (sup.password !== currentPassword) throw new ApiError('Current password is incorrect', 401)
    if (newPassword.length < 10) throw new ApiError('Password must be at least 10 characters long', 400)
    sup.password = newPassword
    sup.mustChangePassword = false
    mustChangeFor = null
    save(db)
  },

  async getBlocks() {
    return SEED_BLOCKS
  },

  async getTimetable(token) {
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student') throw new ApiError('Only students can access a personal timetable.', 403)
    return db.timetables[who.user.id] ?? null
  },

  async importTimetable(token, input) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student') throw new ApiError('Only students can import a personal timetable.', 403)

    let parsed
    try {
      parsed = parseVtopTimetable(input.sourceText)
    } catch (error) {
      throw new ApiError(error instanceof Error ? error.message : 'Could not read this VTOP timetable.', 400, 'INVALID_TIMETABLE')
    }
    if (parsed.unknownSlotCodes.length > 0) {
      throw new ApiError(parsed.warnings[0] ?? 'The timetable contains unsupported VIT slot codes.', 400, 'UNKNOWN_SLOT_CODES')
    }

    const now = new Date()
    const entries = parsed.entries.map((entry, index) => ({
      id: 'mock-timetable-' + now.getTime() + '-' + index,
      ...entry,
    }))
    const timetable: StudentTimetable = {
      id: 'mock-timetable-' + who.user.id,
      semester: input.semester?.trim() || null,
      source: 'VTOP',
      importedAt: now.toISOString(),
      courseCount: parsed.courseCount,
      sessionCount: entries.length,
      entries,
    }
    db.timetables[who.user.id] = timetable
    save(db)
    return timetable
  },

  async saveTimetableEntries(token, input: TimetableEntryInput[]) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student') throw new ApiError('Only students can edit a personal timetable.', 403)

    const existing = db.timetables[who.user.id]
    if (!existing) throw new ApiError('Import a timetable before editing its class slots.', 404)

    const seen = new Set<string>()
    for (const entry of input) {
      if (
        !entry.courseCode.trim() ||
        !entry.courseTitle.trim() ||
        entry.dayOfWeek < 1 ||
        entry.dayOfWeek > 5 ||
        entry.startMinute < 0 ||
        entry.endMinute > 1440 ||
        entry.endMinute <= entry.startMinute
      ) {
        throw new ApiError('Each class needs a course, weekday, and valid start/end time.', 400, 'INVALID_TIMETABLE_ENTRY')
      }
      const key = [entry.courseCode, entry.slotCode, entry.dayOfWeek, entry.startMinute].join(':')
      if (seen.has(key)) throw new ApiError('The same class slot appears more than once.', 400, 'DUPLICATE_TIMETABLE_ENTRY')
      seen.add(key)
    }

    const now = new Date()
    const entries = input.map((entry, index) => ({
      id: 'mock-timetable-edit-' + now.getTime() + '-' + index,
      ...entry,
      dayLabel: WEEKDAYS[entry.dayOfWeek - 1]!.label,
    }))
    const timetable: StudentTimetable = {
      ...existing,
      source: existing.source.includes('VTOP') ? 'VTOP + manual edits' : 'MANUAL',
      importedAt: now.toISOString(),
      courseCount: new Set(entries.map((entry) => entry.courseCode + ':' + entry.courseTitle)).size,
      sessionCount: entries.length,
      entries,
    }
    db.timetables[who.user.id] = timetable
    save(db)
    return timetable
  },

  async deleteTimetable(token) {
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student') throw new ApiError('Only students can access a personal timetable.', 403)
    delete db.timetables[who.user.id]
    save(db)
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
            holdsSlot(r, date, s.startTime)
          )
        }).length
        const available = Math.max(0, maxCapacity - occupied)
        return { id: s.id, label: s.label, startTime: s.startTime, endTime: s.endTime, occupied, maxCapacity, available, isFull: available === 0 }
      }),
    }
  },

  async createRequest(token, { serviceType = 'ROOM_CLEANING', floor: inputFloor, slotDate, slotStart, slotEnd, backupSlotDate, backupSlotStart, backupSlotEnd, areas, note, freeTimes, parentRequestId }) {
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

    if (backupSlotDate && slotDate && backupSlotDate <= slotDate) throw new ApiError('The backup slot must be on a later day than the first slot.', 400, 'BACKUP_SLOT_DAY')
    for (const [date, start] of [[slotDate, slotStart], [backupSlotDate, backupSlotStart]]) {
      if (!date || !start) continue
      const occupied = db.requests.filter((r) => {
        const rFloor = r.floor ?? extractFloor(r.roomNo || '101')
        return r.blockId === s.blockId && rFloor >= minF && rFloor <= maxF && holdsSlot(r, date, start)
      }).length
      if (occupied >= maxCapacity) {
        throw new ApiError(`Time slot ${start} is full for ${cfg?.name ?? range.name} (${occupied}/${maxCapacity}).`, 409, 'SLOT_FULL')
      }
    }

    if (serviceType === 'ROOM_CLEANING') {
      const usage = roomUsageIn(db, s.blockId, s.roomNo)
      if (usage.used >= usage.limit) throw new ApiError(`This room has used all ${usage.limit} room cleanings for ${usage.year}.`, 409, 'YEARLY_LIMIT_REACHED')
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
      backupSlotDate: backupSlotDate ?? null,
      backupSlotStart: backupSlotStart ?? null,
      backupSlotEnd: backupSlotEnd ?? null,
      doneCheckAt: null,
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
    const staff = who.role === 'supervisor' || who.role === 'superadmin'
    return { ...withCount(db, r), roomUsage: staff && r.serviceType !== 'CORRIDOR_CLEANING' ? roomUsageIn(db, r.blockId, r.roomNo) : null }
  },

  async roomUsage(token) {
    await wait(100)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student' || !who.user.blockId || !who.user.roomNo) throw new ApiError('Add your block and room first.')
    return roomUsageIn(db, who.user.blockId, who.user.roomNo)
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
    Object.assign(r, NO_BACKUP)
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
    Object.assign(r, NO_BACKUP)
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

  async supervisorInsights(token, days, blockId) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    return computeInsights(db.requests.filter(inScope(who, blockId)), days)
  },

  async supervisorAnalytics(token, params) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    const days = params.days ?? 7
    const todayStart = Date.parse(istDate(Date.now()) + 'T00:00:00Z') - IST
    const fromMs = params.from ? Date.parse(params.from + 'T00:00:00Z') - IST : todayStart - (days - 1) * 86_400_000
    const toMs = params.to ? Date.parse(params.to + 'T23:59:59Z') - IST : Date.now()
    const rows = db.requests.filter(inScope(who, params.blockId)).filter((r) => {
      const t = Date.parse(r.createdAt)
      return t >= fromMs && t <= toMs
    })
    return computeMockAnalytics(rows, istDate(fromMs), istDate(toMs), days)
  },

  async supervisorReport(token, days, blockId, range) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    // Same range as supervisorAnalytics, so the Excel matches the dashboard.
    const IST = 5.5 * 3_600_000
    const span = range?.days ?? days
    const fromMs = range?.from && range.to ? Date.parse(range.from + 'T00:00:00Z') - IST : windowStart(span)
    const toMs = range?.from && range.to ? Date.parse(range.to + 'T23:59:59Z') - IST : Date.now()
    return db.requests
      .filter((r) => inScope(who, blockId)(r) && Date.parse(r.createdAt) >= fromMs && Date.parse(r.createdAt) <= toMs)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => ({ ...withCount(db, r), blockName: blockName(r.blockId) }))
  },

  async supervisorRequests(token, blockId) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    // Same order as the backend: pending first (oldest first), then everything else newest first.
    return db.requests
      .filter(inScope(who, blockId))
      .sort((a, b) => {
        const ap = a.status === 'PENDING' ? 0 : 1
        const bp = b.status === 'PENDING' ? 0 : 1
        if (ap !== bp) return ap - bp
        return ap === 0 ? a.createdAt.localeCompare(b.createdAt) : newest(a, b)
      })
      .map((r) => withCount(db, r))
  },

  async cancelRequest(token, id, reason) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    return cancelIn(db, r, reason, 'student')
  },

  async skipToday(token, id, reason) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (!reason.trim()) throw new ApiError('Say why you cannot make it today.')
    if (!['PENDING', 'ASSIGNED', 'CLEANING_PENDING'].includes(r.status)) throw new ApiError('This request is already closed.', 409)
    moveToBackupIn(r)
    save(db)
    return withCount(db, r)
  },

  async dayCheck(token, id, done) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    const now = new Date().toISOString()
    if (done) {
      if (r.status === 'DONE') Object.assign(r, NO_BACKUP)
      else if (r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING') {
        Object.assign(r, { status: 'DONE', doneAt: now, completedByRole: 'student', completedAt: now }, NO_BACKUP)
      } else throw new ApiError('This request is already closed.', 409)
    } else {
      if (r.status === 'DONE' && !r.doneCheckAt) throw new ApiError('This request is already closed.', 409)
      moveToBackupIn(r)
    }
    save(db)
    return withCount(db, r)
  },

  async supervisorCancel(token, id, reason) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || !wardenOf(who, r.blockId)) throw new ApiError('Request not found.', 404)
    if (!reason.trim()) throw new ApiError('Say why you are cancelling it.')
    return cancelIn(db, r, reason, who.role === 'superadmin' ? 'superadmin' : 'supervisor')
  },

  async couldNotComplete(token, id, reason) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || !wardenOf(who, r.blockId)) throw new ApiError('Request not found.', 404)
    if (r.status !== 'ASSIGNED') throw new ApiError('Only assigned requests can be marked as not cleaned.', 409)
    if (!reason.trim()) throw new ApiError('Say why it could not be cleaned.')
    r.status = 'NOT_DONE'
    r.doneAt = new Date().toISOString()
    Object.assign(r, NO_BACKUP)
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

  async supervisorCleaners(token, blockId) {
    await wait(100)
    const db = load()
    const who = whoami(db, token)
    const block = who.role === 'superadmin' ? blockId : who.role === 'supervisor' ? who.user.blockId : null
    if (who.role !== 'supervisor' && who.role !== 'superadmin') throw new ApiError('Supervisors only.', 403)
    return db.cleaners
      .filter((c) => c.isActive && (!block || !c.blockId || c.blockId === block))
      .map((c) => ({
        id: c.id,
        name: c.name,
        username: c.username,
        blockId: c.blockId,
        activeCount: db.requests.filter((r) => r.assignedCleanerId === c.id && (r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING')).length,
      }))
  },

  async assignRequest(token, id, worker) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || !wardenOf(who, r.blockId)) throw new ApiError('Request not found.', 404)
    if (r.status !== 'PENDING') throw new ApiError('This request is already assigned.', 409)
    if (r.slotDate && r.slotEnd && new Date(`${r.slotDate.slice(0, 10)}T${r.slotEnd}`).getTime() <= Date.now()) {
      throw new ApiError('This slot has already ended. Ask the student to request again.', 409, 'SLOT_PASSED')
    }
    r.status = 'ASSIGNED'
    r.assignedAt = new Date().toISOString()
    r.workerName = worker?.name.trim() || null
    r.workerEmpId = worker?.empId.trim() || null
    save(db)
    return withCount(db, r)
  },

  async reassignRequest(token, id, cleanerId) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || !wardenOf(who, r.blockId)) throw new ApiError('Request not found.', 404)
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
    if (!r || !wardenOf(who, r.blockId)) throw new ApiError('Request not found.', 404)
    r.status = 'DONE'
    r.doneAt = new Date().toISOString()
    r.completedByRole = 'supervisor'
    r.completedAt = r.doneAt
    // With a backup slot still held, ask the student before letting it go.
    r.doneCheckAt = r.backupSlotDate ? r.doneAt : null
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
      ...db.supervisors.map((s) => ({
        id: s.id,
        role: 'supervisor' as const,
        name: s.name,
        username: s.username,
        blockId: s.blockId,
        blockName: SEED_BLOCKS.find((b) => b.id === s.blockId)?.name ?? null,
        isActive: s.isActive,
        mustChangePassword: s.mustChangePassword,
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
      activeSupervisors: db.supervisors.filter((s) => s.isActive).length,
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

  async directorOverview(token, days) {
    await wait(150)
    const db = load()
    if (whoami(db, token).role !== 'superadmin') throw new ApiError('Request not found.', 404)
    const since = windowStart(days)
    const rows = db.requests.filter((r) => Date.parse(r.createdAt) >= since)
    const summary = (blockId?: string) => {
      const mine = blockId ? rows.filter((r) => r.blockId === blockId) : rows
      const done = mine.filter((r) => r.status === 'DONE' || r.status === 'UNCONFIRMED').length
      const failed = mine.filter((r) => r.status === 'NOT_DONE' || r.status === 'REPORTED_UNCLEANED').length
      const ratings = mine.flatMap((r) => (r.rating ? [r.rating] : []))
      const assign = mine.flatMap((r) => (r.assignedAt ? [(Date.parse(r.assignedAt) - Date.parse(r.createdAt)) / 60000] : []))
      const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null)
      const sorted = [...assign].sort((a, b) => a - b)
      const mid = Math.floor(sorted.length / 2)
      const median = sorted.length ? Math.round((sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10 : null
      const reply = mine.flatMap((r) =>
        r.completedByRole === 'student' && r.assignedAt && r.completedAt ? [(Date.parse(r.completedAt) - Date.parse(r.assignedAt)) / 60000] : [],
      )
      const inBlock = <T extends { blockId: string | null }>(x: T) => !blockId || x.blockId === blockId
      return {
        requests: mine.length,
        done,
        open: mine.filter((r) => isOpen(r.status)).length,
        failed,
        doneRate: done + failed ? Math.round((done / (done + failed)) * 100) : null,
        avgRating: avg(ratings),
        ratedCount: ratings.length,
        lowRatings: ratings.filter((x) => x <= 2).length,
        avgAssignMinutes: avg(assign),
        medianAssignMinutes: median,
        slowestAssignMinutes: sorted.length ? Math.round(sorted[sorted.length - 1] * 10) / 10 : null,
        avgStudentResponseMinutes: avg(reply),
        studentConfirmed: reply.length,
        noStudentReply: mine.filter((r) => r.status === 'UNCONFIRMED').length,
        supervisors: db.supervisors.filter((x) => x.isActive && inBlock(x)).length,
        cleaners: db.cleaners.filter((x) => x.isActive && (blockId ? x.blockId === blockId : true)).length,
        pendingApprovals: db.students.filter((x) => x.profileStatus === 'PENDING_APPROVAL' && inBlock(x)).length,
      }
    }
    return { days, totals: summary(), blocks: SEED_BLOCKS.map((b) => ({ blockId: b.id, blockName: b.name, ...summary(b.id) })) }
  },

  async supervisors(token) {
    await wait(100)
    const db = load()
    directorOnly(db, token)
    return db.supervisors.map(({ password: _pw, ...s }) => ({ ...s, blockName: blockName(s.blockId ?? '') }))
  },

  async createSupervisor(token, { username, name, blockId }) {
    await wait()
    const db = load()
    directorOnly(db, token)
    if ([...db.supervisors, ...db.cleaners, SEED_SUPERADMIN].some((x) => x.username.toLowerCase() === username.trim().toLowerCase())) {
      throw new ApiError('That username is already taken.', 409, 'USERNAME_EXISTS')
    }
    const temporaryPassword = tempPassword()
    db.supervisors.push({ id: `sup-${Date.now().toString(36)}`, username: username.trim(), name: name.trim(), blockId, password: temporaryPassword, isActive: true, mustChangePassword: true })
    save(db)
    return { temporaryPassword }
  },

  async resetSupervisorPassword(token, id) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const sup = db.supervisors.find((s) => s.id === id)
    if (!sup) throw new ApiError('Request not found.', 404)
    sup.password = tempPassword()
    sup.mustChangePassword = true
    save(db)
    return { temporaryPassword: sup.password }
  },

  async setUserActive(token, id, isActive) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const user = db.supervisors.find((s) => s.id === id) ?? db.cleaners.find((c) => c.id === id)
    if (!user) throw new ApiError('Request not found.', 404)
    user.isActive = isActive
    save(db)
  },

  async importStudents(token, rows) {
    await wait()
    const db = load()
    directorOnly(db, token)
    let created = 0
    let updated = 0
    let skipped = 0
    for (const row of rows) {
      const block = SEED_BLOCKS.find((b) => b.id.toLowerCase() === row.block.trim().toLowerCase() || b.name.toLowerCase() === row.block.trim().toLowerCase())
      if (!block || !isVitEmail(row.email.trim().toLowerCase())) {
        skipped++
        continue
      }
      const email = row.email.trim().toLowerCase()
      const existing = db.students.find((s) => s.email === email)
      if (existing) {
        Object.assign(existing, { name: row.name.trim(), blockId: block.id, roomNo: row.room.trim(), profileStatus: 'VERIFIED' })
        updated++
      } else {
        db.students.push({ id: `stu-${Date.now().toString(36)}${created}`, name: row.name.trim(), email, blockId: block.id, roomNo: row.room.trim(), profileStatus: 'VERIFIED' })
        created++
      }
    }
    save(db)
    return { created, updated, skipped }
  },

  async importRooms(token, rows) {
    await wait()
    directorOnly(load(), token)
    // The demo has no room list to fill; count what a real import would do.
    const known = rows.filter((r) => SEED_BLOCKS.some((b) => b.id.toLowerCase() === r.block.trim().toLowerCase() || b.name.toLowerCase() === r.block.trim().toLowerCase()))
    return { created: known.length, updated: 0, skipped: rows.length - known.length }
  },

  async superadminStudents(token, params = {}) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const q = (params.q ?? '').trim().toLowerCase()
    const items = db.students
      .filter((s) => (!params.blockId || s.blockId === params.blockId) && (!q || s.name.toLowerCase().includes(q) || (s.email ?? '').toLowerCase().includes(q)))
      .map((s) => ({
        id: s.id,
        name: s.name,
        email: s.email,
        regNo: null,
        blockId: s.blockId,
        blockName: s.blockId ? blockName(s.blockId) : null,
        roomId: s.roomNo ? `${s.blockId}-${s.roomNo}` : null,
        roomNumber: s.roomNo,
        isActive: true,
        createdAt: new Date().toISOString(),
      }))
    return { items, page: params.page ?? 1, pageSize: params.pageSize ?? 50, total: items.length }
  },
  async superadminCreateStudent(token, input) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const b = SEED_BLOCKS.find((x) => x.id.toLowerCase() === input.block.trim().toLowerCase() || x.name.toLowerCase() === input.block.trim().toLowerCase())
    if (!b) throw new ApiError('Block not found.', 404)
    const student: Student = {
      id: `stu-${db.nextId++}`,
      name: input.name.trim(),
      email: input.email.trim().toLowerCase(),
      blockId: b.id,
      roomNo: input.room.trim().toUpperCase(),
      profileStatus: 'VERIFIED',
    }
    db.students.push(student)
    save(db)
    return {
      id: student.id,
      name: student.name,
      email: student.email,
      regNo: input.regNo ?? null,
      blockId: student.blockId,
      blockName: b.name,
      roomId: `${b.id}-${student.roomNo}`,
      roomNumber: student.roomNo,
      isActive: true,
      createdAt: new Date().toISOString(),
    }
  },
  async superadminUpdateStudent(token, id, input) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const s = db.students.find((x) => x.id === id)
    if (!s) throw new ApiError('Student not found.', 404)
    if (input.name) s.name = input.name.trim()
    if (input.email) s.email = input.email.trim().toLowerCase()
    if (input.block) {
      const b = SEED_BLOCKS.find((x) => x.id.toLowerCase() === input.block!.trim().toLowerCase() || x.name.toLowerCase() === input.block!.trim().toLowerCase())
      if (!b) throw new ApiError('Block not found.', 404)
      s.blockId = b.id
    }
    if (input.room) s.roomNo = input.room.trim().toUpperCase()
    save(db)
    return {
      id: s.id,
      name: s.name,
      email: s.email,
      regNo: input.regNo ?? null,
      blockId: s.blockId,
      blockName: s.blockId ? blockName(s.blockId) : null,
      roomId: s.roomNo ? `${s.blockId}-${s.roomNo}` : null,
      roomNumber: s.roomNo,
      isActive: input.isActive ?? true,
      createdAt: new Date().toISOString(),
    }
  },
  async superadminDeleteStudent(token, id) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    db.students = db.students.filter((x) => x.id !== id)
    save(db)
  },
  async superadminImportStudents(token, rows) {
    const res = await this.importStudents(token, rows)
    return { succeeded: res.created + res.updated, failed: [] }
  },
  async superadminSupervisors(token) {
    const list = await this.supervisors(token)
    return list.map((s) => ({ ...s, email: s.username ? `${s.username}@vit.ac.in` : null, blocks: s.blockId ? [{ id: s.blockId, name: s.blockName ?? s.blockId }] : [] }))
  },
  async superadminCreateSupervisor(token, input) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const id = `sup-${db.nextId++}`
    const primary = input.blockIds[0] ?? null
    const temporaryPassword = `Sup@${Math.floor(100000 + Math.random() * 900000)}`
    const sup: SupAccount = { id, username: input.username.trim(), name: input.name.trim(), blockId: primary, password: temporaryPassword, isActive: true, mustChangePassword: true }
    db.supervisors.push(sup)
    save(db)
    return {
      id: sup.id,
      username: sup.username,
      email: input.email ? input.email.trim().toLowerCase() : null,
      name: sup.name,
      blockId: primary,
      blockName: primary ? blockName(primary) : null,
      blocks: input.blockIds.map((bid) => ({ id: bid, name: blockName(bid) })),
      isActive: true,
      mustChangePassword: true,
      temporaryPassword,
    }
  },
  async superadminUpdateSupervisor(token, id, input) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const sup = db.supervisors.find((x) => x.id === id)
    if (!sup) throw new ApiError('Supervisor not found.', 404)
    if (input.name) sup.name = input.name.trim()
    if (input.blockIds?.length) sup.blockId = input.blockIds[0]!
    if (input.isActive !== undefined) sup.isActive = input.isActive
    save(db)
    return {
      id: sup.id,
      username: sup.username,
      email: input.email ?? null,
      name: sup.name,
      blockId: sup.blockId,
      blockName: sup.blockId ? blockName(sup.blockId) : null,
      blocks: (input.blockIds ?? (sup.blockId ? [sup.blockId] : [])).map((bid) => ({ id: bid, name: blockName(bid) })),
      isActive: sup.isActive,
      mustChangePassword: false,
    }
  },
  async superadminDeleteSupervisor(token, id) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    db.supervisors = db.supervisors.filter((x) => x.id !== id)
    save(db)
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
/** India midnight `days - 1` days ago, like the server's windowStart. */
const windowStart = (days: number) => Date.parse(istDate(Date.now()) + 'T00:00:00Z') - IST - (days - 1) * 86_400_000
const blockName = (id: string) => SEED_BLOCKS.find((b) => b.id === id)?.name ?? id

/** Requests a staff member may see: a supervisor their own block; the Director all, or one block. */
function inScope(who: Who, blockId?: string) {
  if (who.role === 'superadmin') return (r: Db['requests'][number]) => !blockId || r.blockId === blockId
  if (who.role === 'supervisor') return (r: Db['requests'][number]) => r.blockId === who.user.blockId
  throw new ApiError('Request not found.', 404)
}

/** Warden controls: the Director anywhere, a supervisor in their own block. */
const wardenOf = (who: Who, blockId: string) => who.role === 'superadmin' || (who.role === 'supervisor' && who.user.blockId === blockId)

function directorOnly(db: Db, token: string) {
  if (whoami(db, token).role !== 'superadmin') throw new ApiError('Request not found.', 404)
}

/** Like the server's one-time passwords: easy to read out, hard to guess. */
function tempPassword() {
  const abc = 'ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789'
  const bytes = crypto.getRandomValues(new Uint8Array(12))
  return Array.from(bytes, (b) => abc[b % abc.length]).join('')
}
const istDate = (iso: string | number) => new Date(new Date(iso).getTime() + IST).toISOString().slice(0, 10)

function computeMockAnalytics(rows: Db['requests'], from: string, to: string, days: number): OperationsAnalytics {
  const round2 = (n: number) => Math.round(n * 100) / 100
  const round1 = (n: number) => Math.round(n * 10) / 10
  let completed = 0
  let pending = 0
  let inProgress = 0
  let unassigned = 0
  let cancelled = 0
  let failed = 0
  let assignedEligible = 0
  const responseMins: number[] = []
  const resolutionMins: number[] = []
  const blockCounts = new Map<string, number>()
  const catCounts = new Map<string, number>()
  const roomMap = new Map<string, { blockName: string; roomNumber: string; total: number; completed: number; pending: number; cancelled: number; failed: number; mins: number[] }>()
  const workerMap = new Map<string, { workerKey: string; workerName: string; workerEmpId: string | null; assigned: number; completed: number; pending: number; cancelled: number; failed: number; mins: number[] }>()
  const byHour = Array<number>(24).fill(0)
  const byWd = Array<number>(7).fill(0)
  const heatmap = Array.from({ length: 7 }, () => Array<number>(24).fill(0))
  const perDay = new Map<string, { requests: number; completed: number }>()
  const history: OperationsAnalytics['assignmentHistory'] = []

  for (const r of rows) {
    const isDone = r.status === 'DONE' || r.status === 'UNCONFIRMED'
    const isCancel = r.status === 'CANCELLED'
    const isFail = r.status === 'NOT_DONE' || r.status === 'REPORTED_UNCLEANED'
    const isPend = r.status === 'PENDING'
    const isProg = r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING'
    if (isDone) completed++
    else if (isPend) pending++
    else if (isProg) inProgress++
    else if (isCancel) cancelled++
    else if (isFail) failed++

    const wName = r.workerName ?? r.assignedCleanerName ?? null
    const wEmp = r.workerEmpId ?? null
    const hasWorker = Boolean(r.assignedAt || wName || wEmp)
    if (isPend && !hasWorker) unassigned++
    if (!isCancel && hasWorker) assignedEligible++
    if (r.assignedAt) responseMins.push(Math.max(0, (Date.parse(r.assignedAt) - Date.parse(r.createdAt)) / 60000))
    if (isDone && r.doneAt) resolutionMins.push(Math.max(0, (Date.parse(r.doneAt) - Date.parse(r.createdAt)) / 60000))

    blockCounts.set(r.blockId, (blockCounts.get(r.blockId) ?? 0) + 1)
    const cat = r.areas.some((a) => a.toLowerCase().includes('washroom'))
      ? 'Washroom'
      : r.serviceType === 'DUSTBIN_CLEANING'
        ? 'Dustbin Cleaning'
        : r.serviceType === 'CORRIDOR_CLEANING'
          ? 'Corridor Cleaning'
          : 'Room Cleaning'
    catCounts.set(cat, (catCounts.get(cat) ?? 0) + 1)

    const rk = `${r.blockId}-${r.roomNo}`
    const rm = roomMap.get(rk) ?? { blockName: r.blockId, roomNumber: r.roomNo, total: 0, completed: 0, pending: 0, cancelled: 0, failed: 0, mins: [] as number[] }
    rm.total++
    if (isDone) {
      rm.completed++
      if (r.doneAt) rm.mins.push(Math.max(0, (Date.parse(r.doneAt) - Date.parse(r.assignedAt ?? r.createdAt)) / 60000))
    } else if (isPend || isProg) rm.pending++
    else if (isCancel) rm.cancelled++
    else if (isFail) rm.failed++
    roomMap.set(rk, rm)

    if (hasWorker) {
      const wk = wEmp || wName || 'worker'
      const w = workerMap.get(wk) ?? { workerKey: wk, workerName: wName || 'Housekeeper', workerEmpId: wEmp, assigned: 0, completed: 0, pending: 0, cancelled: 0, failed: 0, mins: [] as number[] }
      w.assigned++
      if (isDone) {
        w.completed++
        if (r.assignedAt && r.doneAt) w.mins.push(Math.max(0, (Date.parse(r.doneAt) - Date.parse(r.assignedAt)) / 60000))
      } else if (isCancel) w.cancelled++
      else if (isFail) w.failed++
      else w.pending++
      workerMap.set(wk, w)
      if (r.assignedAt) {
        history.push({ id: `h-${r.id}`, requestId: r.id, roomLabel: rk, workerName: w.workerName, workerEmpId: wEmp, assignedAt: r.assignedAt, endedAt: r.doneAt, status: isDone ? 'COMPLETED' : isCancel ? 'CANCELLED' : isFail ? 'FAILED' : 'ACTIVE' })
      }
    }

    const ist = new Date(Date.parse(r.createdAt) + IST)
    const hr = ist.getUTCHours()
    const wd = ist.getUTCDay() === 0 ? 6 : ist.getUTCDay() - 1
    byHour[hr] = (byHour[hr] ?? 0) + 1
    byWd[wd] = (byWd[wd] ?? 0) + 1
    heatmap[wd]![hr] = (heatmap[wd]![hr] ?? 0) + 1
    const dk = istDate(r.createdAt)
    const dBucket = perDay.get(dk) ?? { requests: 0, completed: 0 }
    dBucket.requests++
    if (isDone) dBucket.completed++
    perDay.set(dk, dBucket)
  }

  const total = rows.length
  const eligible = total - cancelled
  const avg = (xs: number[]) => (xs.length ? round1(xs.reduce((a, b) => a + b, 0) / xs.length) : null)
  const byRoom = [...roomMap.entries()].map(([roomKey, rm]) => ({
    roomKey,
    blockName: rm.blockName,
    roomNumber: rm.roomNumber,
    total: rm.total,
    completed: rm.completed,
    pending: rm.pending,
    cancelled: rm.cancelled,
    failed: rm.failed,
    repeated: Math.max(0, rm.total - 1),
    avgCompletionMinutes: avg(rm.mins),
    completionRate: rm.total - rm.cancelled > 0 ? round2((rm.completed / (rm.total - rm.cancelled)) * 100) : null,
  })).sort((a, b) => b.total - a.total)

  const totalAssigns = [...workerMap.values()].reduce((s, w) => s + w.assigned, 0)
  const byWorker = [...workerMap.values()].map((w) => ({
    workerKey: w.workerKey,
    workerName: w.workerName,
    workerEmpId: w.workerEmpId,
    assigned: w.assigned,
    completed: w.completed,
    pending: w.pending,
    cancelled: w.cancelled,
    failed: w.failed,
    reassignedOut: 0,
    reassignedIn: 0,
    avgCompletionMinutes: avg(w.mins),
    completionRate: w.assigned - w.cancelled > 0 ? round2((w.completed / (w.assigned - w.cancelled)) * 100) : null,
    workloadPct: totalAssigns > 0 ? round2((w.assigned / totalAssigns) * 100) : 0,
  })).sort((a, b) => b.assigned - a.assigned)

  const categories = [...catCounts.entries()].map(([category, count]) => ({ category, count, percentage: total > 0 ? round2((count / total) * 100) : 0 })).sort((a, b) => b.count - a.count)
  const daysNames = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun']
  return {
    range: { from, to, days },
    overview: {
      totalRequests: total,
      completed,
      pending,
      inProgress,
      unassigned,
      cancelled,
      failed,
      eligible,
      completionRate: eligible > 0 ? round2((completed / eligible) * 100) : null,
      assignmentRate: eligible > 0 ? round2((assignedEligible / eligible) * 100) : null,
      reassignmentRate: 0,
      avgResponseMinutes: avg(responseMins),
      medianResponseMinutes: avg(responseMins),
      avgResolutionMinutes: avg(resolutionMins),
    },
    roomsSummary: {
      totalRoomsRequesting: byRoom.length,
      avgRequestsPerRoom: byRoom.length > 0 ? round2(total / byRoom.length) : 0,
      topCategory: categories[0]?.category ?? null,
      byBlock: [...blockCounts.entries()].map(([blockName, count]) => ({ blockName, count, percentage: total > 0 ? round2((count / total) * 100) : 0 })),
      demandBuckets: [
        { label: '1 request', rooms: byRoom.filter((r) => r.total === 1).length },
        { label: '2–3 requests', rooms: byRoom.filter((r) => r.total >= 2 && r.total <= 3).length },
        { label: '4+ requests', rooms: byRoom.filter((r) => r.total >= 4).length },
      ],
    },
    workersSummary: {
      totalActiveWorkers: byWorker.length,
      totalAssignments: totalAssigns,
      unassignedCount: unassigned,
      overallCompletionRate: totalAssigns > 0 ? round2((byWorker.reduce((s, w) => s + w.completed, 0) / totalAssigns) * 100) : null,
      avgWorkload: byWorker.length > 0 ? round1(totalAssigns / byWorker.length) : 0,
      highestWorkloadWorker: byWorker[0] ? { name: byWorker[0].workerName, count: byWorker[0].assigned, workloadPct: byWorker[0].workloadPct } : null,
      workersWithPending: byWorker.filter((w) => w.pending > 0).length,
    },
    categories,
    time: {
      perDay: [...perDay.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([date, v]) => ({ date, ...v })),
      byHour,
      byWeekday: daysNames.map((day, idx) => ({ day, count: byWd[idx] ?? 0 })),
      heatmap,
      peakHour: byHour.reduce((best, v, h) => (v > (byHour[best] ?? 0) ? h : best), 0),
      avgDailyRequests: round1(total / Math.max(1, days)),
      avgDailyCompletions: round1(completed / Math.max(1, days)),
    },
    bottlenecks: [],
    byRoom,
    byWorker,
    assignmentHistory: history,
  }
}

/** Same numbers as the server's /supervisor/insights, worked out from the demo data. */
function computeInsights(rows: Db['requests'], days: ReportDays): Insights {
  const todayStart = Date.parse(istDate(Date.now()) + 'T00:00:00Z') - IST
  const since = todayStart - (days - 1) * 86_400_000
  const inWindow = rows.filter((r) => new Date(r.createdAt).getTime() >= since)
  const totals = { requests: inWindow.length, done: 0, unconfirmed: 0, couldNotComplete: 0, expired: 0, cancelled: 0, cancelledByStaff: 0, open: 0 }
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
    else if (r.status === 'CANCELLED') {
      totals.cancelled++
      if (r.completedByRole === 'supervisor' || r.completedByRole === 'superadmin') totals.cancelledByStaff++
    } else if (r.status === 'NOT_DONE') r.closeReason?.startsWith('No housekeeper') ? totals.expired++ : totals.couldNotComplete++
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
