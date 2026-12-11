import { useNavigate } from 'react-router-dom'
import { t } from '@/lib/i18n'
import { useMyRequests } from '@/lib/queries'
import { Button, Page, Spinner } from '@/components/ui'
import { RequestRow } from './Home'

export default function History() {
  const { data, isLoading } = useMyRequests()
  const navigate = useNavigate()
  const done = data?.filter((r) => r.status === 'DONE').length ?? 0

  return (
    <Page className="px-5 pt-safe">
      <header className="pb-6 pt-8">
        <h1 className="text-[28px] font-extrabold tracking-tight">{t('Your history')}</h1>
        {data && data.length > 0 && <p className="text-muted">{t('{n} cleaned since you joined', { n: done })}</p>}
      </header>
      {isLoading ? (
        <Spinner />
      ) : data && data.length > 0 ? (
        <div className="space-y-2">
          {data.map((r) => (
            <RequestRow key={r.id} r={r} />
          ))}
        </div>
      ) : (
        <div className="rounded-3xl bg-white p-8 text-center ring-1 ring-line">
          <h2 className="text-lg font-bold">{t('Your first request will show up here')}</h2>
          <p className="mt-1 text-sm text-muted">{t('Every request is kept with its times and feedback.')}</p>
          <Button className="mt-5" onClick={() => navigate('/student/new')}>
            {t('Request room cleaning')}
          </Button>
        </div>
      )}
    </Page>
  )
}
