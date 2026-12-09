import { httpApi } from './http'
import { mockApi } from './mock'

// Set VITE_API_URL in client/.env to switch from the in-browser mock to the real backend.
export const api = import.meta.env.VITE_API_URL ? httpApi : mockApi

export { ApiError } from './types'
