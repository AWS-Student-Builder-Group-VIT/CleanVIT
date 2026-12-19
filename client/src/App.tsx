import { lazy, Suspense, useEffect, type ReactNode } from 'react'
import { Navigate, Route, Routes } from 'react-router-dom'
import { useAuth } from '@/lib/auth'
import { api } from '@/lib/api'
import { useLang } from '@/lib/i18n'
import { DemoBar } from '@/components/DemoBar'
import { DirectorLayout, StudentLayout, SupervisorLayout } from '@/components/layouts'
import { Logo } from '@/components/ui'
import Login from '@/pages/Login'
import Privacy from '@/pages/Privacy'
import History from '@/pages/student/History'
import Home from '@/pages/student/Home'
import NewRequest from '@/pages/student/NewRequest'
import Profile from '@/pages/student/Profile'
import RequestDetail from '@/pages/student/RequestDetail'
import Setup from '@/pages/student/Setup'
import { AllotmentConfirm } from '@/components/Allotment'
import { setPendingAllotment, extractAllotmentCode, usePendingAllotment } from '@/lib/allotment'
import Dashboard from '@/pages/supervisor/Dashboard'
import RequestView from '@/pages/supervisor/RequestView'
import CleanerDashboard from '@/pages/cleaner/Dashboard'
import Approvals from '@/pages/staff/Approvals'

// Only staff open these, so their code loads on first visit instead of with the app.
const Stats = lazy(() => import('@/pages/supervisor/Stats'))
const DirectorOverview = lazy(() => import('@/pages/director/Overview'))
const Supervisors = lazy(() => import('@/pages/director/Supervisors'))
const Import = lazy(() => import('@/pages/director/Import'))
const CampusSetup = lazy(() => import('@/pages/admin/Dashboard'))

const lazyPage = (el: ReactNode) => <Suspense fallback={null}>{el}</Suspense>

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
  const pending = usePendingAllotment()
  if (!session) return <Navigate to="/login" replace />
  if (session.role !== 'student') return <Navigate to={roleHome(session.role)} replace />
  if (pending) return <ClaimScreen code={pending} />
  if (!session.user.blockId || !session.user.roomNo) return <Setup />
  return children
}

/** A scanned allotment link (from the phone camera) waits for the student to confirm it. */
function ClaimScreen({ code }: { code: string }) {
  return (
    <main className="mx-auto flex min-h-dvh max-w-md flex-col justify-center px-6 pt-safe pb-safe">
      <AllotmentConfirm code={code} onDone={() => setPendingAllotment(null)} onCancel={() => setPendingAllotment(null)} />
    </main>
  )
}

/** /claim#c=… — the link inside an allotment QR. Keeps the code through sign-in. */
function ClaimLink() {
  const code = extractAllotmentCode(window.location.hash)
  if (code) setPendingAllotment(code)
  return <Navigate to="/student" replace />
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
      <Route path="/claim" element={<ClaimLink />} />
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
        <Route path="stats" element={lazyPage(<Stats />)} />
        <Route path="approvals" element={<Approvals />} />
      </Route>
      <Route
        path="/cleaner"
        element={
          <CleanerOnly>
            <CleanerDashboard />
          </CleanerOnly>
        }
      />
      {/* The MH Director's own sign-in link. */}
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
        <Route path="requests" element={<Dashboard />} />
        <Route path="requests/:id" element={<RequestView />} />
        <Route path="stats" element={lazyPage(<Stats />)} />
        <Route path="approvals" element={<Approvals />} />
        <Route path="supervisors" element={lazyPage(<Supervisors />)} />
        <Route path="import" element={lazyPage(<Import />)} />
        <Route path="setup" element={lazyPage(<CampusSetup />)} />
      </Route>
      <Route path="*" element={<Home0 />} />
    </Routes>
    </>
  )
}
