import type { Block, CleaningRequest, Feedback, Session, Student } from '@/lib/types'
import { ApiError, type Api } from './types'

// Calls the real Express API (Sohum). Paths follow the API list agreed on Day 1.

const BASE = (import.meta.env.VITE_API_URL as string | undefined)?.replace(/\/$/, '') ?? ''

async function call<T>(path: string, init: RequestInit & { token?: string } = {}): Promise<T> {
  const { token, headers, ...rest } = init
  const res = await fetch(BASE + path, {
    ...rest,
    headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...headers,
    },
  })
  const body = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) throw new ApiError(body?.message ?? 'Something went wrong. Try again.', res.status)
  return body as T
}

const json = (data: unknown) => JSON.stringify(data)

export const httpApi: Api = {
  mode: 'http',
  loginStudent: (credential) => call<Session>('/auth/google', { method: 'POST', body: json({ credential }) }),
  loginSupervisor: (username, password) =>
    call<Session>('/auth/supervisor', { method: 'POST', body: json({ username, password }) }),
  getSession: (token) => call<Session>('/me', { token }),
  getBlocks: () => call<Block[]>('/blocks'),
  updateProfile: (token, input) => call<Student>('/me', { method: 'PUT', token, body: json(input) }),
  createRequest: (token, input) => call<CleaningRequest>('/requests', { method: 'POST', token, body: json(input) }),
  myRequests: (token) => call<CleaningRequest[]>('/requests/mine', { token }),
  getRequest: (token, id) => call<CleaningRequest>(`/requests/${id}`, { token }),
  confirmRequest: (token, id) => call<CleaningRequest>(`/requests/${id}/confirm`, { method: 'POST', token }),
  supervisorRequests: (token, status) =>
    call<CleaningRequest[]>(`/supervisor/requests${status ? `?status=${status}` : ''}`, { token }),
  assignRequest: (token, id) => call<CleaningRequest>(`/supervisor/requests/${id}/assign`, { method: 'POST', token }),
  getFeedback: (token, id) => call<Feedback[]>(`/requests/${id}/feedback`, { token }),
  postFeedback: (token, id, message) =>
    call<Feedback>(`/requests/${id}/feedback`, { method: 'POST', token, body: json({ message }) }),
}
