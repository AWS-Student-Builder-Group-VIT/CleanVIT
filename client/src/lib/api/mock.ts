import {
  isCleaned,
  isOpen,
  type ActivityKind,
  type AuditLogItem,
  type Block,
  type CampusBlock,
  type StudentAccount,
  type ImportSummary,
  type NewPassword,
  type SupervisorAccount,
  type CleaningRequest,
  type AlertKind,
  type Feedback,
  type StudentAlert,
  type FloorGroup,
  type FloorGroupConfig,
  type FreeTime,
  type Insights,
  type ManagedUser,
  type OperationsAnalytics,
  type RequestStatus,
  type ReportRange,
  type Session,
  type StaffUser,
  type Student,
  type StudentTimetable,
  type TimetableEntryInput,
  type Supervisor,
  type TimeSlotConfig,
  type RoomUsage,
  type StaffMember,
  type RoomTimetable,
} from '@/lib/types'
import { isVitEmail, localDate, VIT_EMAIL_DOMAIN, tooSoonToBook } from '@/lib/utils'
import {
  DEFAULT_SLOTS,
  getFloorGroup,
  SEED_BLOCKS,
  SEED_GROUND_IS_1,
  SEED_CLEANERS,
  SEED_STUDENTS,
  SEED_SUPERADMIN,
  SEED_SUPERVISORS,
} from './seed'
import { blockLabel, blockNameProblem, blockUsername, cleanBlockName as cleanBlock, floorFinder, floorName, floorOf, hostelOf, isHostel, parseFloor, parseFloors, roomChecker, roomNumberProblem } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { bedsProblem, empIdProblem, nameProblem, regNoProblem } from '@/lib/limits'
import { classifySentiment } from '@/lib/sentiment'
import { slotAhead } from '@/lib/slots'
import { ApiError, type Api } from './types'
import { parseVtopTimetable, WEEKDAYS } from '../timetable/vtopTimetable'

const autoSentiment = (text: string): 'good' | 'bad' | null => {
  const s = classifySentiment(text)
  return s === 'GOOD' ? 'good' : s === 'BAD' ? 'bad' : null
}

// A fake backend that lives in localStorage, so the app works before Sohum's API is ready.
// It follows the same rules the real backend must enforce (block access, one open request per room).

const KEY = 'cleanvit-mock-db-v16' // v16: staff have emails. v15: a repeat request and an unhappy message. v14: floors for cleaning staff. v13: MH and LH blocks, saved floors and room types (v10 to v12 were used by an unmerged version)
export const MOCK_DB_KEY = KEY

type SupAccount = Supervisor & { password: string; isActive: boolean; mustChangePassword: boolean; blockIds?: string[]; email?: string | null; signedIn?: boolean; lastLoginAt?: string }

interface Db {
  blocks: (Block & { closedAt: string | null; supervisorUsername: string })[]
  /** Room numbers in each block. */
  rooms: Record<string, string[]>
  /** Beds by "blockId|room"; missing means not filled in yet. */
  beds: Record<string, number>
  /** Floors by "blockId|room", where they are not what the number says. */
  floors: Record<string, number>
  types: Record<string, string>
  students: (Student & { regNo?: string | null; isActive?: boolean })[]
  supervisors: SupAccount[]
  roomChanges: { id: string; userId: string; toBlockId: string; toRoom: string; createdAt: string }[]
  cleaners: (StaffUser & { password: string; isActive: boolean; minFloor: number | null; maxFloor: number | null })[]
  floorGroups: FloorGroupConfig[]
  timeSlots: TimeSlotConfig[]
  auditLogs: AuditLogItem[]
  requests: (Omit<CleaningRequest, 'feedbackCount'> & { movedToBackup?: boolean })[]
  feedback: Feedback[]
  timetables: Record<string, StudentTimetable>
  /** The Google account the demo Superadmin signs in with. */
  superadminEmail: string | null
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
  ) => ({ id, studentId: sid, studentName: s(sid).name, blockId: s(sid).blockId!, roomNo: s(sid).roomNo!, areas, note, freeTimes, status, createdAt, assignedAt, doneAt, closeReason: null as string | null })
  return {
    blocks: seedBlocks(),
    rooms: seedRooms(SEED_STUDENTS),
    beds: seedBeds(seedRooms(SEED_STUDENTS)),
    floors: seedFloors(seedRooms(SEED_STUDENTS)),
    types: {},
    students: SEED_STUDENTS.map((x) => ({ ...x })),
    supervisors: SEED_SUPERVISORS.map((x) => ({ ...x, email: `${x.username.toLowerCase()}@vit.ac.in`, isActive: true, mustChangePassword: false })),
    superadminEmail: 'superadmin@vit.ac.in',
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
      { ...req('1038', 'stu-kabir', 'PENDING', minsAgo(20), null, null, ['Full room']), parentRequestId: '1035' },
      req('1032', 'stu-dev', 'DONE', minsAgo(300), minsAgo(270), minsAgo(200), ['Full room']),
      req('1033', 'stu-dev', 'ASSIGNED', minsAgo(150), minsAgo(95), null, ['Washroom (Wing A)']),
      req('1034', 'stu-nikhil', 'DONE', minsAgo(400), minsAgo(380), minsAgo(320), ['Full room']),
      { ...req('1035', 'stu-nikhil', 'NOT_DONE', daysAgo(1, 10, 0), daysAgo(1, 10, 30), daysAgo(1, 13, 0), ['Full room']), closeReason: 'Room was locked' },
      ...history(),
    ],
    timetables: {},
    feedback: [
      { id: 'f1', requestId: '1036', authorRole: 'student', authorName: 'Sahil Rao', message: 'Thanks, quick work today.', sentiment: 'good', createdAt: daysAgo(1, 17, 50) },
      { id: 'f3', requestId: '1036', authorRole: 'student', authorName: 'Sahil Rao', message: 'The floor near the window is still dirty.', sentiment: 'bad', createdAt: daysAgo(1, 18, 5) },
      { id: 'f4', requestId: '1034', authorRole: 'student', authorName: 'Nikhil', message: 'The floor is still dirty.', sentiment: 'bad', createdAt: minsAgo(310) },
      { id: 'f2', requestId: '1039', authorRole: 'supervisor', authorName: 'MH A supervisor', message: 'Ravi will come by around 11.', createdAt: minsAgo(58) },
    ],
    nextId: 1042,
  }

  // Two weeks of closed requests so the supervisor's Stats page has something to show.
  function history() {
    const who = ['stu-rahul', 'stu-sahil', 'stu-arjun', 'stu-kabir']
    const plan: [number, number, number, RequestStatus][] = [
      // days ago, hour made, minutes to assign, outcome
      [13, 9, 25, 'DONE'], [12, 10, 40, 'DONE'], [12, 15, 90, 'DONE'],
      [11, 9, 20, 'DONE'], [10, 11, 35, 'UNCONFIRMED'], [9, 9, 15, 'DONE'],
      [9, 16, 120, 'DONE'], [8, 10, 30, 'DONE'], [7, 9, 45, 'NOT_DONE'],
      [6, 14, 25, 'DONE'], [5, 9, 20, 'DONE'], [5, 10, 60, 'DONE'],
      [4, 15, 30, 'DONE'], [4, 18, 0, 'NOT_DONE'], [3, 9, 20, 'DONE'],
      [2, 11, 50, 'DONE'], [2, 16, 35, 'CANCELLED'],
    ]
    return plan.map(([d, h, mins, status], i) => {
      const made = daysAgo(d, h, (i * 7) % 60)
      const assigned = status === 'CANCELLED' || mins === 0 ? null : new Date(new Date(made).getTime() + mins * 60000).toISOString()
      const closed = new Date(new Date(made).getTime() + (mins + 90) * 60000).toISOString()
      const r = req(String(1000 + i), who[i % who.length]!, status, made, assigned, closed, [i % 3 ? 'Full room' : 'Washroom (Wing A)'])
      if (status === 'NOT_DONE') r.closeReason = mins === 0 ? 'No housekeeper was assigned in time. Please request again.' : 'Room was locked'
      return r
    })
  }
}

/** Demo blocks have floors 1 to 12 with 20 rooms each, plus any room a sample student lives in. */
function seedRooms(students: Student[]): Record<string, string[]> {
  const numbers = Array.from({ length: 12 * 20 }, (_, i) => `${Math.floor(i / 20) + 1}${String((i % 20) + 1).padStart(2, '0')}`)
  return Object.fromEntries(SEED_BLOCKS.map((b) => [b.id, [...new Set([...numbers, ...students.filter((s) => s.blockId === b.id && s.roomNo).map((s) => s.roomNo!)])]]))
}

/** T has 2, 3 and 4 bed rooms, the others 2 to 8; Q is not filled in yet. */
const seedBeds = (rooms: Record<string, string[]>): Record<string, number> =>
  Object.fromEntries(
    Object.entries(rooms).flatMap(([block, numbers]) => {
      const types = block === 'T' ? [2, 3, 4] : [2, 3, 4, 6, 8]
      return block === 'Q' ? [] : numbers.map((n, i) => [`${block}|${n}`, types[i % types.length]!] as const)
    }),
  )

const seedBlocks = () => SEED_BLOCKS.map((b) => ({ ...b, closedAt: null, supervisorUsername: blockUsername(b.id) }))

const seedFloors = (rooms: Record<string, string[]>): Record<string, number> =>
  Object.fromEntries(SEED_GROUND_IS_1.flatMap((block) => rooms[block]!.map((n) => [`${block}|${n}`, floorOf(n) - 1] as const)))

const savedRooms = (db: Db, blockId: string) => (db.rooms[blockId] ?? []).map((number) => ({ number, floor: roomFloor(db, blockId, number) }))

