import { AlertTriangle, ArrowDownUp, ChevronRight, FileSpreadsheet, Star } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { setDirectorBlock } from '@/lib/directorBlock'
import { t } from '@/lib/i18n'
import { useDirectorOverview, useDownloadReport } from '@/lib/queries'
import type { BlockOverview, ReportDays } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, Card, Chip, ErrorNote, Page, Spinner } from '@/components/ui'

type SortKey = 'blockName' | 'requests' | 'doneRate' | 'avgRating' | 'avgAssignMinutes' | 'avgStudentResponseMinutes' | 'open'

/** A block needs a look when under 70% of finished requests were cleaned, or a student gave 1-2 stars. */
const needsLook = (b: BlockOverview) => (b.doneRate !== null && b.doneRate < 70) || b.lowRatings > 0

const fmtMin = (m: number | null) => (m === null ? '–' : m < 60 ? t('{n} min', { n: Math.round(m) }) : t('{n} h', { n: Math.round(m / 6) / 10 }))

/** MH Director home: every hostel block side by side, for today or the last 7 / 30 days. */
export default function Overview() {
  const [days, setDays] = useState<ReportDays>(1)
  const [sort, setSort] = useState<{ key: SortKey; desc: boolean }>({ key: 'blockName', desc: false })
  const { data, isLoading, error } = useDirectorOverview(days)
  const download = useDownloadReport()
  const navigate = useNavigate()

  const getExcel = () =>
    data &&
    download.mutate(
      { days, scope: t('All hostels'), blocks: data.blocks, blockTotals: data.totals },
      { onSuccess: () => toast.success(t('Excel report downloaded')), onError: (e) => toast.error(e.message) },
    )

  const openBlock = (blockId: string) => {
    setDirectorBlock(blockId)
    navigate('/admin/requests')
  }

  const rows = [...(data?.blocks ?? [])].sort((a, b) => {
    const x = a[sort.key]
    const y = b[sort.key]
    // Blocks with no number yet go last either way.
    if (x === null) return 1
    if (y === null) return -1
    const cmp = typeof x === 'string' ? x.localeCompare(y as string) : (x as number) - (y as number)
    return sort.desc ? -cmp : cmp
  })
  const sortBy = (key: SortKey) => setSort((s) => ({ key, desc: s.key === key ? !s.desc : key !== 'blockName' && key !== 'avgAssignMinutes' && key !== 'avgStudentResponseMinutes' }))
  const th = (key: SortKey, label: string, className?: string) => (
    <th scope="col" className={cn('px-3 py-3 font-semibold', className)} aria-sort={sort.key === key ? (sort.desc ? 'descending' : 'ascending') : 'none'}>
      <button type="button" onClick={() => sortBy(key)} className="inline-flex items-center gap-1 hover:text-ink">
        {label}
        <ArrowDownUp className={cn('size-3', sort.key === key ? 'text-brand-600' : 'opacity-40')} aria-hidden />
      </button>
    </th>
  )

  const tot = data?.totals

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex flex-wrap items-center gap-3 pt-6 md:pt-10">
        <div className="flex-1">
          <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('All hostels')}</h1>
          <p className="text-sm text-muted">{t('How every block is doing. Tap a block to see its requests.')}</p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex gap-2" role="group" aria-label={t('Time range')}>
            <Chip selected={days === 1} onClick={() => setDays(1)}>{t('Today')}</Chip>
            <Chip selected={days === 7} onClick={() => setDays(7)}>{t('Last 7 days')}</Chip>
            <Chip selected={days === 30} onClick={() => setDays(30)}>{t('Last 30 days')}</Chip>
          </div>
          <Button size="sm" variant="secondary" className="w-auto" disabled={!data || data.totals.requests === 0} loading={download.isPending} onClick={getExcel}>
            <FileSpreadsheet className="size-4" aria-hidden />
            {t('Download Excel')}
          </Button>
        </div>
      </header>

      {isLoading ? (
        <Spinner />
      ) : error || !data || !tot ? (
        <ErrorNote message={error?.message ?? t('Something went wrong. Try again.')} />
      ) : (
        <>
          <div className="mt-6 grid grid-cols-2 gap-3 sm:grid-cols-3 2xl:grid-cols-6">
            <Tile label={t('Requests')} value={tot.requests} />
            <Tile label={t('Cleaned')} value={tot.doneRate === null ? '–' : `${tot.doneRate}%`} sub={t('{done} of {n} finished', { done: tot.done, n: tot.done + tot.failed })} />
            <Tile label={t('Still open')} value={tot.open} />
            <Tile
              label={t('Average rating')}
              value={tot.avgRating ?? '–'}
              icon={tot.avgRating !== null}
              sub={tot.lowRatings ? t('{n} low (1-2 stars)', { n: tot.lowRatings }) : t('{n} ratings', { n: tot.ratedCount })}
            />
            <Tile
              label={t('Wait to assign')}
              value={fmtMin(tot.avgAssignMinutes)}
              sub={tot.avgStudentResponseMinutes === null ? t('average') : t('Students reply in {time}', { time: fmtMin(tot.avgStudentResponseMinutes) })}
            />
            <Link to="/admin/approvals" className="rounded-3xl bg-white p-4 ring-1 ring-line transition hover:ring-brand-300">
              <div className="text-2xl font-extrabold tabular-nums">{tot.pendingApprovals}</div>
              <div className="text-sm font-semibold text-muted">{t('Waiting for approval')}</div>
              <div className="mt-1 flex items-center gap-1 text-xs font-semibold text-brand-700">
                {t('Open approvals')}
                <ChevronRight className="size-3.5" aria-hidden />
              </div>
            </Link>
          </div>

          <Card className="mt-6 overflow-hidden p-0">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[920px] text-left text-sm">
                <caption className="sr-only">{t('Every hostel block compared')}</caption>
                <thead className="border-b border-line text-xs uppercase tracking-wide text-muted">
                  <tr>
                    {th('blockName', t('Block'), 'pl-5')}
                    {th('requests', t('Requests'))}
                    {th('doneRate', t('Cleaned'))}
                    <th scope="col" className="px-3 py-3 font-semibold">{t('Not cleaned')}</th>
                    {th('open', t('Still open'))}
                    {th('avgRating', t('Rating'))}
                    {th('avgAssignMinutes', t('Wait to assign'))}
                    {th('avgStudentResponseMinutes', t('Student reply'))}
                    <th scope="col" className="px-3 py-3 font-semibold">{t('Staff')}</th>
                    <th scope="col" className="px-3 py-3 pr-5 font-semibold">{t('Approvals')}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((b) => (
                    <tr key={b.blockId} onClick={() => openBlock(b.blockId)} className="cursor-pointer border-b border-line/60 last:border-0 hover:bg-brand-50/50">
                      <th scope="row" className="py-3 pl-5 pr-3 font-bold">
                        <button type="button" onClick={(e) => (e.stopPropagation(), openBlock(b.blockId))} className="flex items-center gap-2 whitespace-nowrap text-left hover:text-brand-700">
                          {b.blockName}
                          {needsLook(b) && (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 px-2 py-0.5 text-[11px] font-semibold text-amber-800 ring-1 ring-amber-200">
                              <AlertTriangle className="size-3" aria-hidden />
                              {t('Check')}
                            </span>
                          )}
                        </button>
                      </th>
                      <td className="px-3 py-3 tabular-nums">{b.requests}</td>
                      <td className="px-3 py-3">
                        {b.doneRate === null ? (
                          <span className="text-muted">–</span>
                        ) : (
                          <div className="flex items-center gap-2" title={t('{done} of {n} finished', { done: b.done, n: b.done + b.failed })}>
                            <div className="h-2 w-20 overflow-hidden rounded-full bg-sand" aria-hidden>
                              <div className="h-full rounded-full bg-brand-500" style={{ width: `${b.doneRate}%` }} />
                            </div>
                            <span className="tabular-nums font-semibold">{b.doneRate}%</span>
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-3 tabular-nums">{b.failed}</td>
                      <td className="px-3 py-3 tabular-nums">{b.open}</td>
                      <td className="px-3 py-3 tabular-nums">
                        {b.avgRating === null ? (
                          <span className="text-muted">–</span>
                        ) : (
                          <span className="inline-flex items-center gap-1">
                            <Star className="size-3.5 fill-brand-500 text-brand-500" aria-hidden />
                            {b.avgRating}
                            {b.lowRatings > 0 && <span className="text-xs text-muted">({t('{n} low', { n: b.lowRatings })})</span>}
                          </span>
                        )}
                      </td>
                      <td className="px-3 py-3 tabular-nums">{fmtMin(b.avgAssignMinutes)}</td>
                      <td className="px-3 py-3 tabular-nums">{fmtMin(b.avgStudentResponseMinutes)}</td>
                      <td className="px-3 py-3 text-muted">
                        {t('{s} sup', { s: b.supervisors })}
                      </td>
                      <td className="px-3 py-3 pr-5 tabular-nums">{b.pendingApprovals || <span className="text-muted">0</span>}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <p className="mt-3 text-xs text-muted">
            {t('Cleaned = rooms cleaned out of requests that finished (cleaned, or closed without cleaning). "Check" marks a block under 70% or with a 1-2 star rating.')}
          </p>
        </>
      )}
    </Page>
  )
}

function Tile({ label, value, sub, icon }: { label: string; value: string | number; sub?: string; icon?: boolean }) {
  return (
    <div className="rounded-3xl bg-white p-4 ring-1 ring-line">
      <div className="flex items-center gap-1 text-2xl font-extrabold tabular-nums">
        {icon && <Star className="size-5 fill-brand-500 text-brand-500" aria-hidden />}
        {value}
      </div>
      <div className="text-sm font-semibold text-muted">{label}</div>
      {sub && <div className="mt-1 text-xs text-muted">{sub}</div>}
    </div>
  )
}
