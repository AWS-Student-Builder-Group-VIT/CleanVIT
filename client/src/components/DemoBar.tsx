import { ArrowLeftRight, LogOut } from 'lucide-react'
import { useEffect, useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { demoLogin } from '@/lib/demo'
import { t } from '@/lib/i18n'

// A thin strip on every screen in demo mode, so people can switch role or leave the demo
// (the browser Back button can't return to the login screen while signed in).
export function DemoBar() {
  const { session, signIn, signOut } = useAuth()
  const [busy, setBusy] = useState(false)
  const show = api.mode === 'mock' && !!session
  // Lets the supervisor sidebar (sticky, full height) sit below the bar.
  useEffect(() => {
    document.documentElement.style.setProperty('--demo-bar', show ? 'calc(2.5rem + env(safe-area-inset-top))' : '0px')
    if (show) document.documentElement.style.setProperty('--safe-top', '0px')
    else document.documentElement.style.removeProperty('--safe-top')
  }, [show])
  if (api.mode !== 'mock' || !session) return null

  const ROLES = ['student', 'supervisor', 'superadmin'] as const
  const nextRole = ROLES[(ROLES.indexOf(session.role as (typeof ROLES)[number]) + 1) % ROLES.length]
  const switchRole = async () => {
    setBusy(true)
    try {
      signOut()
      signIn(await demoLogin(nextRole))
    } catch (err) {
      toast.error((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const labelMap = { student: 'Student', cleaner: 'Cleaner', supervisor: 'Supervisor', superadmin: 'MH Director' }

  return (
    <div className="sticky top-0 z-50 box-content flex h-10 items-center pt-[env(safe-area-inset-top)] gap-2 bg-coral-500 px-3 text-[13px] text-white">
      <span className="flex-1 truncate py-1.5 font-semibold">{t('Demo mode')} ({labelMap[session.role]})</span>
      <button type="button" onClick={switchRole} disabled={busy} className="flex items-center gap-1 rounded-full px-2.5 py-1 font-semibold hover:bg-white/15 disabled:opacity-60">
        <ArrowLeftRight className="size-3.5" aria-hidden />
        {t(labelMap[nextRole])}
      </button>
      <button type="button" onClick={signOut} className="flex items-center gap-1 rounded-full bg-white/20 px-2.5 py-1 font-semibold hover:bg-white/30">
        <LogOut className="size-3.5" aria-hidden />
        {t('Exit demo')}
      </button>
    </div>
  )
}