/** The floor a room is really on, which its number may not say. */
const roomFloor = (db: Db, blockId: string, roomNo: string) => db.floors[`${blockId}|${roomNo}`] ?? floorOf(roomNo || '101')

/** Open requests follow their room when its floor changes; past ones stay as they were. */
function refloor(db: Db, blockId: string) {
  for (const r of db.requests) {
    if (r.blockId !== blockId || !isOpen(r.status)) continue
    const room = r.serviceType === 'CORRIDOR_CLEANING' ? db.students.find((s) => s.id === r.studentId)?.roomNo : r.roomNo
    if (room) r.floor = roomFloor(db, blockId, room)
    if (room && r.serviceType === 'CORRIDOR_CLEANING') r.roomNo = floorName(r.floor!)
  }
}

const groupFor = <T extends FloorGroup>(groups: T[], floor: number) => groups.find((g) => g.minFloor <= floor && g.maxFloor >= floor)
const groupName = (from: number, to: number) => (from === to ? (from === 0 ? 'Ground floor' : `Floor ${from}`) : `Floors ${from}-${to}`)

/** The floors that share booking places with this one: the block's own group, else the usual three floors. */
function groupOf(db: Db, blockId: string, floor: number) {
  const groups = db.floorGroups.filter((g) => g.blockId === blockId && g.isActive)
  const own = groupFor(groups, floor)
  if (own) return { name: own.name, minFloor: own.minFloor, maxFloor: own.maxFloor, maxCapacity: own.maxCapacity }
  const usual = getFloorGroup(floor)
  let [minFloor, maxFloor] = [floor, floor]
  while (minFloor > usual.minFloor && !groupFor(groups, minFloor - 1)) minFloor--
  while (maxFloor < usual.maxFloor && !groupFor(groups, maxFloor + 1)) maxFloor++
  return { name: groupName(minFloor, maxFloor), minFloor, maxFloor, maxCapacity: 5 }
}

/** Names of all blocks, closed ones too, for labels. Kept in step with the saved demo data. */
let knownBlocks: Block[] = SEED_BLOCKS

function load(): Db {
  const db = read()
  knownBlocks = db.blocks
  settleMissedSlots(db)
  return db
}

