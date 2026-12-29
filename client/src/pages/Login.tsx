import { Link } from 'react-router-dom'
import { ArrowLeft, ClipboardList, GraduationCap, KeyRound, Lock, Shield } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useEffect, useState, type FormEvent, type ReactNode } from 'react'
import { api } from '@/lib/api'
import { DEMO_SUPERVISOR_PASSWORD, SEED_BLOCKS, SEED_STUDENTS, SEED_SUPERADMIN } from '@/lib/api/seed'
import { useAuth } from '@/lib/auth'
import { blockLabel, blockUsername, HOSTELS, hostelOf, type Hostel } from '@/lib/blocks'
import { demoLogin, DEMO_NEW_STUDENT } from '@/lib/demo'
import { t } from '@/lib/i18n'
import { useBlockNames } from '@/lib/queries'
import { cn, COMMON_SUPERVISOR_ID, isVitEmail, LAST_BLOCK_KEY, OPEN_SUPERVISOR_KEY, VIT_EMAIL_DOMAIN } from '@/lib/utils'
import { GOOGLE_CLIENT_ID, GoogleSignIn } from '@/components/GoogleSignIn'
import { LanguagePicker } from '@/components/LanguagePicker'
import { Partners } from '@/components/Partners'
import { Button, ErrorNote, Input, Logo, Page } from '@/components/ui'

function GoogleMark() {
  return (
    <svg viewBox="0 0 48 48" className="size-5" aria-hidden>
      <path fill="#FFC107" d="M43.6 20.5H42V20H24v8h11.3C33.7 32.7 29.2 36 24 36c-6.6 0-12-5.4-12-12s5.4-12 12-12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 12.9 4 4 12.9 4 24s8.9 20 20 20 20-8.9 20-20c0-1.3-.1-2.4-.4-3.5z" />
      <path fill="#FF3D00" d="m6.3 14.7 6.6 4.8C14.7 15.1 19 12 24 12c3.1 0 5.8 1.2 7.9 3l5.7-5.7C34 6.1 29.3 4 24 4 16.3 4 9.7 8.3 6.3 14.7z" />
      <path fill="#4CAF50" d="M24 44c5.2 0 9.9-2 13.4-5.2l-6.2-5.2c-2 1.5-4.5 2.4-7.2 2.4-5.2 0-9.6-3.3-11.3-8l-6.5 5C9.5 39.6 16.2 44 24 44z" />
      <path fill="#1976D2" d="M43.6 20.5H42V20H24v8h11.3c-.8 2.2-2.2 4.2-4.1 5.6l6.2 5.2C37 39.2 44 34 44 24c0-1.3-.1-2.4-.4-3.5z" />
    </svg>
  )
}

function DemoButton({ icon, title, sub, disabled, onClick }: { icon: ReactNode; title: string; sub: string; disabled?: boolean; onClick: () => void }) {
  return (
    <button
      type="button"
      disabled={disabled}
      onClick={onClick}
      className="flex items-center gap-2 rounded-2xl bg-brand-50 px-2.5 py-3 text-left transition hover:bg-brand-100 active:scale-[0.98] disabled:opacity-60"
    >
      <span className="grid size-8 shrink-0 place-items-center rounded-xl bg-brand-500 text-ink">{icon}</span>
      <span className="min-w-0 flex-1">
        <span className="block text-sm font-bold">{title}</span>
        <span className="block truncate text-xs text-muted">{sub}</span>
      </span>
    </button>
  )
}

/** Shown until the server answers. The men's hostel ones: they have been there from the start. */
const USUAL = SEED_BLOCKS.filter((b) => hostelOf(b.name) === 'MH')
const USUAL_BLOCKS = { items: USUAL.map((b) => b.name), usernames: Object.fromEntries(USUAL.map((b) => [b.name, blockUsername(b.id)])) as Record<string, string> }

type Mode = 'start' | 'student' | 'supervisor' | 'director' | 'newPassword'

