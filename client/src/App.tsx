import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { api } from '@/lib/api'
import { useLang } from '@/lib/i18n'
import { DemoBar } from '@/components/DemoBar'
import { StudentLayout, SupervisorLayout } from '@/components/layouts'
import { Logo } from '@/components/ui'
import Login from '@/pages/Login'
import Privacy from '@/pages/Privacy'
import History from '@/pages/student/History'
import Home from '@/pages/student/Home'
import NewRequest from '@/pages/student/NewRequest'
import Profile from '@/pages/student/Profile'
import RequestDetail from '@/pages/student/RequestDetail'
import Setup from '@/pages/student/Setup'
import Dashboard from '@/pages/supervisor/Dashboard'
import RequestView from '@/pages/supervisor/RequestView'
import CleanerDashboard from '@/pages/cleaner/Dashboard'
import SuperadminDashboard from '@/pages/admin/Dashboard'

// Only supervisors open Stats, so its code loads on first visit instead of with the app.
const Stats = lazy(() => import('@/pages/supervisor/Stats'))

function Splash() {
  return (
    <div className="grid min-h-dvh place-items-center">
      <Logo className="size-14 animate-pulse" />
    </div>
  )
}

function roleHome(role: 'student' | 'cleaner' | 'supervisor' | 'superadmin') {
  if (role === 'student') return '/student'
  if (role === 'cleaner') return '/cleaner'
  if (role === 'superadmin') return '/admin'
  return '/supervisor'
}

function StudentOnly({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  if (!session) return <Navigate to="/login" replace />
  if (session.role !== 'student') return <Navigate to={roleHome(session.role)} replace />
  if (!session.user.blockId || !session.user.roomNo) return <Setup />
  return children
}

function CleanerOnly({ children }: { children: ReactNode }) {
  const { session } = useAuth()
  if (!session) return <Navigate to="/login" replace />
  if (session.role !== 'cleaner') return <Navigate to={roleHome(session.role)} replace />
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
  const { session } = useAuth()
  if (!session) return <Navigate to="/login" replace />
  return <Navigate to={roleHome(session.role)} replace />
}

export default function App() {
  const { session, loading } = useAuth()
  const { lang } = useLang()
  const userId = session?.user.id
  // Tell the server the app language (on sign-in and when it changes), so notifications use it.
  useEffect(() => {
    if (userId) void api.saveLanguage(lang).catch(() => undefined)
  }, [userId, lang])
  if (loading) return <Splash />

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
        <Route
          path="stats"
          element={
            <Suspense fallback={null}>
              <Stats />
            </Suspense>
          }
        />
      </Route>
      <Route
        path="/cleaner"
        element={
          <CleanerOnly>
            <CleanerDashboard />
          </CleanerOnly>
        }
      />
      <Route
        path="/admin"
        element={
          <SuperadminOnly>
            <SuperadminDashboard />
          </SuperadminOnly>
        }
      />
      <Route path="*" element={<Home0 />} />
    </Routes>
    </>
  )
}