function read(): Db {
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

/** Every block a demo supervisor looks after. */
const blockIdsOf = (s: SupAccount) => s.blockIds ?? (s.blockId ? [s.blockId] : [])
const supUser = (s: SupAccount): Supervisor => ({ id: s.id, username: s.username, name: s.name, blockId: s.blockId, blocks: blockIdsOf(s).map((id) => ({ id, name: blockName(id) })), hasPassword: !!s.password })

function whoami(db: Db, token: string): Who {
  const [, role, id] = token.split('.')
  if (role === 'student') {
    const user = db.students.find((s) => s.id === id && s.isActive !== false)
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
    if (sup) return { role, user: supUser(sup) }
  }
  if (role === 'superadmin' && id === SEED_SUPERADMIN.id) {
    const { password: _pw, ...user } = SEED_SUPERADMIN
    void _pw
    return { role, user }
  }
  throw new ApiError('Your session has ended. Sign in again.', 401)
}

/** Same rule as the server: this year's completed room cleanings for the room. */
function roomUsageIn(db: Db, blockId: string, roomNo: string): RoomUsage {
  const year = new Date().getFullYear()
  const used = db.requests.filter(
    (r) => r.studentId && r.blockId === blockId && r.roomNo === roomNo && (r.serviceType ?? 'ROOM_CLEANING') === 'ROOM_CLEANING' && r.status === 'DONE' && new Date(r.createdAt).getFullYear() === year,
  ).length
  return { year, used, limit: 3 * 52 }
}

const withCount = (db: Db, r: Db['requests'][number]): CleaningRequest => ({
  ...r,
  serviceType: r.serviceType ?? 'ROOM_CLEANING',
  floor: r.floor ?? roomFloor(db, r.blockId, r.roomNo),
  floorGroup: groupOf(db, r.blockId, r.floor ?? roomFloor(db, r.blockId, r.roomNo)),
  freeTimes: r.freeTimes ?? [],
  closeReason: r.closeReason ?? null,
  feedbackCount: db.feedback.filter((f) => f.requestId === r.id).length,
  badFeedback: db.feedback.some((f) => f.requestId === r.id && f.sentiment === 'bad'),
})

const withFloor = (db: Db, s: Student): Student => ({ ...s, floor: s.blockId && s.roomNo ? roomFloor(db, s.blockId, s.roomNo) : null })

const newest = (a: { createdAt: string }, b: { createdAt: string }) => b.createdAt.localeCompare(a.createdAt)

function canSee(who: Who, r: Db['requests'][number]) {
  if (who.role === 'student') return r.studentId === who.user.id
  if (who.role === 'cleaner') return r.assignedCleanerId === who.user.id
  if (who.role === 'superadmin') return true
  return looksAfter(who, r.blockId)
}

/** The supervisor who just signed in with a temporary password and must set a new one. */
let mustChangeFor: string | null = null

const NO_FLOORS = { minFloor: null, maxFloor: null }

const NO_BACKUP = { backupSlotDate: null, backupSlotStart: null, backupSlotEnd: null, doneCheckAt: null }

/** Same rule as the server: a slot is taken by a request booked in it or holding it as backup. */
function holdsSlot(r: Db['requests'][number], date: string, start: string) {
  if (r.status === 'CANCELLED' || r.status === 'NOT_DONE') return false
  return (r.slotDate === date && r.slotStart === start) || (r.backupSlotDate === date && r.backupSlotStart === start)
}

/** Same rule as the server: nobody can say it was cleaned, or wasn't, before the slot starts. */
function mustHaveStarted(r: Db['requests'][number]) {
  if (r.status !== 'DONE' && slotAhead(r)) throw new ApiError('The cleaning slot has not started yet. Try again once it starts.', 409, 'SLOT_NOT_STARTED')
}

/** Today wasn't cleaned (or the student can't make it): use the backup slot, back in Pending. */
const MOVED_REASON = 'No housekeeper was assigned before the slot started, so it moved to the backup slot.'

/** The server's missed-slot timers, run whenever demo data is read. */
function settleMissedSlots(db: Db) {
  const now = Date.now()
  const at = (date: string, time: string) => new Date(`${date.slice(0, 10)}T${time}:00+05:30`).getTime()
  let changed = false
  for (const r of db.requests) {
    if (!['PENDING', 'ASSIGNED', 'CLEANING_PENDING'].includes(r.status) || !r.slotDate || !r.slotStart || at(r.slotDate, r.slotStart) > now) continue
    const pending = r.status === 'PENDING'
    // Assigned but never confirmed by the backup day: use the backup slot, as the server does.
    if (r.backupSlotDate && (pending || r.backupSlotDate <= localDate())) {
      moveToBackupIn(r)
      if (pending) r.closeReason = MOVED_REASON
      changed = true
      if (!r.slotDate || !r.slotStart || at(r.slotDate, r.slotStart) > now) continue
    }
    const missed = r.status === 'PENDING' || (!!r.movedToBackup && !!r.slotEnd && at(r.slotDate!, r.slotEnd) <= now)
    if (r.backupSlotDate || !missed) continue
    const closeReason = r.status === 'PENDING' ? 'No housekeeper was assigned before the slot started. Please request again.' : 'The backup slot ended without the cleaning being done. Please request again.'
    Object.assign(r, { status: 'CANCELLED', doneAt: new Date().toISOString(), closeReason, completedByRole: null })
    changed = true
  }
  if (changed) save(db)
}

function moveToBackupIn(r: Db['requests'][number]) {
  if (!r.backupSlotDate || !r.backupSlotStart || !r.backupSlotEnd) throw new ApiError('This request has no backup slot left.', 409, 'NO_BACKUP_SLOT')
  const slot = { date: r.backupSlotDate, from: r.backupSlotStart, to: r.backupSlotEnd }
  Object.assign(r, { status: 'PENDING', movedToBackup: true, slotDate: slot.date, slotStart: slot.from, slotEnd: slot.to, freeTimes: [slot] }, NO_BACKUP, {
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

  async ownGoogle(token) {
    const db = load()
    directorOnly(db, token)
    return db.superadminEmail
  },

  async linkGoogle(token, credential, password) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const email = credential.trim().toLowerCase()
    if (password !== SEED_SUPERADMIN.password) throw new ApiError('Current password is incorrect', 400, 'WRONG_PASSWORD')
    if (db.students.some((s) => s.email === email) || db.supervisors.some((s) => s.email === email)) {
      throw new ApiError('Someone else in CleanVIT already uses this Google account. Pick another one.', 409, 'EMAIL_EXISTS')
    }
    db.superadminEmail = email
    save(db)
    return email
  },

  async loginGoogle(email, name) {
    await wait()
    const clean = email.trim().toLowerCase()
    const db = load()
    if (clean && clean === db.superadminEmail) {
      const { password: _pw, ...user } = SEED_SUPERADMIN
      void _pw
      return { token: `mock.superadmin.${user.id}`, role: 'superadmin', user }
    }
    const sup = db.supervisors.find((s) => s.email === clean)
    if (sup) {
      if (!sup.isActive) throw new ApiError('Account has been deactivated', 403, 'ACCOUNT_DISABLED')
      // Signing in with Google ends a temporary password, as on the server.
      if (sup.mustChangePassword) sup.password = ''
      Object.assign(sup, { signedIn: true, lastLoginAt: new Date().toISOString(), mustChangePassword: false })
      save(db)
      return { token: `mock.supervisor.${sup.id}`, role: 'supervisor', user: supUser(sup) }
    }
    if (!isVitEmail(clean)) throw new ApiError(NOT_REGISTERED, 403, 'DOMAIN_NOT_ALLOWED')
    let user = db.students.find((s) => s.email === clean)
    if (!user) {
      const guess = clean.split('@')[0].replace(/[0-9]+$/, '').split(/[._]/).filter(Boolean)
      const display = name?.trim() || guess.map((p) => p[0].toUpperCase() + p.slice(1)).join(' ') || 'Student'
      user = { id: `stu-${Date.now().toString(36)}`, name: display, email: clean, blockId: null, roomNo: null, profileStatus: null }
      db.students.push(user)
      save(db)
    }
    if (user.isActive === false) throw new ApiError('This account is switched off. Ask the hostel office.', 403)
    return { token: `mock.student.${user.id}`, role: 'student', user: withFloor(db, user) }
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
    if (!sup || !sup.password || sup.password !== password) throw new ApiError('Wrong username or password.', 401)
    if (sup.mustChangePassword) {
      mustChangeFor = sup.id
      throw new ApiError('Set a new password to finish signing in.', 403, 'MUST_CHANGE_PASSWORD')
    }
    sup.signedIn = true
    sup.lastLoginAt = new Date().toISOString()
    save(db)
    return { token: `mock.supervisor.${sup.id}`, role: 'supervisor', user: supUser(sup) }
  },

  async getSession(token) {
    const db = load()
    const who = whoami(db, token)
    return { token, ...who, ...(who.role === 'student' ? { user: withFloor(db, who.user) } : {}) } as Session
  },

  async logout() {},

  async changePassword(currentPassword, newPassword, token) {
    await wait()
    const db = load()
    const own = token ? whoami(db, token) : null
    const sup = db.supervisors.find((s) => s.id === (own ? own.user.id : mustChangeFor))
    if (!sup) throw new ApiError('Your sign-in expired. Go back and sign in again with the temporary password.', 401)
    if (sup.password !== currentPassword) throw new ApiError('Current password is incorrect', own ? 400 : 401)
    if (newPassword.length < 10) throw new ApiError('Password must be at least 10 characters long', 400)
    sup.password = newPassword
    sup.mustChangePassword = false
    mustChangeFor = null
    save(db)
  },

  async getBlocks() {
    return load().blocks.filter((b) => !b.closedAt).map(({ id, name }) => ({ id, name })).sort((a, b) => a.name.localeCompare(b.name))
  },

  async blockNames() {
    const open = load().blocks.filter((b) => !b.closedAt)
    return {
      items: open.map((b) => cleanBlock(b.name)).sort(),
      usernames: Object.fromEntries(open.map((b) => [cleanBlock(b.name), b.supervisorUsername])),
    }
  },

  async roomTimetable(token) {
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student') throw new ApiError('Only students can see their room timetable.', 403)
    const me = who.user
    // Same block and room number, approved students only (the asking student always counts).
    const mates = db.students.filter((s) => s.id === me.id || (s.blockId && s.roomNo && s.blockId === me.blockId && s.roomNo === me.roomNo && s.profileStatus === 'VERIFIED'))
    const sheets = mates.map((s) => ({ id: s.id, tt: db.timetables[s.id] })).filter((x) => x.tt)
    const schedules: RoomTimetable['schedules'] = sheets.map((x) => {
      const sorted = x.tt!.entries.map((e) => ({ dayOfWeek: e.dayOfWeek, startMinute: e.startMinute, endMinute: e.endMinute }))
        .sort((p, q) => p.dayOfWeek - q.dayOfWeek || p.startMinute - q.startMinute)
      const merged: RoomTimetable['schedules'][number] = []
      for (const w of sorted) {
        const last = merged[merged.length - 1]
        if (last && last.dayOfWeek === w.dayOfWeek && w.startMinute <= last.endMinute) last.endMinute = Math.max(last.endMinute, w.endMinute)
        else merged.push({ ...w })
      }
      return merged
    })
    return { roommates: mates.length, uploaded: sheets.length, selfUploaded: sheets.some((x) => x.id === me.id), schedules }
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
    const { name, minFloor: minF, maxFloor: maxF, maxCapacity } = groupOf(db, blockId, floor)
    const activeSlots = db.timeSlots.filter((s) => s.isActive).sort((a, b) => a.sortOrder - b.sortOrder)
    return {
      floor,
      floorGroupName: name,
      maxCapacity,
      slots: activeSlots.map((s) => {
        const occupied = db.requests.filter((r) => {
          const rFloor = r.floor ?? roomFloor(db, r.blockId, r.roomNo)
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

  async createRequest(token, { serviceType = 'ROOM_CLEANING', slotDate, slotStart, slotEnd, backupSlotDate, backupSlotStart, backupSlotEnd, areas, note, freeTimes, parentRequestId }) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'student') throw new ApiError('Only students can request cleaning.', 403)
    const s = who.user
    if (!s.blockId || !s.roomNo) throw new ApiError('Add your block and room first.')
    const floor = roomFloor(db, s.blockId, s.roomNo)
    const { name: groupLabel, minFloor: minF, maxFloor: maxF, maxCapacity } = groupOf(db, s.blockId, floor)

    if (backupSlotDate && slotDate && backupSlotDate <= slotDate) throw new ApiError('The backup slot must be on a later day than the first slot.', 400, 'BACKUP_SLOT_DAY')
    for (const [date, start] of [[slotDate, slotStart], [backupSlotDate, backupSlotStart]]) {
      if (!date || !start) continue
      if (tooSoonToBook(date, start, Date.now())) throw new ApiError(t('Slots must be booked at least 2 hours ahead.'), 400, 'SLOT_TOO_SOON')
      const occupied = db.requests.filter((r) => {
        const rFloor = r.floor ?? roomFloor(db, r.blockId, r.roomNo)
        return r.blockId === s.blockId && rFloor >= minF && rFloor <= maxF && holdsSlot(r, date, start)
      }).length
      if (occupied >= maxCapacity) {
        throw new ApiError(`Time slot ${start} is full for ${groupLabel} (${occupied}/${maxCapacity}).`, 409, 'SLOT_FULL')
      }
    }

    if (parentRequestId && !db.requests.some((r) => r.id === parentRequestId && r.studentId === s.id)) throw new ApiError('Request not found.', 404)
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
      roomNo: serviceType === 'CORRIDOR_CLEANING' ? floorName(floor) : s.roomNo,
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

  /** Demo requests keep no history, so this works from how each one stands now. */
  async myAlerts(token) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    const since = new Date(Date.now() - 30 * 86_400_000).toISOString()
    const alerts: StudentAlert[] = []
    const add = (id: string, kind: AlertKind, at: string | null | undefined, requestId: string, text: string | null = null, slot?: Db['requests'][number]) => {
      if (at && at >= since) alerts.push({ id, kind, at, requestId, text, slotDate: slot?.slotDate ?? null, slotStart: slot?.slotStart ?? null })
    }
    for (const r of db.requests.filter((x) => who.role === 'student' && canSee(who, x))) {
      add(`${r.id}-assigned`, 'assigned', r.assignedAt, r.id)
      if (r.movedToBackup && r.closeReason === MOVED_REASON) add(`${r.id}-moved`, 'moved', r.createdAt, r.id, null, r)
      if (r.status === 'DONE' && r.completedByRole !== 'student') add(`${r.id}-done`, 'done', r.doneAt, r.id)
      if (r.status === 'NOT_DONE') add(`${r.id}-not-done`, r.assignedAt ? 'not-done' : 'missed', r.doneAt, r.id, r.closeReason)
      if (r.status === 'UNCONFIRMED') add(`${r.id}-closed`, 'auto-closed', r.doneAt, r.id)
      if (r.status === 'CANCELLED' && r.closeReason && r.completedByRole !== 'student') add(`${r.id}-cancelled`, r.completedByRole ? 'cancelled' : 'missed', r.doneAt, r.id, r.closeReason)
      for (const f of db.feedback) if (f.requestId === r.id && f.authorRole !== 'student') add(f.id, 'message', f.createdAt, r.id, f.message)
    }
    return alerts.sort((a, b) => b.at.localeCompare(a.at)).slice(0, 50)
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

  async confirmRequest(token, id) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (r.status !== 'ASSIGNED' && r.status !== 'CLEANING_PENDING') throw new ApiError('You can confirm once a cleaner is assigned.', 409)
    mustHaveStarted(r)
    r.status = 'DONE'
    r.doneAt = new Date().toISOString()
    r.completedByRole = 'student'
    r.completedAt = r.doneAt
    Object.assign(r, NO_BACKUP)
    save(db)
    return withCount(db, r)
  },

  async reportUncleaned(token, id, reason) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || who.role !== 'student' || r.studentId !== who.user.id) throw new ApiError('Request not found.', 404)
    if (!['ASSIGNED', 'CLEANING_PENDING', 'DONE'].includes(r.status)) throw new ApiError('Cannot report this request.', 409)
    mustHaveStarted(r)
    r.status = 'REPORTED_UNCLEANED'
    Object.assign(r, NO_BACKUP)
    r.closeReason = reason.trim()
    r.doneAt = new Date().toISOString()
    save(db)
    return withCount(db, r)
  },

  async supervisorInsights(token, range, blockId) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    return computeInsights(db.requests.filter(inScope(who, blockId)), range)
  },

  async supervisorAnalytics(token, range, blockId) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    const { fromMs, toMs, days } = rangeMs(range)
    const rows = db.requests.filter(inScope(who, blockId)).filter((r) => {
      const t = Date.parse(r.createdAt)
      return t >= fromMs && t <= toMs
    })
    return computeMockAnalytics(rows, istDate(fromMs), istDate(toMs), days)
  },

  async supervisorReport(token, range, blockId) {
    await wait(150)
    const db = load()
    const who = whoami(db, token)
    const { fromMs, toMs } = rangeMs(range)
    return db.requests
      .filter((r) => inScope(who, blockId)(r) && Date.parse(r.createdAt) >= fromMs && Date.parse(r.createdAt) <= toMs)
      .sort((a, b) => a.createdAt.localeCompare(b.createdAt))
      .map((r) => ({ ...withCount(db, r), blockName: blockName(r.blockId) }))
  },

  async findRequests(token, { page, date, room }, blockId) {
    const all = await this.supervisorRequests(token, blockId)
    const found = all.filter((r) => (!date || r.slotDate?.slice(0, 10) === date) && (!room || (r.serviceType !== 'CORRIDOR_CLEANING' && r.roomNo.toLowerCase().includes(room.toLowerCase()))))
    return { items: found.slice((page - 1) * 100, page * 100), total: found.length }
  },

  async closedCounts(token, blockId) {
    const db = load()
    const mine = db.requests.filter(inScope(whoami(db, token), blockId))
    return { DONE: mine.filter((r) => isCleaned(r.status)).length, CANCELLED: mine.filter((r) => r.status === 'CANCELLED').length }
  },

  async supervisorFeedback(token, blockId) {
    await wait(120)
    const db = load()
    const who = whoami(db, token)
    const mine = new Map(db.requests.filter(inScope(who, blockId)).map((r) => [r.id, r]))
    return db.feedback
      .flatMap((f) => {
        const r = mine.get(f.requestId)
        return r && f.authorRole === 'student' && f.sentiment ? [{ id: f.id, requestId: f.requestId, roomNo: r.roomNo, message: f.message, sentiment: f.sentiment, createdAt: f.createdAt }] : []
      })
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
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
    if (r.status !== 'PENDING') throw new ApiError('You can cancel only before a housekeeper is assigned.', 409, 'CANCEL_AFTER_ASSIGN')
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
        mustHaveStarted(r)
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
    mustHaveStarted(r)
    r.status = 'DONE'
    r.doneAt = new Date().toISOString()
    r.completedByRole = 'cleaner'
    r.completedAt = r.doneAt
    save(db)
    return withCount(db, r)
  },

  async supervisorCleaners(token, block, slot) {
    await wait(100)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'supervisor' && who.role !== 'superadmin') throw new ApiError('Supervisors only.', 403)
    if (who.role === 'supervisor' && !looksAfter(who, block)) throw new ApiError('Block not found.', 404)
    const active = db.requests.filter((r) => r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING')
    return db.cleaners
      .filter((c) => c.isActive && (!block || !c.blockId || c.blockId === block))
      .map((c) => ({
        id: c.id,
        name: c.name,
        username: c.username,
        blockId: c.blockId,
        activeCount: active.filter((r) => r.assignedCleanerId === c.id).length,
        minFloor: c.minFloor,
        maxFloor: c.maxFloor,
        busy: !!slot && active.some((r) => r.assignedCleanerId === c.id && r.slotDate?.slice(0, 10) === slot.date && r.slotStart === slot.start),
      }))
  },

  async assignRequest(token, id, worker) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || !wardenOf(who, r.blockId)) throw new ApiError('Request not found.', 404)
    if (r.status !== 'PENDING') throw new ApiError('This request is already assigned.', 409)
    if (r.slotDate && r.slotStart && new Date(`${r.slotDate.slice(0, 10)}T${r.slotStart}:00+05:30`).getTime() <= Date.now()) {
      throw new ApiError('This slot has already started. A housekeeper has to be assigned before it starts.', 409, 'SLOT_PASSED')
    }
    r.status = 'ASSIGNED'
    if (r.closeReason === MOVED_REASON) r.closeReason = null
    r.assignedAt = new Date().toISOString()
    const listed = worker?.id ? db.cleaners.find((c) => c.id === worker.id && c.isActive && (!c.blockId || c.blockId === r.blockId)) : null
    if (worker?.id && !listed) throw new ApiError('Selected cleaner is not active', 400, 'INVALID_CLEANER')
    r.workerName = listed?.name ?? (worker?.name.trim() || null)
    r.workerEmpId = listed?.username ?? (worker?.empId.trim() || null)
    r.assignedCleanerId = listed?.id ?? null
    save(db)
    return withCount(db, r)
  },

  async reassignRequest(token, id, worker) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || !wardenOf(who, r.blockId)) throw new ApiError('Request not found.', 404)
    if (r.status !== 'ASSIGNED' && r.status !== 'CLEANING_PENDING') throw new ApiError('This request is already closed.', 409)
    const listed = worker.id ? db.cleaners.find((c) => c.id === worker.id && c.isActive && (!c.blockId || c.blockId === r.blockId)) : null
    if (worker.id && !listed) throw new ApiError('Selected cleaner is not active', 400, 'INVALID_CLEANER')
    r.status = 'ASSIGNED'
    r.assignedAt = new Date().toISOString()
    r.workerName = listed?.name ?? worker.name.trim()
    r.workerEmpId = listed?.username ?? worker.empId.trim()
    r.assignedCleanerId = listed?.id ?? null
    r.assignedCleanerName = listed?.name ?? null
    save(db)
    return withCount(db, r)
  },

  async supervisorComplete(token, id) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === id)
    if (!r || !wardenOf(who, r.blockId)) throw new ApiError('Request not found.', 404)
    mustHaveStarted(r)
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
        blockName: s.blockId ? blockName(s.blockId) : null,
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
        blockName: c.blockId ? blockName(c.blockId) : null,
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
        blockName: s.blockId ? blockName(s.blockId) : null,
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
    db.cleaners.push({ id, name: input.name, username: input.username, blockId: input.blockId ?? null, ...NO_FLOORS, password: 'TempPass!123', isActive: true })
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

  async superadminAuditLogs(token, { q, kind, before } = {}) {
    await wait(80)
    const db = load()
    const who = whoami(db, token)
    if (who.role !== 'superadmin') throw new ApiError('Superadmin only.', 403)
    const students = new Set(db.students.map((s) => s.name))
    const kindOf = ({ action, targetName }: AuditLogItem): ActivityKind | null =>
      /^(BLOCK_|ROOM|UPSERT_)/.test(action) ? 'blocks'
      : /^STUDENT|^YEAR_END/.test(action) ? 'students'
      : /^SUPERVISOR/.test(action) ? 'supervisors'
      : /^STAFF_|^CREATE_CLEANER/.test(action) ? 'staff'
      : /^USER_/.test(action) ? (students.has(targetName ?? '') ? 'students' : 'supervisors')
      : null
    const found = db.auditLogs.filter((l) => (!kind || kindOf(l) === kind) && (!q || [l.targetName, l.actorName].some((v) => v?.toLowerCase().includes(q.trim().toLowerCase()))))
    const from = before ? found.findIndex((l) => l.id === before) + 1 : 0
    return { items: found.slice(from, from + 100), more: found.length > from + 100 }
  },

  async getFeedback(token, requestId) {
    await wait(120)
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === requestId)
    if (!r || !canSee(who, r)) throw new ApiError('Request not found.', 404)
    const items = db.feedback.filter((f) => f.requestId === requestId).sort((a, b) => a.createdAt.localeCompare(b.createdAt))
    // The automatic good/bad mark is for the supervisor side only.
    return who.role === 'student' ? items.map(({ sentiment: _hidden, ...rest }) => rest) : items
  },

  async postFeedback(token, requestId, message) {
    await wait()
    const db = load()
    const who = whoami(db, token)
    const r = db.requests.find((x) => x.id === requestId)
    if (!r || !canSee(who, r)) throw new ApiError('Request not found.', 404)
    const text = message.trim()
    if (who.role === 'student' && r.status !== 'DONE') throw new ApiError('You can send feedback only after the cleaning is done.', 409, 'FEEDBACK_NOT_ALLOWED')
    if (!text) throw new ApiError('Write a message first.')
    if (who.role === 'student' && db.feedback.filter((x) => x.requestId === requestId && (x.authorId ? x.authorId === who.user.id : x.authorName === who.user.name)).length >= 2) {
      throw new ApiError('Feedback limit reached (2/2).', 409, 'FEEDBACK_LIMIT')
    }
    const f: Feedback = {
      id: `f${Date.now().toString(36)}`,
      requestId,
      authorId: who.user.id,
      authorRole: who.role,
      authorName: who.user.name,
      message: text.slice(0, 500),
      sentiment: who.role === 'student' ? autoSentiment(text) : null,
      createdAt: new Date().toISOString(),
    }
    db.feedback.push(f)
    save(db)
    const { sentiment: _hidden, ...forViewer } = f
    return who.role === 'student' ? forViewer : f
  },

  async directorOverview(token, range, hostel) {
    await wait(150)
    const db = load()
    if (whoami(db, token).role !== 'superadmin') throw new ApiError('Request not found.', 404)
    const { fromMs, toMs, days } = rangeMs(range)
    const here = (id: string | null) => !hostel || (!!id && inPicked(id, hostel))
    const rows = db.requests.filter((r) => here(r.blockId) && Date.parse(r.createdAt) >= fromMs && Date.parse(r.createdAt) <= toMs)
    const summary = (blockId?: string) => {
      const mine = blockId ? rows.filter((r) => r.blockId === blockId) : rows
      const done = mine.filter((r) => r.status === 'DONE' || r.status === 'UNCONFIRMED').length
      const failed = mine.filter((r) => r.status === 'NOT_DONE' || r.status === 'REPORTED_UNCLEANED').length
      const assign = mine.flatMap((r) => (r.assignedAt ? [(Date.parse(r.assignedAt) - Date.parse(r.createdAt)) / 60000] : []))
      const avg = (xs: number[]) => (xs.length ? Math.round((xs.reduce((a, b) => a + b, 0) / xs.length) * 10) / 10 : null)
      const sorted = [...assign].sort((a, b) => a - b)
      const mid = Math.floor(sorted.length / 2)
      const median = sorted.length ? Math.round((sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2) * 10) / 10 : null
      const inBlock = <T extends { blockId: string | null }>(x: T) => (blockId ? x.blockId === blockId : here(x.blockId))
      return {
        requests: mine.length,
        done,
        open: mine.filter((r) => isOpen(r.status)).length,
        failed,
        doneRate: done + failed ? Math.round((done / (done + failed)) * 100) : null,
        avgAssignMinutes: avg(assign),
        medianAssignMinutes: median,
        slowestAssignMinutes: sorted.length ? Math.round(sorted[sorted.length - 1] * 10) / 10 : null,
        supervisors: db.supervisors.filter((x) => x.isActive && (blockId ? blockIdsOf(x).includes(blockId) : !hostel || blockIdsOf(x).some(here))).length,
        cleaners: db.cleaners.filter((x) => x.isActive && inBlock(x)).length,
        pendingApprovals: db.students.filter((x) => x.profileStatus === 'PENDING_APPROVAL' && inBlock(x)).length,
      }
    }
    const blocks = db.blocks.filter((b) => here(b.id)).map((b) => ({ closed: !!b.closedAt, row: { blockId: b.id, blockName: b.name, ...summary(b.id) } }))
    return { days, totals: summary(), blocks: blocks.filter((b) => !b.closed || b.row.requests > 0).map((b) => b.row) }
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
      const block = findBlock(db, row.block)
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
    const db = load()
    directorOnly(db, token)
    // The demo has no room list to fill; count what a real import would do.
    const known = rows.filter((r) => findBlock(db, r.block))
    return { created: known.length, updated: 0, skipped: rows.length - known.length }
  },

  async superadminStudents(token, params = {}) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const q = (params.q ?? '').trim().toLowerCase()
    const all = db.students.filter(
      (s) =>
        (!params.roomId || `${s.blockId}|${s.roomNo}` === params.roomId) &&
        (params.noRoom ? !s.roomNo && s.isActive !== false : !params.blockId || (!!s.blockId && inPicked(s.blockId, params.blockId))) &&
        (!q || [s.name, s.email, s.roomNo, s.regNo].some((v) => (v ?? '').toLowerCase().includes(q))),
    )
    const page = params.page ?? 1
    const pageSize = params.pageSize ?? 50
    return { items: all.slice((page - 1) * pageSize, page * pageSize).map(studentRow), page, pageSize, total: all.length }
  },
  async superadminCreateStudent(token, input) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const email = input.email.trim().toLowerCase()
    const regNo = input.regNo?.trim().toUpperCase() || null
    studentFree(db, email, regNo)
    vitEmail(email)
    const home = findRoom(db, input.block, input.room)
    needBed(db, home)
    const student: Db['students'][number] = { id: `stu-${db.nextId++}`, name: input.name.trim(), email, ...home, profileStatus: 'VERIFIED', regNo, isActive: true, detailsConfirmed: false }
    db.students.push(student)
    log(db, token, 'STUDENT_CREATE', student.name)
    save(db)
    return studentRow(student)
  },
  async superadminUpdateStudent(token, id, input) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const s = db.students.find((x) => x.id === id)
    if (!s) throw new ApiError('Student not found.', 404)
    const email = input.email?.trim().toLowerCase()
    const regNo = input.regNo?.trim().toUpperCase()
    studentFree(db, email, regNo, id)
    const home = input.block && input.room ? findRoom(db, input.block, input.room) : null
    if (input.isActive && !home && s.blockId && blockById(db, s.blockId).closedAt) throw new ApiError('This block is closed.', 409, 'BLOCK_CLOSED')
    if (email && email !== s.email) vitEmail(email)
    if (regNo && !home && !s.roomNo) throw new ApiError('Pick a block and room too. The registration number is saved with them.', 400, 'ROOM_REQUIRED')
    const place = home ?? { blockId: s.blockId, roomNo: s.roomNo }
    const moved = place.blockId !== s.blockId || place.roomNo !== s.roomNo
    if ((input.isActive ?? s.isActive !== false) && (moved || s.isActive === false)) needBed(db, place, id)
    if (input.name) s.name = input.name.trim()
    if (email) s.email = email
    if (regNo) s.regNo = regNo
    if (home) Object.assign(s, home, { profileStatus: 'VERIFIED' })
    if (input.isActive !== undefined) s.isActive = input.isActive
    log(db, token, input.isActive === undefined ? (home ? 'STUDENT_MOVE' : 'STUDENT_UPDATE') : input.isActive ? 'USER_ACTIVATE' : 'USER_DEACTIVATE', s.name)
    save(db)
    return studentRow(s)
  },
  async superadminDeleteStudent(token, id) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const s = db.students.find((x) => x.id === id)
    if (!s) throw new ApiError('Student not found.', 404)
    const used = db.requests.some((r) => r.studentId === id)
    if (used) s.isActive = false
    else db.students = db.students.filter((x) => x.id !== id)
    log(db, token, used ? 'STUDENT_DEACTIVATE' : 'STUDENT_DELETE', s.name)
    save(db)
    return used ? 'turned_off' : 'deleted'
  },
  async allStudents(token) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    return db.students.map(studentRow)
  },
  async yearEnd(token) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    return yearEndCounts(db)
  },
  async endYear(token, students) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const counts = yearEndCounts(db)
    if (counts.students !== students) throw new ApiError(`There are ${counts.students} students now, not ${students}. Nothing was removed. Check the numbers and try again.`, 409, 'STUDENTS_CHANGED')
    const names = new Set(db.students.map((s) => s.name))
    for (const r of db.requests) {
      if (isOpen(r.status)) Object.assign(r, { status: 'CANCELLED', doneAt: new Date().toISOString(), closeReason: 'The hostel year ended.', completedByRole: 'superadmin' })
      else r.closeReason = null
      Object.assign(r, { studentId: null, studentName: null, note: '', backupSlotDate: null, backupSlotStart: null, backupSlotEnd: null, doneCheckAt: null })
    }
    for (const l of db.auditLogs) if (/^(STUDENT_|USER_)/.test(l.action) && names.has(l.targetName ?? '')) l.targetName = null
    Object.assign(db, { students: [], feedback: [], timetables: {}, roomChanges: [] })
    log(db, token, 'YEAR_END', null, counts.students)
    save(db)
    return counts
  },
  async superadminImportStudents(token, rows, check) {
    await wait()
    const db = load()
    directorOnly(db, token)
    // What is loaded is a copy: a check changes it freely and just doesn't save it.
    if (check) addForCheck(db, check.rooms)
    const failed: ImportSummary['failed'] = []
    let created = 0
    let updated = 0
    let unchanged = 0
    rows.forEach((row, i) => {
      const email = row.email.trim().toLowerCase()
      const regNo = row.regNo.trim().toUpperCase() || null
      try {
        const existing = db.students.find((s) => s.email === email)
        vitEmail(email)
        const wrong = (row.name.trim() !== existing?.name && nameProblem(row.name.trim())) || (regNo && regNo !== existing?.regNo && regNoProblem(regNo))
        if (wrong) throw new ApiError(wrong, 400)
        studentFree(db, undefined, regNo, existing?.id)
        const home = findRoom(db, row.block, row.room)
        if (existing?.isActive === false || existing?.blockId !== home.blockId || existing.roomNo !== home.roomNo) needBed(db, home, existing?.id)
        const next = { name: row.name.trim(), ...home, profileStatus: 'VERIFIED' as const, regNo, isActive: true }
        if (!existing) {
          db.students.push({ id: `stu-${db.nextId++}`, email, ...next, detailsConfirmed: false })
          created++
        } else if (Object.entries(next).every(([k, v]) => existing[k as keyof typeof existing] === v)) unchanged++
        else {
          Object.assign(existing, next)
          updated++
        }
      } catch (err) {
        failed.push({ row: i + 1, reason: (err as Error).message })
      }
    })
    log(db, token, 'STUDENTS_BULK_IMPORT', null, created)
    if (!check) save(db)
    return { created, updated, unchanged, failed }
  },
  async importStaff(token, rows, check) {
    await wait()
    const db = load()
    directorOnly(db, token)
    if (check) addForCheck(db, check.blocks.map((block) => ({ block })))
    return importPeople(rows, (row) => {
      const [name, empId] = [row.name.trim(), row.empId.trim().toUpperCase()]
      const saved = db.cleaners.find((c) => c.username.toUpperCase() === empId)
      need((name !== saved?.name && nameProblem(name)) || (!saved && empIdProblem(empId)))
      need(!saved && [...db.supervisors, SEED_SUPERADMIN].some((x) => x.username.toUpperCase() === empId) && t('Someone already has this employee ID.'))
      const blockId = /^(all|every|any)( blocks?)?$/i.test(row.block.trim()) ? null : row.block.trim() ? blockNamed(db, row.block).id : (saved?.blockId ?? null)
      const typed = row.floors?.trim() ?? ''
      const cleared = /^(all|every|any)( floors?)?$/i.test(typed)
      const read = typed && !cleared ? parseFloors(typed) : null
      need(typed && !cleared && !read && t('Write floors like 2 to 4'))
      const floors = read ?? (cleared ? NO_FLOORS : { minFloor: saved?.minFloor ?? null, maxFloor: saved?.maxFloor ?? null })
      if (!saved) db.cleaners.push({ id: `cln-${db.nextId++}`, name, username: empId, blockId, ...floors, password: tempPassword(), isActive: true })
      const same = saved?.name === name && saved.blockId === blockId && saved.minFloor === floors.minFloor && saved.maxFloor === floors.maxFloor
      if (saved) Object.assign(saved, { name, blockId, ...floors })
      return { did: !saved ? 'created' : same ? 'unchanged' : 'updated' }
    }, t('This employee ID is in the file twice'), (created) => {
      log(db, token, 'STAFF_IMPORT', null, created)
      if (!check) save(db)
    })
  },
  async importSupervisors(token, rows, check) {
    await wait()
    const db = load()
    directorOnly(db, token)
    if (check) addForCheck(db, check.blocks.map((block) => ({ block })))
    const passwords: NewPassword[] = []
    const summary = importPeople(rows, (row) => {
      const [name, username, email] = [row.name.trim(), row.username.trim(), row.email.trim().toLowerCase()]
      const saved = db.supervisors.find((x) => x.username.toLowerCase() === username.toLowerCase())
      need((name !== saved?.name && nameProblem(name)) || (!saved && !/^[A-Za-z0-9._-]{3,30}$/.test(username) && t('Username: 3-30 letters or numbers, no spaces.')))
      need(!saved && [...db.cleaners, SEED_SUPERADMIN].some((x) => x.username.toLowerCase() === username.toLowerCase()) && t('That username is already taken.'))
      need(email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) && t('This is not an email address'))
      need(email && (db.supervisors.some((x) => x !== saved && x.email === email) || db.students.some((x) => x.email === email)) && t('Someone already has this email.'))
      const blockIds = [...new Set(row.blocks.split(/[,;/\n]/).filter((b) => b.trim()).map((b) => blockNamed(db, b).id))]
      const next = { name, email: email || saved?.email || null, blockIds, blockId: blockIds[0] ?? null }
      if (!saved) {
        const password = tempPassword()
        db.supervisors.push({ id: `sup-${db.nextId++}`, username, ...next, password, isActive: true, mustChangePassword: true })
        passwords.push({ name, username, password })
        return { did: 'created' }
      }
      const same = saved.name === name && (saved.email ?? null) === next.email && [...blockIdsOf(saved)].sort().join() === [...blockIds].sort().join()
      Object.assign(saved, next)
      return { did: same ? 'unchanged' : 'updated' }
    }, t('This username is in the file twice'), (created) => {
      log(db, token, 'SUPERVISORS_IMPORT', null, created)
      if (!check) save(db)
    })
    return { ...summary, passwords: check ? [] : passwords }
  },
  async superadminSupervisors(token) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    return db.supervisors.map(supervisorRow)
  },
  async superadminCreateSupervisor(token, input) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const username = input.username.trim()
    if ([...db.supervisors, ...db.cleaners, SEED_SUPERADMIN].some((x) => x.username.toLowerCase() === username.toLowerCase())) {
      throw new ApiError('That username is already taken.', 409, 'USERNAME_EXISTS')
    }
    const temporaryPassword = tempPassword()
    const sup: SupAccount = {
      id: `sup-${db.nextId++}`,
      username,
      name: input.name.trim(),
      email: input.email?.trim().toLowerCase() || null,
      blockId: input.blockIds[0] ?? null,
      blockIds: input.blockIds,
      password: temporaryPassword,
      isActive: true,
      mustChangePassword: true,
    }
    db.supervisors.push(sup)
    log(db, token, 'SUPERVISOR_CREATE', sup.name)
    save(db)
    return { ...supervisorRow(sup), temporaryPassword }
  },
  async superadminUpdateSupervisor(token, id, input) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const sup = db.supervisors.find((x) => x.id === id)
    if (!sup) throw new ApiError('Supervisor not found.', 404)
    if (input.name) sup.name = input.name.trim()
    if (input.email) sup.email = input.email.trim().toLowerCase()
    if (input.blockIds) Object.assign(sup, { blockIds: input.blockIds, blockId: input.blockIds[0] ?? null })
    if (input.isActive !== undefined) sup.isActive = input.isActive
    log(db, token, input.isActive === undefined ? 'SUPERVISOR_UPDATE' : input.isActive ? 'USER_ACTIVATE' : 'USER_DEACTIVATE', sup.name)
    save(db)
    return supervisorRow(sup)
  },
  async superadminDeleteSupervisor(token, id) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    const sup = db.supervisors.find((x) => x.id === id)
    if (!sup) throw new ApiError('Supervisor not found.', 404)
    if (sup.signedIn) sup.isActive = false
    else db.supervisors = db.supervisors.filter((x) => x.id !== id)
    log(db, token, sup.signedIn ? 'SUPERVISOR_REMOVE' : 'SUPERVISOR_DELETE', sup.name)
    save(db)
    return sup.signedIn ? 'turned_off' : 'deleted'
  },

  async campus(token) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    return {
      blocks: db.blocks.map((b) => campusRow(db, b)).sort((a, b) => a.name.localeCompare(b.name)),
      studentsWithoutRoom: db.students.filter((s) => !s.roomNo && s.isActive !== false).length,
    }
  },
  async createBlock(token, { name, floors, supervisorId }) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const id = cleanBlock(name)
    nameFree(db, id)
    const rooms: string[] = []
    if (floors) {
      for (let f = floors.first; f <= floors.last; f++) for (let n = 1; n <= floors.roomsPerFloor; n++) rooms.push(`${f === 0 ? 'G' : f}${String(n).padStart(2, '0')}`)
    }
    // A renamed block keeps its old username, so the plain one may be taken.
    let supervisorUsername = blockUsername(id)
    for (let n = 2; db.blocks.some((b) => b.supervisorUsername === supervisorUsername); n++) supervisorUsername = `${blockUsername(id)}${n}`
    // A renamed block keeps its old id, so a new one may need a different id from its name.
    const plainId = id.replace(/[^A-Z0-9]/g, '-')
    const blockId = db.blocks.some((b) => b.id === plainId) ? `${plainId}-${db.nextId++}` : plainId
    db.blocks.push({ id: blockId, name: blockLabel(id), closedAt: null, supervisorUsername })
    db.rooms[blockId] = rooms
    if (floors?.groundIs1) for (const n of rooms) db.floors[`${blockId}|${n}`] = Math.max(0, floorOf(n) - 1)
    const sup = db.supervisors.find((s) => s.id === supervisorId)
    if (sup) Object.assign(sup, { blockIds: [...blockIdsOf(sup), blockId], blockId: sup.blockId ?? blockId })
    log(db, token, 'BLOCK_CREATE', blockLabel(id), rooms.length)
    save(db)
    return { id: blockId, name: blockLabel(id), rooms: rooms.length }
  },
  async renameBlock(token, id, name) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const b = blockById(db, id)
    nameFree(db, cleanBlock(name), id)
    b.name = blockLabel(cleanBlock(name))
    log(db, token, 'BLOCK_RENAME', b.name)
    save(db)
  },
  async deleteBlock(token, id) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const b = blockById(db, id)
    const row = campusRow(db, b)
    if (row.students || row.openRequests) throw new ApiError('Move the students and finish the open requests first.', 409, 'BLOCK_IN_USE')
    for (const s of db.supervisors) {
      if (!blockIdsOf(s).includes(id)) continue
      s.blockIds = blockIdsOf(s).filter((x) => x !== id)
      s.blockId = s.blockIds[0] ?? null
    }
    if (row.neverUsed) {
      db.blocks = db.blocks.filter((x) => x.id !== id)
      delete db.rooms[id]
      db.floorGroups = db.floorGroups.filter((g) => g.blockId !== id)
    } else b.closedAt = new Date().toISOString()
    log(db, token, row.neverUsed ? 'BLOCK_DELETE' : 'BLOCK_CLOSE', b.name)
    save(db)
    return row.neverUsed ? 'deleted' : 'closed'
  },
  async reopenBlock(token, id) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const b = blockById(db, id)
    b.closedAt = null
    log(db, token, 'BLOCK_REOPEN', b.name)
    save(db)
  },
  async blockRooms(token, blockId) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    blockById(db, blockId)
    const rooms = (db.rooms[blockId] ?? [])
      .map((number) => {
        const people = db.students.filter((s) => s.blockId === blockId && s.roomNo === number)
        return {
          id: `${blockId}|${number}`,
          number,
          floor: roomFloor(db, blockId, number),
          type: db.types[`${blockId}|${number}`] ?? null,
          beds: db.beds[`${blockId}|${number}`] ?? null,
          students: people.filter((s) => s.isActive !== false).length,
          used: people.length > 0 || db.requests.some((r) => r.blockId === blockId && r.roomNo === number),
        }
      })
      .sort((a, b) => a.floor - b.floor || a.number.localeCompare(b.number, 'en', { numeric: true }))
    const limits = [...new Map(rooms.map((r) => groupOf(db, blockId, r.floor)).map((g) => [g.minFloor, g])).values()]
    return { rooms, limits: limits.sort((a, b) => a.minFloor - b.minFloor) }
  },
  async editLayout(token, blockId, { numbers, floor, beds, type, addRooms }) {
    await wait()
    const db = load()
    directorOnly(db, token)
    if (blockById(db, blockId).closedAt) throw new ApiError('This block is closed.', 409, 'BLOCK_CLOSED')
    const saved = savedRooms(db, blockId)
    const have = new Set(saved.map((r) => r.number))
    const wanted = [...new Set(numbers.map(cleanRoom))]
    const missing = wanted.filter((n) => !have.has(n))
    const check = roomChecker(saved)
    const wrong = missing.map((n) => (addRooms ? roomNumberProblem(n) : (check(n) ?? t('Room {room} has not been added to this block.', { room: n })))).find(Boolean)
    if (wrong) throw new ApiError(wrong, 400, 'ROOM_OUT_OF_RANGE')
    const floorFor = floorFinder(saved)
    for (const n of wanted) {
      const key = `${blockId}|${n}`
      if (!have.has(n)) (db.rooms[blockId] ??= []).push(n)
      if (floor !== undefined || !have.has(n)) db.floors[key] = floor ?? floorFor(n)
      if (beds) db.beds[key] = beds
      if (type) db.types[key] = type
    }
    const updated = floor !== undefined || beds || type ? wanted.length - missing.length : 0
    if (updated) log(db, token, 'ROOMS_LAYOUT', blockName(blockId), updated)
    if (missing.length) log(db, token, 'ROOMS_ADD', blockName(blockId), missing.length)
    refloor(db, blockId)
    save(db)
    return { created: missing.length, updated }
  },
  async setGroundFloor(token, blockId, floorOf101) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const moved = savedRooms(db, blockId).filter((r) => {
      const floor = Math.max(0, floorOf(r.number) - (1 - floorOf101))
      db.floors[`${blockId}|${r.number}`] = floor
      return floor !== r.floor
    })
    if (moved.length) log(db, token, 'ROOMS_LAYOUT', blockName(blockId), moved.length)
    refloor(db, blockId)
    save(db)
    return { updated: moved.length }
  },
  async saveFloorGroups(token, blockId, groups) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const sorted = [...groups].sort((a, b) => a.minFloor - b.minFloor)
    const twice = sorted.find((g, i) => i > 0 && sorted[i - 1]!.maxFloor >= g.minFloor)
    if (twice) throw new ApiError(t('{floor} is in two groups.', { floor: floorName(twice.minFloor) }), 400, 'INVALID_FLOOR_RANGE')
    const left = savedRooms(db, blockId).find((r) => !groupFor(sorted, r.floor))
    if (left) throw new ApiError(t('{floor} has rooms but is in no group.', { floor: floorName(left.floor) }), 400, 'FLOOR_NOT_COVERED')
    db.floorGroups = [
      ...db.floorGroups.filter((g) => g.blockId !== blockId),
      ...sorted.map((g) => ({ ...g, id: `fg-${db.nextId++}`, blockId, name: groupName(g.minFloor, g.maxFloor), isActive: true })),
    ]
    log(db, token, 'UPSERT_FLOOR_GROUP', blockName(blockId))
    save(db)
  },
  async staff(token) {
    await wait(80)
    const db = load()
    directorOnly(db, token)
    return db.cleaners.map(staffRow).sort((a, b) => a.name.localeCompare(b.name))
  },
  async saveStaff(token, id, input) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const empId = input.empId?.toUpperCase()
    if (empId && [...db.supervisors, ...db.cleaners, SEED_SUPERADMIN].some((x) => x.id !== id && x.username.toUpperCase() === empId)) {
      throw new ApiError('Someone already has this employee ID.', 409, 'EMP_ID_EXISTS')
    }
    let person = db.cleaners.find((c) => c.id === id)
    if (!person) {
      person = { id: `cln-${db.nextId++}`, name: '', username: '', blockId: null, ...NO_FLOORS, password: tempPassword(), isActive: true }
      db.cleaners.push(person)
    }
    if (input.name) person.name = input.name
    if (empId) person.username = empId
    if (input.blockId !== undefined) person.blockId = input.blockId
    if (input.floors !== undefined) Object.assign(person, input.floors ?? NO_FLOORS)
    if (input.isActive !== undefined) person.isActive = input.isActive
    log(db, token, !id ? 'STAFF_CREATE' : input.isActive === undefined ? 'STAFF_UPDATE' : input.isActive ? 'USER_ACTIVATE' : 'USER_DEACTIVATE', person.name)
    save(db)
    return staffRow(person)
  },
  async deleteRoom(token, id) {
    await wait()
    const db = load()
    directorOnly(db, token)
    const [blockId = '', number = ''] = id.split('|')
    if (db.students.some((s) => s.blockId === blockId && s.roomNo === number) || db.requests.some((r) => r.blockId === blockId && r.roomNo === number)) {
      throw new ApiError('This room has a student or past requests, so it has to stay.', 409, 'ROOM_IN_USE')
    }
    db.rooms[blockId] = (db.rooms[blockId] ?? []).filter((n) => n !== number)
    log(db, token, 'ROOM_DELETE', blockName(blockId))
    save(db)
  },
  async campusImportRooms(token, rows, { addBlocks, extendBlocks }, check) {
    const isNew = (db: Db, n: string) => !blockNameProblem(n) && !db.blocks.some((b) => cleanBlock(b.name) === n) && !oldTwin(db, n)
    if (!check) {
      for (const name of addBlocks ? new Set(rows.map((r) => cleanBlock(r.block)).filter((n) => isNew(load(), n))) : []) await this.createBlock(token, { name })
    }
    await wait()
    const db = load()
    directorOnly(db, token)
    if (check && addBlocks) addForCheck(db, rows.filter((r) => isNew(db, cleanBlock(r.block))).map(({ block }) => ({ block })))
    const failed: { row: number; reason: string }[] = []
    const given = new Map<string, { number: string; floor: number }[]>()
    for (const r of rows) {
      const [block, floor] = [findBlock(db, r.block), parseFloor(r.floor ?? '')]
      if (block && floor !== null) given.set(block.id, [...(given.get(block.id) ?? []), { number: cleanRoom(r.number), floor }])
    }
    const known = new Map(db.blocks.map((b) => [b.id, { problem: roomChecker(savedRooms(db, b.id)), floorFor: floorFinder([...(given.get(b.id) ?? []), ...savedRooms(db, b.id)]) }]))
    let created = 0
    let updated = 0
    rows.forEach((r, i) => {
      const fail = (reason: string) => failed.push({ row: i + 1, reason })
      const name = cleanBlock(r.block)
      const block = findBlock(db, name)
      const number = cleanRoom(r.number)
      if (!block) return fail(oldTwin(db, name) ? t('Rename block {old} to {name} first', { old: oldName(name), name }) : (blockNameProblem(name) ?? `There is no open block ${name}`))
      if (!number) return fail('Missing or invalid room number')
      if (r.beds && bedsProblem(r.beds)) return fail(bedsProblem(r.beds)!)
      const floor = parseFloor(r.floor ?? '')
      if (r.floor && floor === null) return fail(t('Type a floor number, or G for the ground floor.'))
      const isNew = !db.rooms[block.id]!.includes(number)
      const wrong = isNew ? (extendBlocks ? roomNumberProblem(number) : known.get(block.id)!.problem(number)) : null
      if (wrong) return fail(wrong)
      const key = `${block.id}|${number}`
      const changed = (r.beds && db.beds[key] !== Number(r.beds)) || (r.type && db.types[key] !== r.type) || (floor !== null && roomFloor(db, block.id, number) !== floor)
      if (isNew) {
        db.rooms[block.id]!.push(number)
        created++
      } else if (changed) updated++
      if (isNew || floor !== null) db.floors[key] = floor ?? known.get(block.id)!.floorFor(number)
      if (r.beds) db.beds[key] = Number(r.beds)
      if (r.type) db.types[key] = r.type
    })
    for (const b of db.blocks) refloor(db, b.id)
    log(db, token, 'ROOMS_IMPORT', null, created)
    if (!check) save(db)
    return { created, updated, unchanged: rows.length - created - updated - failed.length, failed }
  },

  // The demo has no server to send notifications from.
  async pushPublicKey() {
    return null
  },
  async savePushSubscription() {},
  async removePushSubscription() {},
  async confirmDetails(_token, student) {
    await wait()
    const db = load()
    const s = db.students.find((x) => x.id === student.id)
    if (s) s.detailsConfirmed = true
    save(db)
  },
  async saveLanguage() {},
}

