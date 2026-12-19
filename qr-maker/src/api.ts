// Talks to the CleanVIT server through this site's /api proxy (see vercel.json),
// so the sign-in cookie stays on this site. The server must list this site in CORS_ORIGINS.
const BASE = ((import.meta.env.VITE_API_URL as string | undefined) ?? '/api').replace(/\/$/, '')

export class ApiError extends Error {
  constructor(message: string, readonly status: number, readonly code?: string) {
    super(message)
  }
}

const MESSAGES: Record<string, string> = {
  USE_STAFF_LOGIN: 'This is not an MH Director account.',
  INVALID_CREDENTIALS: 'Wrong username or password.',
}

async function call<T>(path: string, init: { method?: string; body?: unknown } = {}): Promise<T> {
  const method = init.method ?? 'GET'
  let res: Response
  try {
    res = await fetch(BASE + path, {
      method,
      credentials: 'include',
      ...(method === 'GET' ? {} : { headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(init.body ?? {}) }),
    })
  } catch {
    throw new ApiError("Can't reach the CleanVIT server. Check your internet.", 0, 'NETWORK')
  }
  const data = res.status === 204 ? null : await res.json().catch(() => null)
  if (!res.ok) {
    const code: string | undefined = data?.error?.code
    const msg = (code && MESSAGES[code]) || (res.status === 401 && path === '/auth/staff/login' ? 'Wrong username or password.' : data?.error?.message) || 'Something went wrong. Try again.'
    throw new ApiError(msg, res.status, code)
  }
  return data as T
}

export interface Me {
  id: string
  role: string
  name: string
}
export interface Block {
  id: string
  name: string
}
export interface StudentRow {
  regNo: string
  email: string
  name: string
  block: string
  room: string
}
export interface CodeResult {
  index: number
  code: string | null
  problem: 'MISSING_FIELDS' | 'BAD_EMAIL' | 'ROOM_NOT_FOUND' | null
}

const DIRECTOR = ['SUPERADMIN', 'ADMIN']

export const api = {
  async me(): Promise<Me | null> {
    try {
      const me = await call<Me>('/me')
      return DIRECTOR.includes(me.role) ? me : null
    } catch {
      return null
    }
  },
  async login(username: string, password: string): Promise<Me> {
    await call('/auth/staff/login', { method: 'POST', body: { username: username.trim(), password, portal: 'director' } })
    const me = await api.me()
    if (!me) throw new ApiError('This is not an MH Director account.', 403)
    return me
  },
  logout: () => call('/auth/logout', { method: 'POST' }).catch(() => undefined),
  blocks: async () => (await call<{ items: Block[] }>('/blocks')).items,
  makeCodes: async (rows: StudentRow[]) => (await call<{ items: CodeResult[] }>('/director/allotment-codes', { method: 'POST', body: { rows } })).items,
}
