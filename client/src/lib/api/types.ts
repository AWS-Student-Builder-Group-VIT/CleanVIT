import type { Hostel } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import type {
  ActivityPage,
  ActivityQuery,
  Block,
  Campus,
  CampusRoom,
  NewBlock,
  RemoveOutcome,
  RoomImportRow,
  StaffInput,
  StaffMember,
  RoomTimetable,
  Student,
  SlotLimit,
  CleanerWorkload,
  DirectorOverview,
  ImportResult,
  ReportRange,
  StudentAccount, StudentExport, YearEnd,
  StudentImportRow,
  ImportSummary,
  NewPassword,
  StaffImportRow,
  SupervisorImportRow,
  SupervisorAccount,
  CleaningRequest,
  Feedback,
  FindRequests,
  StudentAlert,
  FloorGroup,
  RoomLayout,
  Insights,
  ManagedUser,
  NewRequestInput,
  OperationsAnalytics,
  Role,
  Session,
  SlotAvailabilityResponse,
  StudentTimetable,
  TimetableEntryInput,
  SuperadminAnalytics,
  TimeSlotConfig,
  Worker,
  RoomUsage,
  FeedbackReview,
} from '@/lib/types'

/**
 * Everything the frontend needs from the backend.
 * `mock.ts` fakes it in the browser; `http.ts` calls Sohum's Fastify API in /server.
 */
export interface Api {
  mode: 'mock' | 'http'

  /**
   * Everyone's sign-in: the email decides whether they are a student, a supervisor or the Superadmin.
   * `credential` is a Google ID token, or an email for the mock and for
   * the backend's /dev/login (when VITE_DEV_LOGIN=true).
   */
  loginGoogle(credential: string, name?: string): Promise<Session>
  /** The Google account the Superadmin signs in with, or null. */
  ownGoogle(token: string): Promise<string | null>
  /** Superadmin only: sign in with this Google account from now on. */
  linkGoogle(token: string, credential: string, password: string): Promise<string>
  /**
   * Spare staff sign-in with a password (not linked from the sign-in page). `portal` is the sign-in page used: 'director' accepts only Superadmin
   * accounts, 'staff' only supervisors and housekeepers.
   */
  loginSupervisor(username: string, password: string, portal?: 'staff' | 'director'): Promise<Session>
  /**
   * Staff whose account still has its temporary password: right after loginSupervisor fails
   * with MUST_CHANGE_PASSWORD, set a new one (then sign in again with it).
   */
  /** Staff only. With the temporary password at first sign-in, or later with a `token`. Signs out their other devices. */
  changePassword(currentPassword: string, newPassword: string, token?: string): Promise<void>
  getSession(token: string): Promise<Session>
  /** `cleanUp` still needs the old session, so the server is told after it. Sign-ins wait for both. */
  logout(token: string, cleanUp?: Promise<unknown>): Promise<void>

  getBlocks(): Promise<Block[]>
  /** Names of the open blocks ("MH A") and what each one's button signs in with. Works signed out. */
  blockNames(): Promise<{ items: string[]; usernames: Record<string, string> }>
  getTimetable(token: string): Promise<StudentTimetable | null>
  /** Roommates who uploaded a timetable, and everyone's class times merged (no names). */
  roomTimetable(token: string): Promise<RoomTimetable>
  importTimetable(token: string, input: { sourceText: string; semester?: string }): Promise<StudentTimetable>
  saveTimetableEntries(token: string, entries: TimetableEntryInput[]): Promise<StudentTimetable>
  deleteTimetable(token: string): Promise<void>

  /** Room cleanings the student's room has used this year, and the yearly limit (156). */
  roomUsage(token: string): Promise<RoomUsage>
  slotAvailability(token: string, blockId: string, floor: number, date: string): Promise<SlotAvailabilityResponse>
  createRequest(token: string, input: NewRequestInput): Promise<CleaningRequest>
  myRequests(token: string): Promise<CleaningRequest[]>
  /** The student's Alerts tab: the last 30 days, newest first. */
  myAlerts(token: string): Promise<StudentAlert[]>
  getRequest(token: string, id: string): Promise<CleaningRequest>
  confirmRequest(token: string, id: string): Promise<CleaningRequest>
  /** Tell the supervisor it wasn't cleaned. A follow-up is booked like any other request, with `parentRequestId`. */
  reportUncleaned(token: string, id: string, reason: string): Promise<CleaningRequest>
  /** Cancel an open request; the supervisor is told why. */
  cancelRequest(token: string, id: string, reason: string): Promise<CleaningRequest>
  /** Can't make today's slot: move to the backup slot (needs a reason). */
  skipToday(token: string, id: string, reason: string): Promise<CleaningRequest>
  /** Answer "was your room cleaned today?". No moves it to the backup slot. */
  dayCheck(token: string, id: string, done: boolean, reason?: string): Promise<CleaningRequest>