const IST = (5 * 60 + 30) * 60_000
/** India midnight `days - 1` days ago, like the server's windowStart. */
const windowStart = (days: number) => Date.parse(istDate(Date.now()) + 'T00:00:00Z') - IST - (days - 1) * 86_400_000
/** A report range as India-time limits, like the server's resolveAnalyticsRange. */
function rangeMs(range: ReportRange) {
  const fromMs = 'from' in range ? Date.parse(range.from + 'T00:00:00Z') - IST : windowStart(range.days)
  const toMs = 'from' in range ? Date.parse(range.to + 'T23:59:59.999Z') - IST : Date.now()
  return { fromMs, toMs, days: Math.max(1, Math.ceil((toMs - fromMs) / 86_400_000)) }
}
const blockName = (id: string) => knownBlocks.find((b) => b.id === id)?.name ?? id

const cleanRoom = (raw: string) => raw.trim().toUpperCase().replace(/\s+/g, '')
/** An open block still called just "A" would be the same building as MH A or LH A. */
const oldName = (name: string) => name.replace(/^(MH|LH) /, '')
const oldTwin = (db: Db, name: string) => (hostelOf(name) ? findBlock(db, oldName(name)) : undefined)
const findBlock = (db: Db, raw: string) => db.blocks.find((b) => !b.closedAt && cleanBlock(b.name) === cleanBlock(raw))

