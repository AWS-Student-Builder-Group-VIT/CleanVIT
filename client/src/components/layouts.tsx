import { ArrowLeftRight, BarChart3, Bell, CheckCircle2, CircleX, History, Home, Inbox, LogOut, Settings2, UserCheck, UserRound, MessageCircle } from 'lucide-react'
import { NavLink, Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { useStudentAlerts } from '@/lib/alerts'
import { useAuth, useSupervisor } from '@/lib/auth'
import { useDirectorBlock } from '@/lib/directorBlock'
import { useBlockRequests, useClosedCounts, useSupervisorFeedback } from '@/lib/queries'
import { isCleaned, tabOf, type TabStatus } from '@/lib/types'
import { t } from '@/lib/i18n'
import { cn } from '@/lib/utils'
import { ChangePassword } from './ChangePassword'
import { SoftBackdrop } from './CleaningArt'
import { LanguagePicker } from './LanguagePicker'
import { NotifySwitch } from './NotifySwitch'
import { Logo } from './ui'

const studentTabs = [
  { to: '/student', label: 'Home', icon: Home, end: true },
  { to: '/student/history', label: 'History', icon: History, end: false },
  { to: '/student/alerts', label: 'Alerts', icon: Bell, end: false },
  { to: '/student/profile', label: 'Profile', icon: UserRound, end: false },
]

/** Phone-width column with a bottom tab bar. On a laptop it stays centred. */
export function StudentLayout() {
  const { badge } = useStudentAlerts()
  // Booking has its own bar at the bottom with the Send button, and a Back button on top.
  const booking = useLocation().pathname === '/student/new'
  return (
    <div className={cn('superadmin-look student-look relative isolate mx-auto min-h-dvh max-w-lg', !booking && 'pb-[calc(7rem+env(safe-area-inset-bottom))]')}>
      <SoftBackdrop />
      <Outlet />
      {!booking && (
      <nav className="pointer-events-none fixed inset-x-0 bottom-0 z-40 px-4 pb-safe" aria-label={t('Main')}>
        <div className="pointer-events-auto mx-auto mb-3 flex max-w-md rounded-full bg-white/90 px-2 shadow-[0_8px_28px_rgba(110,60,20,.18)] ring-1 ring-white backdrop-blur">
          {studentTabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn('flex h-16 flex-auto flex-col items-center justify-center gap-1 px-1 text-xs font-semibold transition', isActive ? 'text-brand-700' : 'text-muted hover:text-ink')
              }
            >
              <span className="relative">
                <Icon className="size-[22px]" aria-hidden />
                {to === '/student/alerts' && badge > 0 && (
                  <span className="absolute -right-2.5 -top-1.5 grid h-[18px] min-w-[18px] place-items-center rounded-full bg-red-600 px-1 text-[11px] font-bold leading-none text-white">
                    {badge > 9 ? '9+' : badge}
                    <span className="sr-only"> {t('New')}</span>
                  </span>
                )}
              </span>
              {t(label)}
            </NavLink>
          ))}
        </div>
      </nav>
      )}
    </div>
  )
}

export type SupervisorTab = TabStatus | 'FEEDBACK'

export const supervisorTabs: { status: SupervisorTab; label: string; icon: typeof Inbox }[] = [
  { status: 'PENDING', label: 'Created', icon: Inbox },
  { status: 'ASSIGNED', label: 'Assigned', icon: UserCheck },
  { status: 'DONE', label: 'Completed', icon: CheckCircle2 },
  { status: 'CANCELLED', label: 'Cancelled', icon: CircleX },
  { status: 'FEEDBACK', label: 'Feedback', icon: MessageCircle },
]

export function useSupervisorTab(): SupervisorTab {
  const [params] = useSearchParams()
  const tab = params.get('tab')?.toUpperCase()
  return tab === 'ASSIGNED' || tab === 'DONE' || tab === 'CANCELLED' || tab === 'FEEDBACK' ? tab : 'PENDING'
}

/** Cycles through assigned blocks for multi-block supervisors. */
export function useSwitchBlock() {
  const { user } = useSupervisor()
  const [picked, setPicked] = useDirectorBlock()
  const blocks = user.blocks ?? []
  const canSwitch = blocks.length > 1
  const currentName = picked ? blocks.find((b) => b.id === picked)?.name ?? t('All assigned') : t('All assigned')
  const switchBlock = () => {
    if (!canSwitch) return
    const ids = ['', ...blocks.map((b) => b.id)]
    const idx = ids.indexOf(picked)
    setPicked(ids[(idx + 1) % ids.length] ?? '')
  }
  return { canSwitch, currentName, switchBlock }
}