  /** Cleaner endpoints */
  cleanerRequests(token: string): Promise<CleaningRequest[]>
  cleanerStart(token: string, id: string): Promise<CleaningRequest>
  cleanerComplete(token: string, id: string): Promise<CleaningRequest>

  /**
   * On these, `blockId` can also be MH or LH, for every block of that hostel.
   * Every request in the supervisor's block, pending first (oldest first), then newest.
   * The Superadmin gets every block, or one when `blockId` is given.
   */
  supervisorRequests(token: string, blockId?: string): Promise<CleaningRequest[]>
  /** Latest good and bad student messages in the block. */
  supervisorFeedback(token: string, blockId?: string): Promise<FeedbackReview[]>
  /** The same list, a page at a time: everything, one booked day (`date`), or rooms whose number has `room` in it. */
  findRequests(token: string, find: FindRequests, blockId?: string): Promise<{ items: CleaningRequest[]; total: number }>
  /** How many requests were cleaned so far, including the ones the list no longer shows. */
  closedCounts(token: string, blockId?: string): Promise<{ DONE: number; CANCELLED: number }>
  /** Who can go to this block. With a slot, `busy` says who already has a room then. */
  supervisorCleaners(token: string, blockId: string, slot?: { date: string; start: string }): Promise<CleanerWorkload[]>
  /** Mark assigned, with the housekeeper sent (name and employee ID). */
  assignRequest(token: string, id: string, worker?: Worker): Promise<CleaningRequest>
  /** Send someone else to a request that is already assigned. */
  reassignRequest(token: string, id: string, worker: Worker): Promise<CleaningRequest>
  supervisorComplete(token: string, id: string): Promise<CleaningRequest>
  couldNotComplete(token: string, id: string, reason: string): Promise<CleaningRequest>
  /** Supervisor/Director cancels an open request; the student is told why. */
  supervisorCancel(token: string, id: string, reason: string): Promise<CleaningRequest>
  supervisorInsights(token: string, range: ReportRange, blockId?: string): Promise<Insights>
  supervisorAnalytics(token: string, range: ReportRange, blockId?: string): Promise<OperationsAnalytics>
  /** Every request in the block (Director: every block, or one) for the period, oldest first, for the Excel download. */
  /** `range` (from/to dates or a day count) wins over `days`, so the Excel matches the dashboard. */
  supervisorReport(token: string, range: ReportRange, blockId?: string): Promise<CleaningRequest[]>

  /** Superadmin: every block side by side. */
  directorOverview(token: string, range: ReportRange, hostel?: Hostel): Promise<DirectorOverview>

  /** Superadmin only: supervisor accounts, students, and bulk imports. */
  supervisors(token: string): Promise<SupervisorAccount[]>
  createSupervisor(token: string, input: { username: string; name: string; blockId: string }): Promise<{ temporaryPassword: string }>
  resetSupervisorPassword(token: string, id: string): Promise<{ temporaryPassword: string }>
  setUserActive(token: string, id: string, isActive: boolean): Promise<void>
  importStudents(token: string, rows: StudentImportRow[]): Promise<ImportResult>
  importRooms(token: string, rows: { block: string; number: string }[]): Promise<ImportResult>

  superadminStudents(token: string, params?: { q?: string; blockId?: string; noRoom?: boolean; roomId?: string; page?: number; pageSize?: number }): Promise<{ items: StudentAccount[]; page: number; pageSize: number; total: number }>
  superadminCreateStudent(token: string, input: { name: string; email: string; regNo?: string; block: string; room: string }): Promise<StudentAccount>
  superadminUpdateStudent(token: string, id: string, input: { name?: string; email?: string; regNo?: string; block?: string; room?: string; isActive?: boolean }): Promise<StudentAccount>
  superadminDeleteStudent(token: string, id: string): Promise<RemoveOutcome>
  allStudents(token: string): Promise<StudentExport[]>
  /** What ending the year would remove. */
  yearEnd(token: string): Promise<YearEnd>
  /** Removes every student for good. `students` is how many the person saw and typed; any other number is refused. */
  endYear(token: string, students: number): Promise<YearEnd>
  /**
   * The imports. With `check` nothing is saved: they say what would happen, as if the rooms or
   * blocks in it were already there.
   */
  superadminImportStudents(token: string, rows: StudentImportRow[], check?: { rooms: { block: string; number: string; beds: string }[] }): Promise<ImportSummary>
  importStaff(token: string, rows: StaffImportRow[], check?: { blocks: string[] }): Promise<ImportSummary>
  importSupervisors(token: string, rows: SupervisorImportRow[], check?: { blocks: string[] }): Promise<ImportSummary & { passwords: NewPassword[] }>

