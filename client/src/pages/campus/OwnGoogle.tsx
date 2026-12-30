import { ShieldCheck } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { t } from '@/lib/i18n'
import { useLinkGoogle, useOwnGoogle } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { GoogleSignIn } from '@/components/GoogleSignIn'
import { Button, Card, ErrorNote, Input } from '@/components/ui'
import { Field, FormSheet } from './parts'

/** The Superadmin's own sign-in: which Google account opens these pages. */
export default function OwnGoogle() {
  const { data: email, isSuccess } = useOwnGoogle()
  const [open, setOpen] = useState(false)
  if (!isSuccess) return null
  return (
    <Card className={cn('mb-6 flex flex-wrap items-center gap-3', !email && 'bg-amber-50 ring-amber-200')}>
      <ShieldCheck className="size-5 shrink-0 text-brand-700" aria-hidden />
      <div className="min-w-0 flex-1 basis-52">
        <h2 className="font-bold">{t('Your own sign-in')}</h2>
        <p className="text-sm break-words text-muted">{email ?? t('Connect your Google account, so you can sign in with the Google button too.')}</p>
      </div>
      <Button size="sm" variant={email ? 'secondary' : 'primary'} className="w-auto whitespace-nowrap" onClick={() => setOpen(true)}>
        {email ? t('Change') : t('Connect Google')}
      </Button>
      <FormSheet open={open} title={t('Your Google account')} onClose={() => setOpen(false)}>
        {open && <LinkForm onDone={() => setOpen(false)} />}
      </FormSheet>
    </Card>
  )
}

function LinkForm({ onDone }: { onDone: () => void }) {
  const link = useLinkGoogle()
  const [password, setPassword] = useState('')
  const [demoEmail, setDemoEmail] = useState('')
  const [error, setError] = useState('')
  const connect = (credential: string) => {
    if (!password) return setError(t('Type your current password first.'))
    setError('')
    link.mutate(
      { credential, password },
      {
        onSuccess: (email) => {
          toast.success(t('From now on, sign in with {email}', { email }))
          onDone()
        },
        onError: (err) => setError(err.message),
      },
    )
  }
  return (
    <form
      onSubmit={(e) => {
        e.preventDefault()
        if (api.mode === 'mock') connect(demoEmail)
      }}
      className="space-y-3"
    >
      <p className="text-sm text-muted">{t('Use an account only you can open. It must not be a student or supervisor account. Your other devices are signed out.')}</p>
      <Field label={t('Current password')}>
        <Input className="font-normal" type="password" autoComplete="current-password" value={password} onChange={(e) => (setError(''), setPassword(e.target.value))} />
      </Field>
      {error && <ErrorNote message={error} />}
      {api.mode === 'mock' ? (
        <>
          <Field label={t('Google email')}>
            <Input className="font-normal" type="email" required value={demoEmail} onChange={(e) => setDemoEmail(e.target.value)} />
          </Field>
          <Button type="submit" className="w-full" loading={link.isPending}>{t('Connect Google')}</Button>
        </>
      ) : (
        <GoogleSignIn onToken={connect} />
      )}
    </form>
  )
}