/** Stands in for blocks and rooms the same file adds first, while it is only being checked. Never saved. */
function addForCheck(db: Db, places: { block: string; number?: string; beds?: string }[]) {
  for (const { block, number, beds } of places) {
    let b = findBlock(db, block)
    if (!b) db.blocks.push((b = { id: `new ${cleanBlock(block)}`, name: cleanBlock(block), closedAt: null, supervisorUsername: '' }))
    const list = (db.rooms[b.id] ??= [])
    if (!number) continue
    if (!list.includes(cleanRoom(number))) list.push(cleanRoom(number))
    if (beds) db.beds[`${b.id}|${cleanRoom(number)}`] = Number(beds)
  }
}

function need(problem: string | false | null | undefined) {
  if (problem) throw new ApiError(problem, 400)
}

function blockNamed(db: Db, raw: string) {
  const name = cleanBlock(raw)
  const block = findBlock(db, name)
  if (!block) need(oldTwin(db, name) ? t('Rename block {old} to {name} first', { old: oldName(name), name }) : (blockNameProblem(name) ?? `There is no open block ${name}`))
  return block!
}

/** Goes through the rows of a people list: a bad one is reported and the rest still go in. */
function importPeople<T>(rows: T[], add: (row: T) => { did: 'created' | 'updated' | 'unchanged' }, twice: string, done: (created: number) => void): ImportSummary {
  const summary: ImportSummary = { created: 0, updated: 0, unchanged: 0, failed: [] }
  const keys = rows.map((r) => String((r as Record<string, string>).empId ?? (r as Record<string, string>).username).trim().toLowerCase())
  rows.forEach((row, i) => {
    try {
      if (keys.indexOf(keys[i]!) < i) throw new ApiError(twice, 400)
      summary[add(row).did]++
    } catch (err) {
      summary.failed.push({ row: i + 1, reason: (err as Error).message })
    }
  })
  done(summary.created)
  return summary
}

