import { ArrowLeftRight, CheckCircle2, History, Home, Inbox, LogOut, UserCheck, UserRound } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { NavLink, Outlet, useSearchParams } from 'react-router-dom'
import { useAuth, useSupervisor } from '@/lib/auth'
import { useBlockRequests } from '@/lib/queries'
import { tabOf, type TabStatus } from '@/lib/types'
import { cn, OPEN_SUPERVISOR_KEY } from '@/lib/utils'
import { LanguageSwitcher } from './LanguageSwitcher'
import { Partners } from './Partners'
import { Logo } from './ui'

/** Phone-width column with a bottom tab bar. On a laptop it stays centred. */
export function StudentLayout() {
  const { t } = useTranslation()
  const studentTabs = [
    { to: '/student', label: 'Home', icon: Home, end: true },
    { to: '/student/history', label: t('student.history'), icon: History, end: false },
    { to: '/student/profile', label: t('student.profile'), icon: UserRound, end: false },
  ]
  return (
    <div className="mx-auto min-h-dvh max-w-lg bg-sand pb-28">
      <Outlet />
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/90 backdrop-blur pb-safe" aria-label="Main">
        <div className="mx-auto flex max-w-lg">
          {studentTabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn('flex h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold transition', isActive ? 'text-coral-500' : 'text-muted hover:text-ink')
              }
            >
              <Icon className="size-[22px]" aria-hidden />
              {label}
            </NavLink>
          ))}
        </div>
      </nav>
    </div>
  )
}

export const supervisorTabs: { status: TabStatus; label: string; icon: typeof Inbox }[] = [
  { status: 'PENDING', label: 'Pending', icon: Inbox },
  { status: 'ASSIGNED', label: 'Assigned', icon: UserCheck },
  { status: 'DONE', label: 'Closed', icon: CheckCircle2 },
]

export function useSupervisorTab(): TabStatus {
  const [params] = useSearchParams()
  const t = params.get('tab')?.toUpperCase()
  return t === 'ASSIGNED' || t === 'DONE' ? t : 'PENDING'
}

/** Signs out and reopens the supervisor sign-in, so they can pick another block (password asked again). */
export function useSwitchBlock() {
  const { signOut } = useAuth()
  return () => {
    try {
      sessionStorage.setItem(OPEN_SUPERVISOR_KEY, '1')
    } catch {
      /* storage blocked: they land on the normal sign-in page instead */
    }
    signOut()
  }
}

/** Sidebar on laptops; on phones the dashboard page shows its own tabs. */
export function SupervisorLayout() {
  const { user } = useSupervisor()
  const { signOut } = useAuth()
  const switchBlock = useSwitchBlock()
  const all = useBlockRequests()
  const counts: Record<TabStatus, number> = { PENDING: 0, ASSIGNED: 0, DONE: 0 }
  all.data?.forEach((r) => counts[tabOf(r.status)]++)
  const tab = useSupervisorTab()

  return (
    <div className="min-h-dvh bg-sand md:grid md:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="sticky top-[var(--demo-bar,0px)] hidden h-[calc(100dvh-var(--demo-bar,0px))] flex-col border-r border-line bg-white p-5 md:flex">
        <div className="mb-8 flex items-center gap-3">
          <Logo className="size-9" />
          <div>
            <div className="text-lg font-extrabold leading-tight">Clean<span className="text-coral-500">VIT</span></div>
            <div className="text-xs font-medium text-muted">{user.name}</div>
          </div>
        </div>
        <nav className="flex flex-col gap-1" aria-label="Requests">
          {supervisorTabs.map(({ status, label, icon: Icon }) => (
            <NavLink
              key={status}
              to={`/supervisor?tab=${status.toLowerCase()}`}
              className={cn(
                'flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold transition',
                tab === status ? 'bg-coral-50 text-coral-800' : 'text-muted hover:bg-sand hover:text-ink',
              )}
            >
              <Icon className="size-5" aria-hidden />
              <span className="flex-1">{label}</span>
              <span
                className={cn(
                  'min-w-7 rounded-full px-2 py-0.5 text-center text-xs tabular-nums',
                  status === 'PENDING' && counts.PENDING > 0 ? 'bg-red-500 text-white' : 'bg-sand text-muted',
                )}
              >
                {counts[status]}
              </span>
            </NavLink>
          ))}
        </nav>
        <Partners size="sm" className="mt-auto mb-3 rounded-2xl bg-sand p-3" />
        <LanguageSwitcher className="mb-3 self-start" />
        <button onClick={switchBlock} className="flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold text-muted hover:bg-sand hover:text-ink">
          <ArrowLeftRight className="size-5" aria-hidden />
          Switch block
        </button>
        <button onClick={signOut} className="flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold text-muted hover:bg-sand hover:text-ink">
          <LogOut className="size-5" aria-hidden />
          Sign out
        </button>
      </aside>
      <Outlet context={counts} />
    </div>
  )
}
