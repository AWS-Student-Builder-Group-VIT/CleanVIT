import { useAuth, useStudent } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { firstName } from '@/lib/utils'
import { Button, Card, Page } from '@/components/ui'

/** Shown if a student account has no room/block assigned yet by the Super Admin. */
export default function Setup() {
  const { user } = useStudent()
  const { signOut } = useAuth()

  return (
    <Page className="mx-auto flex min-h-dvh max-w-md flex-col px-6 pt-safe pb-safe">
      <div className="mt-12">
        <p className="text-sm font-semibold text-brand-700">{t('Hi {name}', { name: firstName(user.name) })}</p>
        <h1 className="mt-1 text-[34px] font-extrabold leading-tight tracking-tight">{t('Room not assigned')}</h1>
        <p className="mt-2 text-muted">{t('Your hostel block and room are allocated by the hostel office.')}</p>
      </div>

      <Card className="mt-8">
        <p className="text-sm text-ink">
          {t('Please contact the hostel office to assign your block and room before requesting cleaning.')}
        </p>
      </Card>

      <div className="mt-auto space-y-3 pb-6 pt-10">
        <Button size="lg" variant="secondary" type="button" onClick={signOut}>
          {t('Sign out')}
        </Button>
      </div>
    </Page>
  )
}