/** The room a student is being put in: it must exist, so a typing mistake can't make a new one. */
function findRoom(db: Db, block: string, room: string) {
  const b = findBlock(db, block)
  if (!b) throw new ApiError('That block does not exist or is closed.', 400, 'BLOCK_NOT_FOUND')
  const number = cleanRoom(room)
  if (!db.rooms[b.id]?.includes(number)) throw new ApiError('That room does not exist in this block. Add the room first.', 400, 'ROOM_NOT_FOUND')
  return { blockId: b.id, roomNo: number }
}

/** Refuses if every bed is taken by someone else, like the server. */
function needBed(db: Db, { blockId, roomNo }: { blockId: string | null; roomNo: string | null }, exceptId?: string) {
  const beds = db.beds[`${blockId}|${roomNo}`]
  const living = db.students.filter((s) => s.id !== exceptId && s.isActive !== false && s.blockId === blockId && s.roomNo === roomNo).length
  if (roomNo && beds && living >= beds) throw new ApiError(`Room ${roomNo} is full (${living} of ${beds} beds taken)`, 409, 'ROOM_FULL')
}

function vitEmail(email: string) {
  if (!email.endsWith(`@${VIT_EMAIL_DOMAIN}`)) throw new ApiError(`Students sign in with a VIT email (@${VIT_EMAIL_DOMAIN})`, 400, 'INVALID_VALUE')
}

