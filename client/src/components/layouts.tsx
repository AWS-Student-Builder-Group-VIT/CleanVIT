import { ArrowLeftRight, BarChart3, Building2, CheckCircle2, ClipboardList, FileUp, History, Home, Inbox, LogOut, Settings2, ShieldCheck, UserCheck, UserRound, UsersRound } from 'lucide-react'
import { NavLink, Outlet, useLocation, useSearchParams } from 'react-router-dom'
import { useAuth, useSupervisor } from '@/lib/auth'
import { useApprovalCount, useBlockRequests } from '@/lib/queries'
import { tabOf, type TabStatus } from '@/lib/types'
import { t } from '@/lib/i18n'
import { cn, OPEN_SUPERVISOR_KEY } from '@/lib/utils'
import { LanguagePicker } from './LanguagePicker'
import { Partners } from './Partners'
import { Logo } from './ui'

const studentTabs = [
  { to: '/student', label: 'Home', icon: Home, end: true },
  { to: '/student/history', label: 'History', icon: History, end: false },
  { to: '/student/profile', label: 'Profile', icon: UserRound, end: false },
]

/** Phone-width column with a bottom tab bar. On a laptop it stays centred. */
export function StudentLayout() {
  return (
    <div className="mx-auto min-h-dvh max-w-lg bg-sand pb-28">
      <Outlet />
      <nav className="fixed inset-x-0 bottom-0 z-40 border-t border-line bg-white/90 backdrop-blur pb-safe" aria-label={t('Main')}>
        <div className="mx-auto flex max-w-lg">
          {studentTabs.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn('flex h-16 flex-1 flex-col items-center justify-center gap-1 text-xs font-semibold transition', isActive ? 'text-brand-700' : 'text-muted hover:text-ink')
              }
            >
              <Icon className="size-[22px]" aria-hidden />
              {t(label)}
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
  const tab = params.get('tab')?.toUpperCase()
  return tab === 'ASSIGNED' || tab === 'DONE' ? tab : 'PENDING'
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
  const path = useLocation().pathname
  const onStats = path.startsWith('/supervisor/stats')
  const onApprovals = path.startsWith('/supervisor/approvals')
  const approvals = useApprovalCount()

  return (
    <div className="min-h-dvh bg-sand md:grid md:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="sticky top-[var(--demo-bar,0px)] hidden h-[calc(100dvh-var(--demo-bar,0px))] flex-col border-r border-line bg-white p-5 md:flex">
        <div className="mb-8 flex items-center gap-3">
          <Logo className="size-9" />
          <div>
            <div className="text-lg font-extrabold leading-tight">Clean<span className="text-brand-500">VIT</span></div>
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
                tab === status && !onStats && !onApprovals ? 'bg-brand-50 text-brand-800' : 'text-muted hover:bg-sand hover:text-ink',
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
          <NavLink
            to="/supervisor/stats"
            className={cn(
              'mt-2 flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold transition',
              onStats ? 'bg-brand-50 text-brand-800' : 'text-muted hover:bg-sand hover:text-ink',
            )}
          >
            <BarChart3 className="size-5" aria-hidden />
            <span className="flex-1">{t('Stats')}</span>
          </NavLink>
          <NavLink
            to="/supervisor/approvals"
            className={cn(
              'flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold transition',
              onApprovals ? 'bg-brand-50 text-brand-800' : 'text-muted hover:bg-sand hover:text-ink',
            )}
          >
            <ShieldCheck className="size-5" aria-hidden />
            <span className="flex-1">{t('Approvals')}</span>
            {approvals > 0 && <span className="min-w-7 rounded-full bg-red-500 px-2 py-0.5 text-center text-xs tabular-nums text-white">{approvals}</span>}
          </NavLink>
        </nav>
        <LanguagePicker className="mt-auto mb-4" />
        <Partners size="sm" className="mb-4 rounded-2xl bg-sand p-3" />
        <button onClick={switchBlock} className="flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold text-muted hover:bg-sand hover:text-ink">
          <ArrowLeftRight className="size-5" aria-hidden />
          {t('Switch block')}
        </button>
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
  { to: '/admin', label: 'All hostels', icon: Building2, end: true },
  { to: '/admin/requests', label: 'Requests', icon: ClipboardList, end: false },
  { to: '/admin/stats', label: 'Stats', icon: BarChart3, end: false },
  { to: '/admin/approvals', label: 'Approvals', icon: ShieldCheck, end: false },
  { to: '/admin/supervisors', label: 'Supervisors', icon: UsersRound, end: false },
  { to: '/admin/import', label: 'Import', icon: FileUp, end: false },
  { to: '/admin/setup', label: 'Campus setup', icon: Settings2, end: false },
] as const

/** Superadmin: sidebar on laptops, a scrolling tab row on phones. */
export function DirectorLayout() {
  const { session, signOut } = useAuth()
  const all = useBlockRequests()
  const counts: Record<TabStatus, number> = { PENDING: 0, ASSIGNED: 0, DONE: 0 }
  all.data?.forEach((r) => counts[tabOf(r.status)]++)
  const approvals = useApprovalCount()
  const name = session?.user.name ?? ''
  // Real accounts carry the person's name; skip it when it just repeats the title.
  const subtitle = name && name !== 'Superadmin' && name !== 'MH Director' ? `${t('Superadmin')} · ${name}` : t('Superadmin')
  const badge = (to: string) => (to === '/admin/requests' ? counts.PENDING : to === '/admin/approvals' ? approvals : 0)
  const linkClass = ({ isActive }: { isActive: boolean }) =>
    cn('flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold transition', isActive ? 'bg-brand-50 text-brand-800' : 'text-muted hover:bg-sand hover:text-ink')

  return (
    <div className="min-h-dvh bg-sand md:grid md:grid-cols-[260px_minmax(0,1fr)]">
      <aside className="sticky top-[var(--demo-bar,0px)] hidden h-[calc(100dvh-var(--demo-bar,0px))] flex-col overflow-y-auto border-r border-line bg-white p-5 md:flex">
        <div className="mb-8 flex items-center gap-3">
          <Logo className="size-9" />
          <div>
            <div className="text-lg font-extrabold leading-tight">Clean<span className="text-brand-500">VIT</span></div>
            <div className="text-xs font-medium text-muted">{subtitle}</div>
          </div>
        </div>
        <nav className="flex flex-col gap-1" aria-label={t('Main')}>
          {directorNav.map(({ to, label, icon: Icon, end }) => (
            <NavLink key={to} to={to} end={end} className={linkClass}>
              <Icon className="size-5" aria-hidden />
              <span className="flex-1">{t(label)}</span>
              {badge(to) > 0 && <span className="min-w-7 rounded-full bg-red-500 px-2 py-0.5 text-center text-xs tabular-nums text-white">{badge(to)}</span>}
            </NavLink>
          ))}
        </nav>
        <LanguagePicker className="mt-auto mb-4 pt-6" />
        <button onClick={signOut} className="flex h-11 items-center gap-3 rounded-2xl px-3 text-[15px] font-semibold text-muted hover:bg-sand hover:text-ink">
          <LogOut className="size-5" aria-hidden />
          {t('Sign out')}
        </button>
      </aside>
      <div className="min-w-0">
        {/* Phone: name, sign out and language scroll away; the section tabs stay pinned. */}
        <div className="rounded-b-3xl bg-ink px-5 pb-4 pt-safe text-white md:hidden">
          <div className="flex items-center justify-between gap-2 pt-4">
            <div className="flex min-w-0 items-center gap-2.5">
              <Logo className="size-8 shrink-0" />
              <div className="min-w-0">
                <div className="text-xs font-medium text-white/60">CleanVIT</div>
                <div className="truncate font-bold leading-tight">{subtitle}</div>
              </div>
            </div>
            <button onClick={signOut} aria-label={t('Sign out')} className="grid size-10 shrink-0 place-items-center rounded-full bg-white/10 text-white/80 ring-1 ring-white/15">
              <LogOut className="size-5" />
            </button>
          </div>
          <LanguagePicker className="mt-3" />
        </div>
        <nav className="sticky top-[var(--demo-bar,0px)] z-30 mt-2 flex gap-2 overflow-x-auto border-b border-line bg-sand/95 px-5 py-3 backdrop-blur md:hidden" aria-label={t('Main')}>
          {directorNav.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                cn('flex h-9 shrink-0 items-center gap-1.5 rounded-full px-3.5 text-sm font-semibold ring-1 transition', isActive ? 'bg-brand-500 text-white ring-brand-500' : 'bg-white text-ink ring-line')
              }
            >
              <Icon className="size-4" aria-hidden />
              {t(label)}
              {badge(to) > 0 && <span className="min-w-5 rounded-full bg-red-500 px-1.5 text-center text-xs tabular-nums text-white">{badge(to)}</span>}
            </NavLink>
          ))}
        </nav>
        <Outlet context={counts} />
      </div>
    </div>
  )
}
