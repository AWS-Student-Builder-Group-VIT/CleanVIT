import type { Block, CleaningRequest, Feedback, NewRequestInput, RequestStatus, Session, Student } from '@/lib/types'

/**
 * Everything the frontend needs from the backend.
 * `mock.ts` fakes it in the browser; `http.ts` calls Sohum's Express API.
 */
export interface Api {
  mode: 'mock' | 'http'

  /** Student sign-in. `credential` is the Google ID token (http) or the typed email (mock). */
  loginStudent(credential: string, name?: string): Promise<Session>
  loginSupervisor(username: string, password: string): Promise<Session>
  getSession(token: string): Promise<Session>

  getBlocks(): Promise<Block[]>
  updateProfile(token: string, input: { blockId: string; roomNo: string }): Promise<Student>

  createRequest(token: string, input: NewRequestInput): Promise<CleaningRequest>
  myRequests(token: string): Promise<CleaningRequest[]>
  getRequest(token: string, id: number): Promise<CleaningRequest>
  confirmRequest(token: string, id: number): Promise<CleaningRequest>

  supervisorRequests(token: string, status?: RequestStatus): Promise<CleaningRequest[]>
  assignRequest(token: string, id: number): Promise<CleaningRequest>

  getFeedback(token: string, requestId: number): Promise<Feedback[]>
  postFeedback(token: string, requestId: number, message: string): Promise<Feedback>
}

export class ApiError extends Error {
  status: number
  constructor(message: string, status = 400) {
    super(message)
    this.status = status
  }
}