const staffRow = (c: Db['cleaners'][number]): StaffMember => ({ id: c.id, name: c.name, empId: c.username, blockId: c.blockId, blockName: c.blockId ? blockName(c.blockId) : null, minFloor: c.minFloor, maxFloor: c.maxFloor, isActive: c.isActive })

function blockById(db: Db, id: string) {
  const b = db.blocks.find((x) => x.id === id)
  if (!b) throw new ApiError('Block not found.', 404)
  return b
}

function nameFree(db: Db, name: string, exceptId?: string) {
  const problem = blockNameProblem(name)
  if (problem) throw new ApiError(problem, 400)
  const taken = db.blocks.find((b) => b.id !== exceptId && cleanBlock(b.name) === name)
  if (taken?.closedAt) throw new ApiError('A closed block has this name. Reopen it instead.', 409, 'BLOCK_EXISTS_CLOSED')
  if (taken) throw new ApiError('A block with this name already exists.', 409, 'BLOCK_EXISTS')
  const twin = oldTwin(db, name)
  if (twin && twin.id !== exceptId) throw new ApiError(t('Block {name} does not say MH or LH yet. Rename it first.', { name: oldName(name) }), 409, 'BLOCK_NEEDS_HOSTEL')
}

/** Like the server: one account per email, one student per registration number. */
function studentFree(db: Db, email?: string, regNo?: string | null, exceptId?: string) {
  const others = db.students.filter((s) => s.id !== exceptId)
  if (email && others.some((s) => s.email === email)) throw new ApiError('Someone already has this email.', 409, 'EMAIL_EXISTS')
  if (regNo && others.some((s) => s.regNo === regNo)) throw new ApiError('Another student already has this registration number.', 409, 'REGNO_EXISTS')
}

