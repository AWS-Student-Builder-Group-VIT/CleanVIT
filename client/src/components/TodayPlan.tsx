import { ChevronRight } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { getFloorGroup } from '@/lib/api/seed'
import { areasLabel, t } from '@/lib/i18n'
import { useDayRequests } from '@/lib/queries'
import { cn, formatRange, localDate } from '@/lib/utils'
import { isCleaned, isOpen, type CleaningRequest } from '@/lib/types'
import { groupBy, slotEnded } from '@/lib/slots'
import { Button, Chip, ErrorNote, Spinner } from '@/components/ui'

/** Slots shown before "Show the whole day". */
const FIRST_SLOTS = 3

/** How full the slot is. Places are per floor group and block, so each booked group's places count once. */
function places(rows: CleaningRequest[]) {
  const groups = new Map<string, number>()
  for (const r of rows) {
    // An older server does not send the group: the usual three floors with 5 places.
    const g = r.floorGroup ?? { ...getFloorGroup(r.floor ?? 1), maxCapacity: 5 }
    groups.set(`${r.blockId}|${g.minFloor}`, g.maxCapacity)
  }
  return { n: rows.length, max: [...groups.values()].reduce((sum, m) => sum + m, 0) }
}

/** One day's booked work, slot by slot. In each slot, rooms with nobody assigned come first. */
export function TodayPlan({ now, blockName, onAssign }: { now: number; blockName: (id: string) => string | null; onAssign: (r: CleaningRequest) => void }) {
  const [tomorrow, setTomorrow] = useState(false)
  const [all, setAll] = useState(false)
  const day = useDayRequests(localDate(tomorrow ? 1 : 0, new Date(now)))
  const rows = (day.data ?? []).filter((r) => r.slotStart && r.status !== 'CANCELLED')
  const slots = groupBy(rows, (r) => r.slotStart!)
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([start, items]) => ({
      start,
      time: formatRange(start, items[0]!.slotEnd ?? start),
      places: places(items),
      items: items.sort((a, b) => Number(a.status !== 'PENDING') - Number(b.status !== 'PENDING') || a.roomNo.localeCompare(b.roomNo, undefined, { numeric: true })),
      // Over and dealt with: only of interest when the whole day is asked for.
      past: items.every((r) => slotEnded(r, now) && !isOpen(r.status)),
    }))
  const waiting = rows.filter((r) => r.status === 'PENDING').length
  const shown = all ? slots : slots.filter((s) => !s.past).slice(0, FIRST_SLOTS)
  const hidden = slots.length - shown.length

  return (
    <section className="mt-4 rounded-3xl bg-white p-4 ring-1 ring-line md:max-w-2xl" aria-labelledby="plan-title">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <h2 id="plan-title" className="text-lg font-extrabold">{t(tomorrow ? "Tomorrow's plan" : "Today's plan")}</h2>
          {rows.length > 0 && (
            <p className={cn('text-sm', waiting ? 'font-semibold text-red-700' : 'text-muted')}>
              {waiting ? t('{n} not assigned yet', { n: waiting }) : t('Everyone is assigned.')}
            </p>
          )}
        </div>
        <div className="flex gap-2" role="group" aria-label={t('Day')}>
          <Chip selected={!tomorrow} onClick={() => setTomorrow(false)}>{t('Today')}</Chip>
          <Chip selected={tomorrow} onClick={() => setTomorrow(true)}>{t('Tomorrow')}</Chip>
        </div>
      </div>

      {day.isLoading ? (
        <Spinner className="py-6" />
      ) : day.error && !day.data ? (
        <div className="mt-3"><ErrorNote message={day.error.message} /></div>
      ) : rows.length === 0 ? (
        <p className="mt-3 text-sm text-muted">{t(tomorrow ? 'Nothing is booked for tomorrow yet.' : 'Nothing is booked for today.')}</p>
      ) : (
        <>
          {shown.length === 0 && <p className="mt-3 text-sm text-muted">{t('Nothing left for today.')}</p>}
          {shown.map((s) => (
            <div key={s.start} className="mt-4 border-t border-line pt-3">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <h3 className="font-bold">{s.time}</h3>
                <p className={cn('text-xs tabular-nums', s.places.n >= s.places.max ? 'font-bold text-fuchsia-800' : 'text-muted')}>
                  {s.places.n >= s.places.max ? t('{n}/{max} full', s.places) : `${s.places.n}/${s.places.max}`}
                </p>
              </div>
              <ul className="mt-1">
                {s.items.map((r) => (
                  <li key={r.id} className="flex items-center gap-2">
                    <Link to={`/supervisor/requests/${r.id}`} className="flex min-h-12 min-w-0 flex-1 items-center gap-3 py-1.5">
                      <span className="grid h-9 min-w-12 shrink-0 place-items-center rounded-xl bg-ink px-1.5 text-sm font-extrabold text-brand-500">{r.roomNo}</span>
                      <span className="min-w-0 flex-1">
                        <span className="block text-sm font-semibold leading-tight">{[blockName(r.blockId), areasLabel(r.areas) || t('Cleaning')].filter(Boolean).join(' · ')}</span>
                        <span className={cn('block text-xs', r.status === 'PENDING' ? 'font-semibold text-red-700' : 'text-muted')}>
                          {r.status === 'PENDING' ? t('Nobody assigned') : [r.workerName, isCleaned(r.status) ? t('Cleaned') : isOpen(r.status) ? null : t('Not cleaned')].filter(Boolean).join(' · ') || t('Assigned')}
                        </span>
                      </span>
                      {r.status !== 'PENDING' && <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />}
                    </Link>
                    {r.status === 'PENDING' && !slotEnded(r, now) && (
                      <Button size="sm" className="h-11 shrink-0 px-4" aria-label={t('Assign room {room}', { room: r.roomNo })} onClick={() => onAssign(r)}>
                        {t('Assign')}
                      </Button>
                    )}
                  </li>
                ))}
              </ul>
            </div>
          ))}
          {(hidden > 0 || all) && slots.length > 0 && (
            <button type="button" onClick={() => setAll(!all)} className="mt-3 h-11 w-full rounded-2xl bg-sand text-sm font-semibold hover:bg-brand-50">
              {all ? t('Show less') : t('Show the whole day ({n} more)', { n: hidden })}
            </button>
          )}
        </>
      )}
    </section>
  )
}
