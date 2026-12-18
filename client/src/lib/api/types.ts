import { t } from '@/lib/i18n'
import type {
  AuditLogItem,
  Block,
  CleanerWorkload,
  CleaningRequest,
  Feedback,
  FloorGroupConfig,
  Insights,
  ManagedUser,
  NewRequestInput,
  RatingInput,
  Role,
  Session,
  SlotAvailabilityResponse,
  Student,
  SuperadminAnalytics,
  TimeSlotConfig,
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
  loginSupervisor(username: string, password: string): Promise<Session>
  getSession(token: string): Promise<Session>
  logout(token: string): Promise<void>

  getBlocks(): Promise<Block[]>
  updateProfile(token: string, input: { blockId: string; roomNo: string }): Promise<Student>

  slotAvailability(token: string, blockId: string, floor: number, date: string): Promise<SlotAvailabilityResponse>
  createRequest(token: string, input: NewRequestInput): Promise<CleaningRequest>
  myRequests(token: string): Promise<CleaningRequest[]>
  getRequest(token: string, id: string): Promise<CleaningRequest>
  confirmRequest(token: string, id: string, rating?: RatingInput): Promise<CleaningRequest>
  reportUncleaned(
    token: string,
    id: string,
    input: { reason: string; createFollowUp?: boolean; slotDate?: string; slotStart?: string; slotEnd?: string },
  ): Promise<{ reported: CleaningRequest; followUp: CleaningRequest | null }>
  /** Rate (or re-rate) a confirmed cleaning, up to RATING_WINDOW_DAYS later. */
  rateRequest(token: string, id: string, rating: RatingInput): Promise<CleaningRequest>
  cancelRequest(token: string, id: string): Promise<CleaningRequest>

  /** Cleaner endpoints */
  cleanerRequests(token: string): Promise<CleaningRequest[]>
  cleanerStart(token: string, id: string): Promise<CleaningRequest>
  cleanerComplete(token: string, id: string): Promise<CleaningRequest>

  /** Every request in the supervisor's block, pending first (oldest first), then newest. */
  supervisorRequests(token: string): Promise<CleaningRequest[]>
  supervisorCleaners(token: string): Promise<CleanerWorkload[]>
  assignRequest(token: string, id: string, cleanerId?: string, note?: string): Promise<CleaningRequest>
  reassignRequest(token: string, id: string, cleanerId: string, note?: string): Promise<CleaningRequest>
  supervisorComplete(token: string, id: string): Promise<CleaningRequest>
  couldNotComplete(token: string, id: string, reason: string): Promise<CleaningRequest>
  supervisorInsights(token: string, days: 7 | 30): Promise<Insights>
  /** Every request in the block for the period, oldest first, for the Excel download. */
  supervisorReport(token: string, days: 7 | 30): Promise<CleaningRequest[]>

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
