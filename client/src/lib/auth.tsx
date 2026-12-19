import { useQueryClient } from '@tanstack/react-query'
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react'
import { api } from '@/lib/api'
import { disablePush, resyncPush } from '@/lib/push'
import type { Session, Student } from '@/lib/types'

export const TOKEN_KEY = 'cleanvit-token'

interface AuthValue {
  session: Session | null
  loading: boolean
  signIn: (s: Session) => void
  signOut: () => void
  setStudent: (s: Student) => void
}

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

  useEffect(() => {
    const token = readToken()
    if (!token) return
    api
      .getSession(token)
      .then((s) => {
        writeToken(s.token)
        setSession(s)
      })
      .catch(() => writeToken(null))
      .finally(() => setLoading(false))
  }, [])

  const signIn = useCallback((s: Session) => {
    writeToken(s.token)
    setSession(s)
    void resyncPush()
  }, [])

  const signOut = useCallback(() => {
    const token = readToken()
    // Stop this phone's notifications for this account first; that call still needs the session.
    if (token) void disablePush().finally(() => api.logout(token))
    writeToken(null)
    qc.clear()
    setSession(null)
  }, [qc])

  const setStudent = useCallback((user: Student) => {
    setSession((s) => (s && s.role === 'student' ? { ...s, user } : s))
  }, [])

  const value = useMemo(() => ({ session, loading, signIn, signOut, setStudent }), [session, loading, signIn, signOut, setStudent])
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
 * A block supervisor or the MH Director. They share the request, stats and approvals screens;
 * `base` is where those screens live for this person, and the Director sees every block.
 */
export function useStaff() {
  const { session } = useAuth()
  if (!session || (session.role !== 'supervisor' && session.role !== 'superadmin')) throw new Error('Staff session required')
  const isDirector = session.role === 'superadmin'
  return { ...session, isDirector, base: isDirector ? '/admin' : '/supervisor' } as const
}