  superadminSupervisors(token: string): Promise<SupervisorAccount[]>
  superadminCreateSupervisor(token: string, input: { name: string; username: string; email?: string; blockIds: string[] }): Promise<SupervisorAccount & { temporaryPassword: string }>
  superadminUpdateSupervisor(token: string, id: string, input: { name?: string; email?: string; blockIds?: string[]; isActive?: boolean }): Promise<SupervisorAccount>
  superadminDeleteSupervisor(token: string, id: string): Promise<RemoveOutcome>

  /** The cleaning staff list supervisors pick from. No `id` adds someone. */
  staff(token: string): Promise<StaffMember[]>
  saveStaff(token: string, id: string | undefined, input: StaffInput): Promise<StaffMember>

  /** Campus setup: blocks and rooms. */
  campus(token: string): Promise<Campus>
  createBlock(token: string, input: NewBlock): Promise<{ id: string; name: string; rooms: number }>
  renameBlock(token: string, id: string, name: string): Promise<void>
  /** Deletes a never-used block, closes one with history; refused while it has students or open requests. */
  deleteBlock(token: string, id: string): Promise<'deleted' | 'closed'>
  reopenBlock(token: string, id: string): Promise<void>
  blockRooms(token: string, blockId: string): Promise<{ rooms: CampusRoom[]; limits: SlotLimit[] }>
  editLayout(token: string, blockId: string, layout: RoomLayout): Promise<{ created: number; updated: number }>
  /** Sets every floor again from the room numbers, with 101 on the ground (0) or first (1) floor. */
  setGroundFloor(token: string, blockId: string, floorOf101: 0 | 1): Promise<{ updated: number }>
  /** Replaces all the block's booking groups. */
  saveFloorGroups(token: string, blockId: string, groups: FloorGroup[]): Promise<void>
  deleteRoom(token: string, id: string): Promise<void>
  /** `addBlocks` also adds blocks the file names that don't exist yet, `extendBlocks` rooms outside a block's floors. */
  campusImportRooms(token: string, rows: RoomImportRow[], options: { addBlocks: boolean; extendBlocks: boolean }, check?: boolean): Promise<ImportSummary>

  /** Superadmin endpoints */
  superadminUsers(token: string, role?: Role): Promise<ManagedUser[]>
  superadminCreateCleaner(token: string, input: { name: string; username: string; blockId?: string | null }): Promise<{ id: string; name: string; username: string | null; temporaryPassword: string }>
  superadminToggleUser(token: string, id: string, isActive: boolean): Promise<{ id: string; isActive: boolean }>
  superadminTimeSlots(token: string): Promise<TimeSlotConfig[]>
  superadminUpsertTimeSlot(token: string, input: Omit<TimeSlotConfig, 'id'>): Promise<TimeSlotConfig>
  superadminAnalytics(token: string): Promise<SuperadminAnalytics>
  superadminAuditLogs(token: string, query?: ActivityQuery): Promise<ActivityPage>

  getFeedback(token: string, requestId: string): Promise<Feedback[]>
  postFeedback(token: string, requestId: string, message: string): Promise<Feedback>

  /** Phone notifications. The key is null when the server has push turned off (and in the demo). */
  pushPublicKey(): Promise<string | null>
  savePushSubscription(sub: PushSubscriptionJSON): Promise<void>
  removePushSubscription(endpoint: string): Promise<void>
  /** Remember the app language on the server, so notifications use it. */
  /** The student says their name, block and room are right. */
  confirmDetails(token: string, student: Student): Promise<void>
  saveLanguage(lang: 'en' | 'hi' | 'ta'): Promise<void>
}

export class ApiError extends Error {
  status: number
  code?: string
  constructor(message: string, status = 400, code?: string) {
    // Shown to the user as is, so translate it (unknown server text stays in English).
    super(t(message))
    this.status = status
    this.code = code
  }
}
