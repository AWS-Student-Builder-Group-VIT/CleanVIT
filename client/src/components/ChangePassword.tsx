import { KeyRound } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { createPortal } from 'react-dom'
import { toast } from 'sonner'
import { useSupervisor } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useChangePassword } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Button, ErrorNote, Input, Sheet } from '@/components/ui'

/** A supervisor changes their own password, any time. Hidden for accounts that only use Google. */
export function ChangePassword({ className }: { className?: string }) {
  const { user } = useSupervisor()
  const [open, setOpen] = useState(false)
  if (user.hasPassword === false) return null
  return (
    <>
      <button type="button" onClick={() => setOpen(true)} className={cn('flex min-h-11 w-full items-center gap-3 text-left text-[15px] font-semibold', className)}>
        <KeyRound className="size-5 shrink-0" aria-hidden />
        {t('Change password')}
      </button>
      {/* On the page itself: inside the laptop sidebar, the page would show on top of it. */}
      {createPortal(
        <Sheet open={open} onClose={() => setOpen(false)}>
          <PasswordForm onClose={() => setOpen(false)} />
        </Sheet>,
        document.body,
      )}
    </>
  )
}

function PasswordForm({ onClose }: { onClose: () => void }) {
  const change = useChangePassword()
  const [current, setCurrent] = useState('')
  const [next, setNext] = useState('')
  const [again, setAgain] = useState('')
  const [error, setError] = useState('')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!current) return setError(t('Enter your current password.'))
    if (next.length < 10) return setError(t('Use at least 10 characters.'))
    if (next !== again) return setError(t("The two passwords don't match."))
    if (next === current) return setError(t('Pick a password different from your current one.'))
    setError('')
    change.mutate(
      { current, next },
      {
        onSuccess: () => {
          toast.success(t('Password changed'))
          onClose()
        },
        onError: (err) => setError(err.message),
      },
    )
  }
  const field = (id: string, label: string, value: string, set: (v: string) => void, autoComplete: string) => (
    <div>
      <label htmlFor={id} className="block text-sm font-semibold">{t(label)}</label>
      <Input id={id} type="password" className="mt-2" autoComplete={autoComplete} value={value} onChange={(e) => (setError(''), set(e.target.value))} />
    </div>
  )

  return (
    <form onSubmit={submit} className="space-y-4 pb-5">
      <div>
        <h2 className="text-2xl font-extrabold">{t('Change password')}</h2>
        <p className="mt-2 text-muted">{t('Any other phone or computer using this account will be signed out.')}</p>
      </div>
      {field('current-password', 'Current password', current, setCurrent, 'current-password')}
      {field('own-new-password', 'New password', next, setNext, 'new-password')}
      <p className="text-xs text-muted">{t('At least 10 characters. Not your username, and not a common password.')}</p>
      {field('own-new-password-2', 'Type it again', again, setAgain, 'new-password')}
      {error && <ErrorNote message={error} />}
      <div className="grid grid-cols-[1fr_2fr] gap-2">
        <Button size="lg" variant="secondary" type="button" onClick={onClose}>{t('Cancel')}</Button>
        <Button size="lg" type="submit" loading={change.isPending}>{t('Change password')}</Button>
      </div>
    </form>
  )
}
