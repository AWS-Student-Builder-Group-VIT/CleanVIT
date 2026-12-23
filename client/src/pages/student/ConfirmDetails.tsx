import { useState } from 'react'
import { api } from '@/lib/api'
import { useAuth, useStudent } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useBlocks } from '@/lib/queries'
import { firstName } from '@/lib/utils'
import { Button, Card, ErrorNote, Page } from '@/components/ui'
import { blockName } from './Home'

/** Shown once after sign-in, and again after a room change: the details came from the hostel list, so the student checks them. */
export default function ConfirmDetails() {
  const { token, user } = useStudent()
  const { signOut, setStudent } = useAuth()
  const blocks = useBlocks()
  const [wrong, setWrong] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')

  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      await api.confirmDetails(token, user)
      setStudent({ ...user, detailsConfirmed: true })
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  const rows = [
    [t('Name'), user.name],
    [t('Registration number'), user.regNo],
    [t('Block'), blockName(blocks.data, user.blockId)],
    [t('Room'), user.roomNo],
  ].filter(([, value]) => value)

  return (
    <Page className="mx-auto flex min-h-dvh max-w-md flex-col px-6 pt-safe pb-safe">
      <div className="mt-12">
        <p className="text-sm font-semibold text-brand-700">{t('Hi {name}', { name: firstName(user.name) })}</p>
        <h1 className="mt-1 text-[34px] font-extrabold leading-tight tracking-tight">{t('Are these your details?')}</h1>
        <p className="mt-2 text-muted">{t('We found them in the hostel list using the email you signed in with.')}</p>
      </div>

      <Card className="mt-8">
        <dl className="divide-y divide-line">
          {rows.map(([label, value]) => (
            <div key={label} className="flex items-baseline justify-between gap-6 py-3 first:pt-0 last:pb-0">
              <dt className="shrink-0 text-sm text-muted">{label}</dt>
              <dd className="min-w-0 break-words text-right font-bold">{value}</dd>
            </div>
          ))}
        </dl>
      </Card>

      {wrong && (
        <p role="status" className="mt-4 rounded-2xl bg-amber-50 p-4 text-sm text-amber-900">
          {t('Ask the hostel office to correct your details. Then open the app again and check them here.')}
        </p>
      )}
      {error && <div className="mt-4"><ErrorNote message={error} /></div>}

      <div className="mt-auto space-y-3 pb-6 pt-10">
        {wrong ? (
          <>
            <Button size="lg" variant="secondary" onClick={signOut}>{t('Sign out')}</Button>
            <Button size="lg" variant="ghost" onClick={() => setWrong(false)}>{t('Go back')}</Button>
          </>
        ) : (
          <>
            <Button size="lg" loading={busy} onClick={confirm}>{t('Yes, these are correct')}</Button>
            <Button size="lg" variant="ghost" disabled={busy} onClick={() => setWrong(true)}>{t('Something is wrong')}</Button>
          </>
        )}
      </div>
    </Page>
  )
}