/** Sidebar on laptops; on phones the dashboard page shows its own tabs. */
export function SupervisorLayout() {
  const { user } = useSupervisor()
  const { signOut } = useAuth()
  const { canSwitch, currentName, switchBlock } = useSwitchBlock()
  const all = useBlockRequests()
  const counts: Record<SupervisorTab, number> = { PENDING: 0, ASSIGNED: 0, DONE: 0, CANCELLED: 0, FEEDBACK: 0 }
  counts.FEEDBACK = useSupervisorFeedback().data?.length ?? 0
  all.data?.forEach((r) => {
    const at = tabOf(r.status)
    // Requests that were not cleaned are listed under Completed, but they are not completed.
    if (at !== 'DONE' || isCleaned(r.status)) counts[at]++
  })
  // The list holds only the latest 100 requests, so the server counts all of them.
  Object.assign(counts, useClosedCounts().data)
  const tab = useSupervisorTab()

  return (
    <div className="min-h-dvh bg-sand md:grid md:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="sticky top-[var(--demo-bar,0px)] hidden h-[calc(100dvh-var(--demo-bar,0px))] flex-col border-r border-line bg-white p-5 md:flex">
        <div className="mb-8 flex items-center gap-3">
          <Logo className="size-9" />
          <div>
            <div className="text-lg font-extrabold leading-tight">Clean<span className="text-brand-700">VIT</span></div>
            <div className="text-xs font-medium text-muted">{user.name}</div>
          </div>
        </div>
        <nav className="flex flex-col gap-1" aria-label={t('Requests')}>
          {supervisorTabs.map(({ status, label, icon: Icon }) => (
            <NavLink
              key={status}
              to={`/supervisor?tab=${status.toLowerCase()}`}
              className={cn(
                'flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold transition',
                tab === status ? 'bg-brand-50 text-brand-800' : 'text-muted hover:bg-sand hover:text-ink',
              )}
            >
              <Icon className="size-5" aria-hidden />
              <span className="flex-1">{t(label)}</span>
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
        <LanguagePicker className="mt-auto mb-4 [&_button]:px-2" />
        <NotifySwitch className="pl-3 text-muted" />
        <ChangePassword className="h-11 rounded-2xl px-3 text-muted hover:bg-sand hover:text-ink" />
        {canSwitch && (
          <button onClick={switchBlock} className="flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold text-muted hover:bg-sand hover:text-ink">
            <ArrowLeftRight className="size-5" aria-hidden />
            <span className="truncate">{t('Switch block')}: {currentName}</span>
          </button>
        )}
        <button onClick={signOut} className="flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold text-muted hover:bg-sand hover:text-ink">
          <LogOut className="size-5" aria-hidden />
          {t('Sign out')}
        </button>
      </aside>
      <Outlet context={counts} />
    </div>
  )
}

const directorNav = [
  { to: '/admin', label: 'Overview', icon: BarChart3, end: true },
  { to: '/admin/setup', label: 'Campus setup', icon: Settings2, end: false },
] as const

/** Superadmin: sidebar on laptops, a scrolling tab row on phones. */
export function DirectorLayout() {
  const { session, signOut } = useAuth()
  const name = session?.user.name ?? ''
  // Real accounts carry the person's name; skip it when it just repeats the title.
  const subtitle = name && name !== 'Superadmin' && name !== 'MH Director' ? `${t('Superadmin')} · ${name}` : t('Superadmin')
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn('flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold transition', isActive ? 'bg-brand-50 text-brand-800' : 'font-medium text-ink hover:bg-sand')

  return (
    <div className="superadmin-look min-h-dvh bg-sand md:grid md:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="sticky top-[var(--demo-bar,0px)] hidden h-[calc(100dvh-var(--demo-bar,0px))] flex-col overflow-y-auto border-r border-line bg-white p-5 md:flex">
        <div className="mb-8 flex items-center gap-3">
          <Logo className="size-9" />
          <div>
            <div className="text-lg font-extrabold leading-tight">CleanVIT</div>
            <div className="text-xs font-medium text-muted">{subtitle}</div>
          </div>
        </div>
        <nav className="flex flex-col gap-1" aria-label={t('Main')}>
          {directorNav.map(({ to, label, end }) => (
            <NavLink key={to} to={to} end={end} className={linkClass}>
              <span className="flex-1">{t(label)}</span>
            </NavLink>
          ))}
        </nav>
        <LanguagePicker split className="mt-auto mb-3 pt-6" />
        <button onClick={signOut} className="flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold text-muted hover:bg-sand hover:text-ink">
          <LogOut className="size-5" aria-hidden />
          {t('Sign out')}
        </button>
      </aside>
      <div className="min-w-0">
        {/* Phone: name, sign out and language scroll away; the section tabs stay pinned. */}
        <div className="bg-brand-50 px-5 pb-4 pt-safe md:hidden">
          <div className="flex items-center justify-between gap-2 pt-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <Logo className="size-8 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-muted">CleanVIT</div>
                <div className="truncate font-bold leading-tight">{subtitle}</div>
              </div>
            </div>
            <button onClick={signOut} aria-label={t('Sign out')} className="grid size-10 shrink-0 place-items-center rounded-full bg-white text-muted ring-1 ring-line">
              <LogOut className="size-5" />
            </button>
          </div>
          <LanguagePicker split className="mt-3" />
        </div>
        <nav className="sticky top-[var(--demo-bar,0px)] z-30 flex gap-2 overflow-x-auto border-b border-line bg-sand/95 px-5 py-3 backdrop-blur md:hidden" aria-label={t('Main')}>
          {directorNav.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn('flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold ring-1 transition', isActive ? 'bg-brand-500 text-on-brand ring-brand-500' : 'bg-white text-ink ring-line')
              }
            >
              <Icon className="size-4" aria-hidden />
              {t(label)}
            </NavLink>
          ))}
        </nav>
        <Outlet />
      </div>
    </div>
  )
}