/** A staff sign-in that worked but must set a new password first. */
type PendingSignIn = { account: string; portal: 'staff' | 'director'; current: string; back: Mode }

// With the real backend, students use the Google button. The email form is only for the mock,
// or for a local backend with DEV_LOGIN_ENABLED=true (sign in as a seeded student).
const DEV_LOGIN = import.meta.env.VITE_DEV_LOGIN === 'true'
const showEmailForm = api.mode === 'mock' || DEV_LOGIN
const showGoogle = api.mode === 'http' && !!GOOGLE_CLIENT_ID

/**
 * Opens on the supervisor form when the user came from "Switch block" (read once, then cleared),
 * and on the Superadmin form from the /director link.
 */
function initialMode(): Mode {
  if (new URLSearchParams(window.location.search).get('as') === 'director') return 'director'
  try {
    if (sessionStorage.getItem(OPEN_SUPERVISOR_KEY)) {
      sessionStorage.removeItem(OPEN_SUPERVISOR_KEY)
      return 'supervisor'
    }
  } catch {
    /* storage blocked: just start normally */
  }
  return 'start'
}

function lastBlock(): string {
  try {
    return localStorage.getItem(LAST_BLOCK_KEY) ?? ''
  } catch {
    return ''
  }
}

export default function Login() {
  const { signIn } = useAuth()
  const [mode, setMode] = useState<Mode>(initialMode)
  const [block, setBlock] = useState(lastBlock)
  const [email, setEmail] = useState('')
  const [name, setName] = useState('')
  const [username, setUsername] = useState(COMMON_SUPERVISOR_ID)
  const [password, setPassword] = useState('')
  const [directorId, setDirectorId] = useState('')
  // Until the server answers (or if it can't), the usual blocks are shown.
  const { items: names, usernames } = useBlockNames().data ?? USUAL_BLOCKS
  // With both hostels there are too many buttons for a phone, so MH or LH is picked first.
  const hostels = HOSTELS.filter((h) => names.some((n) => hostelOf(n) === h))
  const [pickedHostel, setHostel] = useState<Hostel | null>(() => hostelOf(block))
  const hostel = hostels.length > 1 ? (pickedHostel ?? hostels[0]!) : null
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [pending, setPending] = useState<PendingSignIn | null>(null)
  const [newPassword, setNewPassword] = useState('')
  const [newPassword2, setNewPassword2] = useState('')
  // The free server can take up to a minute to wake up; say so instead of a silent spinner.
  const [slow, setSlow] = useState(false)
  useEffect(() => {
    if (!busy) return
    const id = setTimeout(() => setSlow(true), 4000)
    return () => {
      clearTimeout(id)
      setSlow(false)
    }
  }, [busy])

  const go = (m: Mode) => {
    setError('')
    setMode(m)
  }

  const studentSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!isVitEmail(email)) return setError(t('Use your @{domain} email.', { domain: VIT_EMAIL_DOMAIN }))
    setBusy(true)
    setError('')
    try {
      signIn(await api.loginStudent(email, name))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const googleSignIn = async (idToken: string) => {
    setBusy(true)
    setError('')
    try {
      signIn(await api.loginStudent(idToken))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // Demo mode only: one tap signs in as a seeded account, with the sample requests ready.
  const demoSignIn = async (who: 'student' | 'newStudent' | 'supervisor' | 'superadmin') => {
    setBusy(true)
    setError('')
    try {
      signIn(await demoLogin(who))
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const supervisorSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!username.trim() || !password) return setError(t('Enter your username and password.'))
    // The common ID signs in to the picked block's own account (e.g. block D -> supD), so the
    // server still keeps every block separate. A block's own ID (supA, supB …) also still works.
    const common = username.trim().toLowerCase() === COMMON_SUPERVISOR_ID
    if (common && !names.includes(block)) return setError(t('Pick your hostel block.'))
    const account = common ? (usernames[block] ?? blockUsername(block)) : username
    setBusy(true)
    setError('')
    try {
      signIn(await api.loginSupervisor(account, password, 'staff'))
      if (common) {
        try {
          localStorage.setItem(LAST_BLOCK_KEY, block)
        } catch {
          /* ignore */
        }
      }
    } catch (err) {
      if (!needsNewPassword(err, { account, portal: 'staff', current: password, back: 'supervisor' })) setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  // The Superadmin has a sign-in of their own: it takes only Director accounts.
  const directorSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!directorId.trim() || !password) return setError(t('Enter your username and password.'))
    setBusy(true)
    setError('')
    try {
      signIn(await api.loginSupervisor(directorId, password, 'director'))
    } catch (err) {
      if (!needsNewPassword(err, { account: directorId, portal: 'director', current: password, back: 'director' })) setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  /** The account still has its temporary password: switch to "set a new password". */
  const needsNewPassword = (err: unknown, p: PendingSignIn) => {
    if ((err as { code?: string }).code !== 'MUST_CHANGE_PASSWORD') return false
    setPending(p)
    setNewPassword('')
    setNewPassword2('')
    go('newPassword')
    return true
  }

  const newPasswordSubmit = async (e: FormEvent) => {
    e.preventDefault()
    if (!pending) return go('start')
    if (newPassword.length < 10) return setError(t('Use at least 10 characters.'))
    if (newPassword !== newPassword2) return setError(t("The two passwords don't match."))
    if (newPassword === pending.current) return setError(t('Pick a password different from the temporary one.'))
    setBusy(true)
    setError('')
    try {
      await api.changePassword(pending.current, newPassword)
      signIn(await api.loginSupervisor(pending.account, newPassword, pending.portal))
      setPending(null)
      setPassword('')
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const newPasswordForm = mode === 'newPassword' && pending && (
      <motion.form key="newPassword" onSubmit={newPasswordSubmit} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="mt-8 space-y-3">
        <div className="flex items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line">
          <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-700">
            <KeyRound className="size-5" aria-hidden />
          </span>
          <div>
            <h2 className="font-bold">{t('Set your own password')}</h2>
            <p className="text-sm text-muted">{t('You signed in with a temporary password. Choose a new one to continue. You will use it from now on.')}</p>
          </div>
        </div>
        <label className="block text-sm font-semibold" htmlFor="new-password">
          {t('New password')}
        </label>
        <Input id="new-password" type="password" autoComplete="new-password" value={newPassword} onChange={(e) => setNewPassword(e.target.value)} autoFocus />
        <p className="text-xs text-muted">{t('At least 10 characters. Not your username, and not a common password.')}</p>
        <label className="block text-sm font-semibold" htmlFor="new-password-2">
          {t('Type it again')}
        </label>
        <Input id="new-password-2" type="password" autoComplete="new-password" value={newPassword2} onChange={(e) => setNewPassword2(e.target.value)} />
        {error && <ErrorNote message={error} />}
        <Button size="lg" type="submit" loading={busy} className="h-14">
          {t('Save and sign in')}
        </Button>
        <Button
          size="lg"
          variant="ghost"
          type="button"
          onClick={() => {
            const back = pending.back
            setPending(null)
            go(back)
          }}
        >
          <ArrowLeft className="size-4" aria-hidden />
          {t('Back')}
        </Button>
      </motion.form>
    )

  // The Superadmin signs in on a page of their own, in the look of the pages behind it.
  if (mode === 'director' || (mode === 'newPassword' && pending?.portal === 'director')) {
    return (
      <div className="superadmin-look flex min-h-dvh flex-col items-center bg-sand px-5 pb-safe pt-safe">
        <LanguagePicker split className="mt-5 self-end" />
        <Page className="my-auto w-full max-w-md py-8">
          <div className="rounded-3xl bg-white p-6 ring-1 ring-line sm:p-10">
            <div className="mb-8 flex items-center gap-3">
              <Logo className="size-9" />
              <span className="text-xl font-bold tracking-tight">CleanVIT</span>
            </div>
            {mode === 'director' && (
            <motion.form key="director" onSubmit={directorSubmit} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="space-y-3">
              <div className="pb-3">
                <h1 className="text-2xl font-bold tracking-tight">{t('Superadmin sign-in')}</h1>
                <p className="mt-1 text-sm text-muted">{t('Every hostel block: stats, students, supervisors and reports.')}</p>
              </div>
              <label className="block text-sm font-semibold" htmlFor="director-username">
                {t('Username')}
              </label>
              <Input id="director-username" autoComplete="username" autoCapitalize="none" value={directorId} onChange={(e) => setDirectorId(e.target.value)} autoFocus />
              <label className="block text-sm font-semibold" htmlFor="director-password">
                {t('Password')}
              </label>
              <Input id="director-password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              {api.mode === 'mock' && (
                <p className="rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-800">
                  {t('Demo: username "{user}" · password {password}', { user: SEED_SUPERADMIN.username, password: DEMO_SUPERVISOR_PASSWORD })}
                </p>
              )}
              {error && <ErrorNote message={error} />}
              {slow && <p className="text-center text-sm text-muted">{t('Waking up the server. The first sign-in can take up to a minute.')}</p>}
              <Button size="lg" type="submit" loading={busy} className="mt-2">
                {t('Sign in')}
              </Button>
              <Button size="lg" variant="ghost" type="button" onClick={() => go('start')}>
                <ArrowLeft className="size-4" aria-hidden />
                {t('Back')}
              </Button>
            </motion.form>
          )}
            {newPasswordForm}
            <p className="mt-6 text-center text-xs text-muted">
              <Link to="/privacy" className="underline">{t('Privacy policy')}</Link>
            </p>
          </div>
          <Partners className="mt-8" />
        </Page>
      </div>
    )
  }

  return (
    // The outer box clips the circles to the screen; the column itself doesn't clip, so on a
    // laptop the circles spill past the column instead of being cut off at its edge.
    <div className="min-h-dvh overflow-x-clip">
    <Page className="relative mx-auto flex min-h-dvh max-w-md flex-col px-6 pt-safe pb-safe">
      <div aria-hidden className="pointer-events-none absolute -right-24 -top-24 size-72 rounded-full bg-brand-100/70" />
      <div aria-hidden className="pointer-events-none absolute -right-6 top-40 size-24 rounded-full bg-brand-200/60" />

      <LanguagePicker className="relative mt-5 justify-end" />
      <div className="relative mt-6">
        <img src="/logo-full.png" alt={t('CleanVIT: your room, sorted')} className="h-16 w-auto max-w-full" />
      </div>

      <div className="relative mt-auto pb-8 pt-16">
        <h1 className="text-[44px] font-extrabold leading-[1.02] tracking-tight">
          {t('Your room,')}
          <br />
          <span className="text-brand-700">{t('sorted.')}</span>
        </h1>
        <p className="mt-4 max-w-xs text-[17px] text-muted">{t("Request hostel room cleaning, track it live, and confirm when it's done. No more WhatsApp threads.")}</p>

        <AnimatePresence mode="wait">
          {mode === 'start' && (
            <motion.div key="start" initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="mt-10 space-y-3">
              {showGoogle ? (
                // Google's own button sits right here, so one tap opens the account picker.
                <>
                  <GoogleSignIn domain={VIT_EMAIL_DOMAIN} onToken={googleSignIn} />
                  {error && <ErrorNote message={error} />}
                  {busy && <p className="text-center text-sm text-muted">{t('Signing you in…')}</p>}
                  {slow && <p className="text-center text-sm text-muted">{t('Waking up the server. The first sign-in can take up to a minute.')}</p>}
                </>
              ) : (
                <Button size="lg" variant="secondary" className="h-14 text-[15px]" onClick={() => go('student')}>
                  <GoogleMark />
                  {t('Continue with VIT Google')}
                </Button>
              )}
              <p className="text-center text-xs text-muted">{t('Only @{domain} accounts', { domain: VIT_EMAIL_DOMAIN })}</p>
              <Button size="lg" variant="ghost" onClick={() => go('supervisor')}>
                <Lock className="size-4" aria-hidden />
                {t("I'm a block supervisor")}
              </Button>
              <Button size="lg" variant="ghost" onClick={() => go('director')}>
                <Shield className="size-4" aria-hidden />
                {t("I'm the Superadmin")}
              </Button>
              {api.mode === 'mock' && (
                <div className="mt-4 rounded-3xl border border-brand-100 bg-white/70 p-3">
                  <p className="px-2 pb-2 text-xs font-semibold uppercase tracking-wider text-brand-700">{t('Try the demo · no sign-in')}</p>
                  <div className="grid grid-cols-2 gap-2">
                    <DemoButton icon={<GraduationCap className="size-4" aria-hidden />} title={t('Student')} sub={`${SEED_STUDENTS[0].name.split(' ')[0]} · A-${SEED_STUDENTS[0].roomNo}`} disabled={busy} onClick={() => demoSignIn('student')} />
                    <DemoButton icon={<GraduationCap className="size-4" aria-hidden />} title={t('Student')} sub={`${DEMO_NEW_STUDENT.name.split(' ')[0]} · ${DEMO_NEW_STUDENT.blockId}-${DEMO_NEW_STUDENT.roomNo}`} disabled={busy} onClick={() => demoSignIn('newStudent')} />
                    <DemoButton icon={<ClipboardList className="size-4" aria-hidden />} title={t('Supervisor')} sub={t('{block}-block', { block: 'A' })} disabled={busy} onClick={() => demoSignIn('supervisor')} />
                    <DemoButton icon={<Shield className="size-4" aria-hidden />} title={t('Superadmin')} sub={t('All hostels')} disabled={busy} onClick={() => demoSignIn('superadmin')} />
                  </div>
                  {error && <ErrorNote message={error} />}
                </div>
              )}
            </motion.div>
          )}

          {mode === 'student' && (
            <motion.form key="student" onSubmit={studentSubmit} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="mt-8 space-y-3">
              {showGoogle && <GoogleSignIn domain={VIT_EMAIL_DOMAIN} onToken={googleSignIn} />}
              {api.mode === 'http' && !showGoogle && !DEV_LOGIN && (
                <ErrorNote message={t("Google sign-in isn't set up yet. Add VITE_GOOGLE_CLIENT_ID to client/.env.")} />
              )}
              {showEmailForm && (
                <>
                  <p className="rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-800">
                    {api.mode === 'mock'
                      ? t('Demo mode: Google sign-in is simulated. Type any @{domain} email.', { domain: VIT_EMAIL_DOMAIN })
                      : t('Dev login: type the email of a student seeded in the backend.')}
                  </p>
                  <label className="block text-sm font-semibold" htmlFor="email">
                    {t('VIT email')}
                  </label>
                  <Input id="email" type="email" inputMode="email" autoComplete="email" placeholder={`rahul.sharma2023@${VIT_EMAIL_DOMAIN}`} value={email} onChange={(e) => setEmail(e.target.value)} autoFocus />
                  {api.mode === 'mock' && (
                    <>
                      <label className="block text-sm font-semibold" htmlFor="name">
                        {t('Your name')}
                      </label>
                      <Input id="name" autoComplete="name" placeholder="Rahul Sharma" value={name} onChange={(e) => setName(e.target.value)} />
                    </>
                  )}
                </>
              )}
              {error && <ErrorNote message={error} />}
              {slow && <p className="text-center text-sm text-muted">{t('Waking up the server. The first sign-in can take up to a minute.')}</p>}
              {showEmailForm ? (
                <Button size="lg" type="submit" loading={busy} className="h-14">
                  {t('Continue')}
                </Button>
              ) : (
                busy && <p className="text-center text-sm text-muted">{t('Signing you in…')}</p>
              )}
              <Button size="lg" variant="ghost" type="button" onClick={() => go('start')}>
                <ArrowLeft className="size-4" aria-hidden />
                {t('Back')}
              </Button>
            </motion.form>
          )}

          {mode === 'supervisor' && (
            <motion.form key="sup" onSubmit={supervisorSubmit} initial={{ opacity: 0, y: 10 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -10 }} className="mt-8 space-y-3">
              <fieldset>
                <legend className="mb-2 block text-sm font-semibold">{t('Hostel block')}</legend>
                {hostel && (
                  <div role="group" aria-label={t('Hostel')} className="mb-3 grid grid-cols-2 gap-1 rounded-2xl bg-white p-1 ring-1 ring-line">
                    {hostels.map((h) => (
                      <button
                        key={h}
                        type="button"
                        aria-pressed={hostel === h}
                        onClick={() => {
                          setHostel(h)
                          setBlock('')
                        }}
                        className={cn('h-10 rounded-xl font-bold transition', hostel === h ? 'bg-ink text-white' : 'hover:bg-brand-50')}
                      >
                        {h}
                      </button>
                    ))}
                  </div>
                )}
                <div className="grid grid-cols-4 gap-2">
                  {names.filter((b) => !hostel || (hostelOf(b) ?? hostel) === hostel).map((b) => (
                    <button
                      key={b}
                      type="button"
                      aria-pressed={block === b}
                      aria-label={blockLabel(b)}
                      onClick={() => {
                        setBlock(b)
                        setError('')
                      }}
                      className={cn(
                        'h-12 truncate rounded-2xl px-1 font-bold transition active:scale-[0.97]',
                        b.length > 6 ? 'col-span-2 text-sm' : 'text-[16px]',
                        block === b ? 'bg-brand-500 text-on-brand shadow-md shadow-brand-500/25' : 'bg-white text-ink ring-1 ring-line hover:bg-brand-50',
                      )}
                    >
                      {b}
                    </button>
                  ))}
                </div>
              </fieldset>
              <label className="block text-sm font-semibold" htmlFor="username">
                {t('Username')}
              </label>
              <Input id="username" autoComplete="username" autoCapitalize="none" placeholder={COMMON_SUPERVISOR_ID} value={username} onChange={(e) => setUsername(e.target.value)} />
              <label className="block text-sm font-semibold" htmlFor="password">
                {t('Password')}
              </label>
              <Input id="password" type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} />
              {api.mode === 'mock' && (
                <p className="rounded-2xl bg-brand-50 px-4 py-3 text-sm text-brand-800">
                  {t('Demo: username "{user}" · password {password} · pick any block', { user: COMMON_SUPERVISOR_ID, password: DEMO_SUPERVISOR_PASSWORD })}
                </p>
              )}
              {error && <ErrorNote message={error} />}
              {slow && <p className="text-center text-sm text-muted">{t('Waking up the server. The first sign-in can take up to a minute.')}</p>}
              <Button size="lg" type="submit" loading={busy} className="h-14">
                {block && username.trim().toLowerCase() === COMMON_SUPERVISOR_ID ? t('Sign in to {name}', { name: blockLabel(block) }) : t('Sign in')}
              </Button>
              <Button size="lg" variant="ghost" type="button" onClick={() => go('start')}>
                <ArrowLeft className="size-4" aria-hidden />
                {t('Back')}
              </Button>
            </motion.form>
          )}
          {newPasswordForm}
        </AnimatePresence>

        <p className="mt-8 text-center text-xs text-muted">
          <Link to="/privacy" className="underline">{t('Privacy policy')}</Link>
        </p>
        <Partners className="mt-10" />
      </div>
    </Page>
    </div>
  )
}
