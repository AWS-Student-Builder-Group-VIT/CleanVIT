import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api, ApiError } from '@/lib/api'
import { disablePush, resyncPush } from '@/lib/push'
import type { Session, Student } from '@/lib/types'

export const TOKEN_KEY = 'cleanvit-token'

interface AuthValue {
  session: Session | null
  loading: boolean
  /** Why the saved sign-in can't be checked yet, while it keeps trying. */
  waiting: string
  signIn: (s: Session) => void
  signOut: () => void
  setStudent: (s: Student) => void
}

const RETRY_MS = 5000

/** No internet, too many calls, or a server fault: says nothing about whether the sign-in is still good. */
const isTemporary = (err: unknown): err is ApiError => err instanceof ApiError && (err.status === 0 || err.status === 429 || err.status >= 500)

const AuthContext = createContext<AuthValue | null>(null)

// Each tab keeps its own login (sessionStorage), so a student and a supervisor can be
// signed in side by side for the demo. localStorage remembers the last login for when
// the installed app is reopened.
function readToken() {
  try {
    return sessionStorage.getItem(TOKEN_KEY) ?? localStorage.getItem(TOKEN_KEY)
  } catch {
    return null
  }
}

function writeToken(token: string | null) {
  try {
    if (token) {
      sessionStorage.setItem(TOKEN_KEY, token)
      localStorage.setItem(TOKEN_KEY, token)
    } else {
      sessionStorage.removeItem(TOKEN_KEY)
      localStorage.removeItem(TOKEN_KEY)
    }
  } catch {
    /* storage blocked: the session lasts until the tab closes */
  }
}

export function AuthProvider({ children }: { children: ReactNode }) {
  const qc = useQueryClient()
  const [session, setSession] = useState<Session | null>(null)
  const [loading, setLoading] = useState(() => !!readToken())
  const [waiting, setWaiting] = useState('')

  useEffect(() => {
    const token = readToken()
    if (!token) return
    let stopped = false
    let timer: ReturnType<typeof setTimeout> | undefined
    const check = async () => {
      try {
        const s = await api.getSession(token)
        if (stopped) return
        writeToken(s.token)
        setSession(s)
      } catch (err) {
        if (stopped) return
        // Only a real refusal signs the person out; anything else is tried again.
        if (isTemporary(err)) {
          setWaiting(err.message)
          timer = setTimeout(check, RETRY_MS)
          return
        }
        writeToken(null)
      }
      setWaiting('')
      setLoading(false)
    }
    void check()
    return () => {
      stopped = true
      clearTimeout(timer)
    }
  }, [])

  const signIn = useCallback((s: Session) => {
    writeToken(s.token)
    setSession(s)
    void resyncPush()
  }, [])

  const signOut = useCallback(() => {
    const token = readToken()
    // Stop this phone's notifications for this account first; that call still needs the session.
    if (token) void api.logout(token, disablePush())
    writeToken(null)
    qc.clear()
    setSession(null)
  }, [qc])

  const setStudent = useCallback((user: Student) => {
    setSession((s) => (s && s.role === 'student' ? { ...s, user } : s))
  }, [])

  const value = useMemo(() => ({ session, loading, waiting, signIn, signOut, setStudent }), [session, loading, waiting, signIn, signOut, setStudent])
  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

export function useAuth() {
  const ctx = useContext(AuthContext)
  if (!ctx) throw new Error('useAuth must be used inside AuthProvider')
  return ctx
}

export function useStudent() {
  const { session } = useAuth()
  if (!session || session.role !== 'student') throw new Error('Student session required')
  return session
}

export function useSupervisor() {
  const { session } = useAuth()
  if (!session || session.role !== 'supervisor') throw new Error('Supervisor session required')
  return session
}

/**
 * A block supervisor or the Superadmin.
 * `base` is where their screens start, and the Director sees every block.
 */
export function useStaff() {
  const { session } = useAuth()
  if (!session || (session.role !== 'supervisor' && session.role !== 'superadmin')) throw new Error('Staff session required')
  const isDirector = session.role === 'superadmin'
  return { ...session, isDirector, base: isDirector ? '/admin' : '/supervisor' } as const
}