const studentRow = (s: Db['students'][number]): StudentAccount => ({
  id: s.id,
  name: s.name,
  email: s.email,
  regNo: s.regNo ?? null,
  blockId: s.blockId,
  blockName: s.blockId ? blockName(s.blockId) : null,
  roomId: s.roomNo ? `${s.blockId}|${s.roomNo}` : null,
  roomNumber: s.roomNo,
  isActive: s.isActive !== false,
  createdAt: new Date().toISOString(),
})

const supervisorRow = (s: SupAccount): SupervisorAccount => ({
  id: s.id,
  username: s.username,
  email: s.email ?? null,
  name: s.name,
  blockId: s.blockId,
  blockName: s.blockId ? blockName(s.blockId) : null,
  blocks: blockIdsOf(s).map((id) => ({ id, name: blockName(id) })),
  isActive: s.isActive,
  mustChangePassword: s.mustChangePassword,
  lastLoginAt: s.lastLoginAt ?? null,
})

function campusRow(db: Db, b: Db['blocks'][number]): CampusBlock {
  const people = db.students.filter((s) => s.blockId === b.id)
  const requests = db.requests.filter((r) => r.blockId === b.id)
  const rooms = db.rooms[b.id] ?? []
  const living = new Map<string, number>()
  for (const s of people) if (s.roomNo && s.isActive !== false) living.set(s.roomNo, (living.get(s.roomNo) ?? 0) + 1)
  return {
    ...b,
    rooms: rooms.length,
    roomsWithoutBeds: rooms.filter((n) => !db.beds[`${b.id}|${n}`]).length,
    overfullRooms: [...living].filter(([n, count]) => count > (db.beds[`${b.id}|${n}`] ?? Infinity)).length,
    students: people.filter((s) => s.isActive !== false).length,
    supervisors: db.supervisors.filter((s) => s.isActive && blockIdsOf(s).includes(b.id)).length,
    openRequests: requests.filter((r) => isOpen(r.status)).length,
    neverUsed: !people.length && !requests.length && !db.cleaners.some((c) => c.blockId === b.id),
  }
}

function yearEndCounts(db: Db) {
  const made = db.requests.filter((r) => r.studentId)
  return {
    students: db.students.length,
    openRequests: db.requests.filter((r) => isOpen(r.status)).length,
    requests: made.length,
    since: made.map((r) => r.createdAt).sort()[0] ?? null,
  }
}

/** Adds a line to the demo's activity log. The caller saves. */
function log(db: Db, token: string, action: string, targetName: string | null, count: number | null = null) {
  const actor = whoami(db, token).user
  db.auditLogs.unshift({ id: `aud-${Date.now()}-${db.auditLogs.length}`, actorId: actor.id, actorName: actor.name, action, target: null, targetName, count, at: new Date().toISOString() })
}

/** `picked` is one block, or MH or LH for all of that hostel's. */
const inPicked = (blockId: string, picked: string) => (isHostel(picked) ? hostelOf(blockName(blockId)) === picked : blockId === picked)

/** Requests a staff member may see: a supervisor their own block; the Director all, or one block. */
function inScope(who: Who, blockId?: string) {
  if (who.role === 'superadmin') return (r: Db['requests'][number]) => !blockId || inPicked(r.blockId, blockId)
  if (who.role === 'supervisor') return (r: Db['requests'][number]) => looksAfter(who, r.blockId) && (!blockId || r.blockId === blockId)
  throw new ApiError('Request not found.', 404)
}

/** Warden controls: the Director anywhere, a supervisor in their own block. */
const wardenOf = (who: Who, blockId: string) => who.role === 'superadmin' || looksAfter(who, blockId)

const looksAfter = (who: Who, blockId: string) => who.role === 'supervisor' && (who.user.blocks ?? []).some((b) => b.id === blockId)

/** Same words as the server. */
const NOT_REGISTERED = 'This Google account is not registered. Students: use your VIT student email. Staff: ask the Superadmin to add this email.'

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
  let waitingLong = 0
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
    if (isPend && !hasWorker) {
      unassigned++
      if (Date.now() - Date.parse(r.createdAt) > 3 * 3_600_000) waitingLong++
    }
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
    bottlenecks: waitingLong
      ? [{ kind: 'LONG_UNASSIGNED', severity: 'warning', title: `${waitingLong} request(s) waiting >3h without assignment`, detail: 'Unassigned requests are delaying response SLA.' }]
      : [],
    byRoom,
    byWorker,
    assignmentHistory: history,
  }
}

/** Same numbers as the server's /supervisor/insights, worked out from the demo data. */
function computeInsights(rows: Db['requests'], range: ReportRange): Insights {
  const { fromMs, toMs, days } = rangeMs(range)
  const inWindow = rows.filter((r) => Date.parse(r.createdAt) >= fromMs && Date.parse(r.createdAt) <= toMs)
  const totals = { requests: inWindow.length, done: 0, unconfirmed: 0, couldNotComplete: 0, expired: 0, cancelled: 0, cancelledByStaff: 0, open: 0 }
  const assign: number[] = []
  const done: number[] = []
  const byHour = Array<number>(24).fill(0)
  const perDay = new Map<string, { requests: number; done: number }>()
  for (let i = 0; i < days; i++) perDay.set(istDate(fromMs + i * 86_400_000), { requests: 0, done: 0 })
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
  return {
    days,
    totals,
    minutesToAssign: { average: avg(assign), median: sorted.length ? round1(sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2) : null },
    hoursToDone: { average: avg(done) },
    perDay: [...perDay].map(([date, v]) => ({ date, ...v })),
    byHour,
  }
}
