import { lazy, Suspense, useEffect, useRef, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { api } from '@/lib/api'
import { useLang } from '@/lib/i18n'
import { DemoBar } from '@/components/DemoBar'
import { DirectorLayout, StudentLayout, SupervisorLayout } from '@/components/layouts'
import { Logo } from '@/components/ui'
import Login from '@/pages/Login'
import Privacy from '@/pages/Privacy'
import Alerts from '@/pages/student/Alerts'
import ConfirmDetails from '@/pages/student/ConfirmDetails'
import History from '@/pages/student/History'
import Home from '@/pages/student/Home'
import NewRequest from '@/pages/student/NewRequest'
import Profile from '@/pages/student/Profile'
import RequestDetail from '@/pages/student/RequestDetail'
import Setup from '@/pages/student/Setup'
import Dashboard from '@/pages/supervisor/Dashboard'
import RequestView from '@/pages/supervisor/RequestView'

// Only staff open these, so their code loads on first visit instead of with the app.
const DirectorOverview = lazy(() => import('@/pages/director/Overview'))
const CampusSetup = lazy(() => import('@/pages/campus/CampusSetup'))
const BlockPage = lazy(() => import('@/pages/campus/BlockPage'))

const lazyPage = (el: ReactNode) => <Suspense fallback={null}>{el}</Suspense>

function Splash({ message }: { message?: string }) {
  return (
    <div className="grid min-h-dvh place-items-center">
      <div className="grid justify-items-center gap-5 px-5 text-center">
        <Logo className="size-14 animate-pulse" />
        {message && <p role="status" className="max-w-xs text-sm text-muted">{message}</p>}
      </div>
    </div>
  )
}

function roleHome(role: 'student' | 'cleaner' | 'supervisor' | 'superadmin') {
  if (role === 'student') return '/student'
  if (role === 'cleaner') return '/'
  if (role === 'superadmin') return '/admin'
  return '/supervisor'
}

function StudentOnly({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  if (!session) return <Navigate to="/login" replace />
  if (session.role !== 'student') return <Navigate to={roleHome(session.role)} replace />
  if (!session.user.blockId || !session.user.roomNo) return <Setup />
  if (session.user.detailsConfirmed === false && session.user.profileStatus === 'VERIFIED') return <ConfirmDetails />
  return children
}

function SupervisorOnly({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  if (!session) return <Navigate to="/login" replace />
  if (session.role !== 'supervisor') return <Navigate to={roleHome(session.role)} replace />
  return children
}

function SuperadminOnly({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  if (!session) return <Navigate to="/login" replace />
  if (session.role !== 'superadmin') return <Navigate to={roleHome(session.role)} replace />
  return children
}

function Home0() {
  const { session, signOut } = useAuth()
  // Housekeeper logins are switched off: sign out anyone still signed in as one.
  useEffect(() => {
    if (session?.role === 'cleaner') signOut()
  }, [session?.role, signOut])
  if (!session) return <Navigate to="/login" replace />
  if (session.role === 'cleaner') return <Splash />
  return <Navigate to={roleHome(session.role)} replace />
}

export default function App() {
  const { session, loading, waiting } = useAuth()
  const { lang } = useLang()
  const userId = session?.user.id
  // Tell the server the app language (on sign-in and when it changes), so notifications use it.
  // Wait a moment and skip repeats: start-up can switch the language several times in a row,
  // which used to send five saves at once.
  const savedLang = useRef('')
  useEffect(() => {
    if (!userId) return
    const key = `${userId}:${lang}`
    if (savedLang.current === key) return
    const timer = setTimeout(() => {
      savedLang.current = key
      void api.saveLanguage(lang).catch(() => {
        savedLang.current = ''
      })
    }, 500)
    return () => clearTimeout(timer)
  }, [userId, lang])
  if (loading) return <Splash message={waiting} />

  return (
    <>
    <DemoBar />
    <Routes>
      <Route path="/" element={<Home0 />} />
      <Route path="/privacy" element={<Privacy />} />
      <Route path="/login" element={session ? <Home0 /> : <Login />} />
      <Route
        path="/student"
        element={
          <StudentOnly>
            <StudentLayout />
          </StudentOnly>
        }
      >
        <Route index element={<Home />} />
        <Route path="new" element={<NewRequest />} />
        <Route path="history" element={<History />} />
        <Route path="alerts" element={<Alerts />} />
        <Route path="profile" element={<Profile />} />
        <Route path="requests/:id" element={<RequestDetail />} />
      </Route>
      <Route
        path="/supervisor"
        element={
          <SupervisorOnly>
            <SupervisorLayout />
          </SupervisorOnly>
        }
      >
        <Route index element={<Dashboard />} />
        <Route path="requests/:id" element={<RequestView />} />
        <Route path="stats" element={<Navigate to="/supervisor" replace />} />
        <Route path="approvals" element={<Navigate to="/supervisor" replace />} />
      </Route>
      {/* The Superadmin's own sign-in link. */}
      <Route path="/director" element={session ? <Home0 /> : <Navigate to="/login?as=director" replace />} />
      <Route
        path="/admin"
        element={
          <SuperadminOnly>
            <DirectorLayout />
          </SuperadminOnly>
        }
      >
        <Route index element={lazyPage(<DirectorOverview />)} />
        {/* Stats is part of the Overview now. */}
        <Route path="stats" element={<Navigate to="/admin" replace />} />
        <Route path="setup" element={lazyPage(<CampusSetup />)} />
        <Route path="setup/blocks/:id" element={lazyPage(<BlockPage />)} />
        {/* These three are part of Campus setup now. */}
        <Route path="students" element={<Navigate to="/admin/setup?tab=students" replace />} />
        <Route path="supervisors" element={<Navigate to="/admin/setup?tab=supervisors" replace />} />
        <Route path="import" element={<Navigate to="/admin/setup?tab=import" replace />} />
      </Route>
      <Route path="*" element={<Home0 />} />
    </Routes>
    </>
  )
}
