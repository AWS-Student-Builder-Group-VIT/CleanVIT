import { useState } from 'react'
import { useNavigate } from 'react-router-dom'
import { t } from '@/lib/i18n'
import { useMyRequests } from '@/lib/queries'
import { isOpen, type CleaningRequest } from '@/lib/types'
import { Button, Chip, Page, Spinner } from '@/components/ui'
import { RequestRow } from './Home'

type Filter = 'all' | 'done' | 'cancelled' | 'other'
const FILTERS: { id: Filter; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'done', label: 'Done' },
  { id: 'cancelled', label: 'Cancelled' },
  { id: 'other', label: 'Other' },
]

function matches(r: CleaningRequest, f: Filter) {
  if (f === 'all') return true
  if (f === 'done') return r.status === 'DONE'
  if (f === 'cancelled') return r.status === 'CANCELLED'
  return r.status !== 'DONE' && r.status !== 'CANCELLED'
}

const WEEK = 7 * 86_400_000

export default function History() {
  const { data, isLoading } = useMyRequests()
  const navigate = useNavigate()
  const [filter, setFilter] = useState<Filter>('all')
  const done = data?.filter((r) => r.status === 'DONE').length ?? 0
  const shown = (data ?? []).filter((r) => matches(r, filter))
  // Date.now() is read once per render; fine for grouping by week.
  const cutoff = Date.now() - WEEK
  const groups = [
    { title: 'Open now', items: shown.filter((r) => isOpen(r.status)) },
    { title: 'This week', items: shown.filter((r) => !isOpen(r.status) && new Date(r.createdAt).getTime() >= cutoff) },
    { title: 'Earlier', items: shown.filter((r) => !isOpen(r.status) && new Date(r.createdAt).getTime() < cutoff) },
  ].filter((g) => g.items.length > 0)

  return (
    <Page className="px-5 pt-safe">
      <header className="pb-4 pt-8">
        <h1 className="text-[28px] font-extrabold tracking-tight">{t('Your history')}</h1>
        {data && data.length > 0 && <p className="text-muted">{t('{n} cleaned since you joined', { n: done })}</p>}
      </header>
      {isLoading ? (
        <Spinner />
      ) : data && data.length > 0 ? (
        <>
          <div className="mb-5 flex flex-wrap gap-2" role="group" aria-label={t('Show')}>
            {FILTERS.map((f) => (
              <Chip key={f.id} selected={filter === f.id} onClick={() => setFilter(f.id)}>
                {t(f.label)}
              </Chip>
            ))}
          </div>
          {groups.length === 0 ? (
            <p className="rounded-3xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">{t('Nothing here for this filter.')}</p>
          ) : (
            <div className="space-y-6">
              {groups.map((g) => (
                <section key={g.title}>
                  <h2 className="mb-2 px-1 text-xs font-semibold text-muted">{t(g.title)}</h2>
                  <div className="space-y-2">
                    {g.items.map((r) => (
                      <RequestRow key={r.id} r={r} />
                    ))}
                  </div>
                </section>
              ))}
            </div>
          )}
        </>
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
