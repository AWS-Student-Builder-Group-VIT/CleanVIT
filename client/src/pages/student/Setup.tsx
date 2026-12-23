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
        <h1 className="mt-1 text-[34px] font-extrabold leading-tight tracking-tight">{t('You are not in the hostel list')}</h1>
        <p className="mt-2 text-muted">{t('Your block and room are filled in from the hostel list, using the email you signed in with. We could not find your email there.')}</p>
      </div>

      <Card className="mt-8">
        <p className="text-sm text-ink">
          {t('Ask the hostel office to add you. Then open the app again and your details will be here.')}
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
