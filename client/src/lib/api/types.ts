import { t } from '@/lib/i18n'
import type {
  AuditLogItem,
  Block,
  Campus,
  CampusRoom,
  NewBlock,
  RemoveOutcome,
  RoomImportRow,
  RoomImportSummary,
  StaffInput,
  StaffMember,
  RoomTimetable,
  Student,
  SlotLimit,
  CleanerWorkload,
  DirectorOverview,
  ImportResult,
  ReportRange,
  StudentAccount,
  StudentImportRow,
  StudentImportSummary,
  SupervisorAccount,
  CleaningRequest,
  Feedback,
  FloorGroupConfig,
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
} from '@/lib/types'

/**
 * Everything the frontend needs from the backend.
 * `mock.ts` fakes it in the browser; `http.ts` calls Sohum's Fastify API in /server.
 */
export interface Api {
  mode: 'mock' | 'http'

  /**
   * Student sign-in. `credential` is a Google ID token, or an email for the mock and for
   * the backend's /dev/login (when VITE_DEV_LOGIN=true).
   */
  loginStudent(credential: string, name?: string): Promise<Session>
  /**
   * Staff sign-in. `portal` is the sign-in page used: 'director' accepts only Superadmin
   * accounts, 'staff' only supervisors and housekeepers.
   */
  loginSupervisor(username: string, password: string, portal?: 'staff' | 'director'): Promise<Session>
  /**
   * Staff whose account still has its temporary password: right after loginSupervisor fails
   * with MUST_CHANGE_PASSWORD, set a new one (then sign in again with it).
   */
  changePassword(currentPassword: string, newPassword: string): Promise<void>
  getSession(token: string): Promise<Session>
  /** `cleanUp` still needs the old session, so the server is told after it. Sign-ins wait for both. */
  logout(token: string, cleanUp?: Promise<unknown>): Promise<void>

  getBlocks(): Promise<Block[]>
  /** Short names of the open blocks ("A"), for the sign-in page: works signed out. */
  blockNames(): Promise<string[]>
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
  getRequest(token: string, id: string): Promise<CleaningRequest>
  confirmRequest(token: string, id: string): Promise<CleaningRequest>
  reportUncleaned(
    token: string,
    id: string,
    input: { reason: string; createFollowUp?: boolean; slotDate?: string; slotStart?: string; slotEnd?: string },
  ): Promise<{ reported: CleaningRequest; followUp: CleaningRequest | null }>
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
   * Every request in the supervisor's block, pending first (oldest first), then newest.
   * The Superadmin gets every block, or one when `blockId` is given.
   */
  supervisorRequests(token: string, blockId?: string): Promise<CleaningRequest[]>
  supervisorCleaners(token: string, blockId?: string): Promise<CleanerWorkload[]>
  /** Mark assigned, with the housekeeper sent (name and employee ID). */
  assignRequest(token: string, id: string, worker?: Worker): Promise<CleaningRequest>
  reassignRequest(token: string, id: string, cleanerId: string, note?: string): Promise<CleaningRequest>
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
  directorOverview(token: string, range: ReportRange): Promise<DirectorOverview>

  /** Superadmin only: supervisor accounts, students, and bulk imports. */
  supervisors(token: string): Promise<SupervisorAccount[]>
  createSupervisor(token: string, input: { username: string; name: string; blockId: string }): Promise<{ temporaryPassword: string }>
  resetSupervisorPassword(token: string, id: string): Promise<{ temporaryPassword: string }>
  setUserActive(token: string, id: string, isActive: boolean): Promise<void>
  importStudents(token: string, rows: StudentImportRow[]): Promise<ImportResult>
  importRooms(token: string, rows: { block: string; number: string }[]): Promise<ImportResult>

  superadminStudents(token: string, params?: { q?: string; blockId?: string; noRoom?: boolean; page?: number; pageSize?: number }): Promise<{ items: StudentAccount[]; page: number; pageSize: number; total: number }>
  superadminCreateStudent(token: string, input: { name: string; email: string; regNo?: string; block: string; room: string }): Promise<StudentAccount>
  superadminUpdateStudent(token: string, id: string, input: { name?: string; email?: string; regNo?: string; block?: string; room?: string; isActive?: boolean }): Promise<StudentAccount>
  superadminDeleteStudent(token: string, id: string): Promise<RemoveOutcome>
  superadminImportStudents(token: string, rows: StudentImportRow[]): Promise<StudentImportSummary>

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
  addRooms(token: string, blockId: string, numbers: string[], beds?: number): Promise<{ created: number; skipped: number }>
  /** `missing`: rooms typed that this block does not have. */
  setBeds(token: string, blockId: string, numbers: string[], beds: number): Promise<{ updated: number; missing: string[] }>
  deleteRoom(token: string, id: string): Promise<void>
  /** `addBlocks` also adds blocks the file names that don't exist yet. */
  campusImportRooms(token: string, rows: RoomImportRow[], addBlocks: boolean): Promise<RoomImportSummary>

  /** Superadmin endpoints */
  superadminUsers(token: string, role?: Role): Promise<ManagedUser[]>
  superadminCreateCleaner(token: string, input: { name: string; username: string; blockId?: string | null }): Promise<{ id: string; name: string; username: string | null; temporaryPassword: string }>
  superadminToggleUser(token: string, id: string, isActive: boolean): Promise<{ id: string; isActive: boolean }>
  superadminFloorGroups(token: string, blockId?: string): Promise<FloorGroupConfig[]>
  superadminUpsertFloorGroup(token: string, input: Omit<FloorGroupConfig, 'id'>): Promise<FloorGroupConfig>
  superadminTimeSlots(token: string): Promise<TimeSlotConfig[]>
  superadminUpsertTimeSlot(token: string, input: Omit<TimeSlotConfig, 'id'>): Promise<TimeSlotConfig>
  superadminAnalytics(token: string): Promise<SuperadminAnalytics>
  superadminAuditLogs(token: string): Promise<AuditLogItem[]>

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
