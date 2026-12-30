import { getFloorGroup } from '@/lib/api/seed'
import { floorsName } from '@/lib/blocks'
import { AlertTriangle, ArrowLeftRight, LogOut, MessageCircle, RefreshCw } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useAuth, useSupervisor } from '@/lib/auth'
import { areasLabel, t } from '@/lib/i18n'
import { useBlockRequests, useNow, useSupervisorFeedback } from '@/lib/queries'
import { isCleaned, isOpen, tabOf, type CleaningRequest, type TabStatus } from '@/lib/types'
import { cn, formatDay, formatRange, formatTime, localDate, minutesSince, waitingLabel } from '@/lib/utils'
import { supervisorTabs, useSupervisorTab, useSwitchBlock, type SupervisorTab } from '@/components/layouts'
import { AutoCloseNote, FreeTimeBadge } from '@/components/FreeTime'
import { LanguagePicker } from '@/components/LanguagePicker'
import { NotifyCard } from '@/components/NotifyCard'
import { NotifySwitch } from '@/components/NotifySwitch'
import { AssignSheet, slotEnded } from '@/components/AssignSheet'
import { Button, Chip, Logo, Page, Spinner, StatusPill } from '@/components/ui'

/** Student messages marked good or bad, newest first. */
function FeedbackList() {
  const { data, isLoading } = useSupervisorFeedback()
  const [show, setShow] = useState<'good' | 'bad'>('good')
  const items = data?.filter((f) => f.sentiment === show) ?? []
  return (
    <>
      <h1 className="mt-8 text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('Feedback')}</h1>
      <p className="text-sm text-muted">{t('Student messages about cleanings. Newest first.')}</p>
      <div className="mt-4 flex gap-2">
        {(['good', 'bad'] as const).map((s) => (
          <Chip key={s} selected={show === s} onClick={() => setShow(s)}>
            {t(s === 'good' ? 'Good' : 'Bad')} ({data?.filter((f) => f.sentiment === s).length ?? 0})
          </Chip>
        ))}
      </div>
      {isLoading ? (
        <Spinner />
      ) : items.length > 0 ? (
        <ul className="mt-5 space-y-2.5">
          {items.map((f) => (
            <li key={f.id} className="rounded-3xl bg-white p-4 ring-1 ring-line">
              <Link to={`/supervisor/requests/${f.requestId}`} className="block">
                {f.roomNo && <p className="font-bold">{t('Room {room}', { room: f.roomNo })}</p>}
                <p className="mt-1 break-words text-sm text-ink/80">{f.message}</p>
                <p className="mt-2 text-xs text-muted">
                  {formatDay(f.createdAt)} · {formatTime(f.createdAt)}
                </p>
              </Link>
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-5 rounded-3xl bg-white p-10 text-center text-sm text-muted ring-1 ring-line">{t('No feedback here yet.')}</p>
      )}
    </>
  )
}

const empty: Record<TabStatus, { title: string; body: string }> = {
  PENDING: { title: 'All caught up', body: 'New requests from your block appear here straight away.' },
  ASSIGNED: { title: 'Nothing in progress', body: 'Requests move here after you mark them assigned.' },
  DONE: { title: 'No closed requests yet', body: 'Requests land here once the student confirms or you mark one as not cleaned.' },
  CANCELLED: { title: 'Nothing cancelled', body: 'Cancelled requests are listed here with the reason.' },
}

function Row({ r, now }: { r: CleaningRequest; now: number }) {
  const [assigning, setAssigning] = useState(false)
  const late =r.status === 'PENDING' && minutesSince(r.createdAt, now) >= 30

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
      className={cn(
        'rounded-3xl bg-white p-4 shadow-[0_1px_2px_rgba(35,26,22,.04),0_4px_16px_rgba(35,26,22,.05)] ring-1 ring-line',
        late && 'ring-fuchsia-300',
      )}
    >
      <Link to={`/supervisor/requests/${r.id}`} className="block min-w-0">
        <div className="flex items-start gap-3">
          <div className="grid h-12 min-w-12 shrink-0 place-items-center rounded-2xl bg-ink px-1.5 text-brand-500">
            <span className="text-center leading-tight">
              <span className="text-base font-extrabold">{r.roomNo}</span>
            </span>
          </div>
          <div className="min-w-0 flex-1">
            <div className="flex items-start justify-between gap-2">
              {/* What to clean (and which wing) always shows in full. */}
              <p className="min-w-0 font-bold leading-snug">{areasLabel(r.areas) || t('Cleaning')}</p>
              {r.status === 'PENDING' && (
                <span
                  className={cn(
                    'shrink-0 whitespace-nowrap rounded-full px-2.5 py-1 text-xs font-semibold tabular-nums ring-1',
                    late ? 'bg-fuchsia-50 text-fuchsia-800 ring-fuchsia-200' : 'bg-sky-50 text-sky-800 ring-sky-200',
                  )}
                >
                  {waitingLabel(r.createdAt, now)}
                </span>
              )}
              {!isOpen(r.status) && <StatusPill status={r.status} className="shrink-0" />}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <span className="min-w-0 break-words">{r.studentName ?? t('Room {room}', { room: r.roomNo })}</span>
              {r.feedbackCount > 0 && (
                <span className="flex items-center gap-1 text-xs font-semibold">
                  <MessageCircle className="size-3.5" aria-hidden />
                  {r.feedbackCount}
                </span>
              )}
            </div>
          </div>
        </div>
        {r.status === 'CANCELLED' ? (
          r.closeReason && (
            <p className="mt-2 text-sm text-ink/80">
              <span className="font-semibold">{t('Reason')}:</span> {t(r.closeReason)}
            </p>
          )
        ) : (r.note || r.closeReason) && (
          <p className="mt-2 line-clamp-2 text-sm text-ink/80">
            {r.note && `"${r.note}"`}
            {r.note && r.closeReason && ' · '}
            {r.closeReason && t(r.closeReason)}
          </p>
        )}
        {isOpen(r.status) && <FreeTimeBadge request={r} className="mt-2" />}
        {r.status === 'ASSIGNED' && (
          <p className="mt-2 text-sm text-muted">
            {t('assigned {time}', { time: formatTime(r.assignedAt) })}
            {r.workerName && ` · ${r.workerName}${r.workerEmpId ? ` (${r.workerEmpId})` : ''}`}
          </p>
        )}
        {!isOpen(r.status) && r.doneAt && (
          <p className="mt-2 text-sm text-muted">
            {formatDay(r.doneAt)} · {formatTime(r.doneAt)}
          </p>
        )}
        <AutoCloseNote request={r} who="supervisor" className="mt-2" />
      </Link>
      {r.status === 'PENDING' && (
        <>
          <Button size="sm" className="mt-3 h-11 w-full md:w-auto md:px-8" onClick={() => setAssigning(true)}>
            {slotEnded(r, now) ? t('Ask student to request again') : t('Assign housekeeper')}
          </Button>
          <AssignSheet request={assigning ? r : null} onClose={() => setAssigning(false)} />
        </>
      )}
    </motion.li>
  )
}

const USES_A_PLACE = new Set(['PENDING', 'ASSIGNED', 'CLEANING_PENDING', 'DONE', 'REPORTED_UNCLEANED', 'UNCONFIRMED'])

/** Today's booked slots per floor group, so a full slot is obvious at a glance. */
function SlotUsage({ requests }: { requests: CleaningRequest[] }) {
  const today = localDate()
  const rows = new Map<string, { time: string; group: string; used: number; max: number }>()
  for (const r of requests) {
    if (!r.slotStart || !r.slotDate || r.slotDate.slice(0, 10) !== today || !USES_A_PLACE.has(r.status)) continue
    // An older server does not send the group: the usual three floors with 5 places.
    const g = r.floorGroup ?? { ...getFloorGroup(r.floor ?? 1), maxCapacity: 5 }
    // A supervisor can have two blocks, and each has its own places.
    const key = `${r.slotStart}|${String(g.minFloor).padStart(2, '0')}|${r.blockId}`
    const row = rows.get(key) ?? { time: formatRange(r.slotStart, r.slotEnd ?? r.slotStart), group: floorsName(g.minFloor, g.maxFloor), used: 0, max: g.maxCapacity }
    row.used++
    rows.set(key, row)
  }
  const list = [...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([key, v]) => ({ key, ...v }))
  if (list.length === 0) return null
  return (
    <section className="mt-4 rounded-3xl bg-white p-4 ring-1 ring-line md:max-w-xl">
      <h2 className="mb-3 font-bold">{t("Today's slots")}</h2>
      <ul className="space-y-3">
        {list.map((row) => {
          const pct = Math.min(100, (row.used / row.max) * 100)
          const full = row.used >= row.max
          return (
            <li key={row.key}>
              <div className="flex justify-between gap-2 text-sm">
                <span className="truncate">
                  <span className="font-semibold">{row.time}</span> <span className="text-muted">· {row.group}</span>
                </span>
                <span className={cn('shrink-0 font-semibold tabular-nums', full ? 'text-fuchsia-800' : 'text-muted')}>
                  {full ? t('{n}/{max} full', { n: row.used, max: row.max }) : `${row.used}/${row.max}`}
                </span>
              </div>
              <div className="mt-1.5 h-2 overflow-hidden rounded-full bg-brand-50">
                <div
                  className={cn('h-full rounded-full', full ? 'bg-aws-magenta' : 'bg-brand-500')}
                  style={{ width: `${pct}%` }}
                />
              </div>
            </li>
          )
        })}
      </ul>
    </section>
  )
}

export default function Dashboard() {
  const { user } = useSupervisor()
  const { signOut } = useAuth()
  const { canSwitch, currentName, switchBlock } = useSwitchBlock()
  const tab = useSupervisorTab()
  const counts = useOutletContext<Record<SupervisorTab, number>>()
  const all = useBlockRequests()
  const { isLoading, isFetching, refetch, dataUpdatedAt } = all
  const data = all.data?.filter((r) => tabOf(r.status) === tab)
  const groups =
    tab === 'DONE'
      ? [
          { title: 'Cleaned', items: data?.filter((r) => isCleaned(r.status)) ?? [] },
          { title: 'Not cleaned', items: data?.filter((r) => !isCleaned(r.status)) ?? [] },
        ].filter((g) => g.items.length > 0)
      : [{ title: '', items: data ?? [] }]
  const now = useNow()
  // Requests waiting long enough that the supervisor also got a reminder.
  const overdue = all.data?.filter((r) => r.status === 'PENDING' && minutesSince(r.createdAt, now) >= 180).length ?? 0

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      {/* Phone header */}
      <header className="-mx-5 flex items-center justify-between gap-2 rounded-b-3xl bg-ink px-5 pb-5 pt-6 text-white md:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo className="size-9 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium truncate text-white/60">{t('Supervisor')}</div>
            <div className="truncate font-bold leading-tight">{user.name.replace(' supervisor', '')}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {canSwitch && (
            <button onClick={switchBlock} className="flex h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-white/10 px-4 text-sm font-semibold text-white ring-1 ring-white/15">
              <ArrowLeftRight className="size-4" aria-hidden />
              {currentName}
            </button>
          )}
          <button onClick={signOut} aria-label={t('Sign out')} className="grid size-11 place-items-center rounded-full bg-white/10 text-white/80 ring-1 ring-white/15">
            <LogOut className="size-5" />
          </button>
        </div>
      </header>

      <LanguagePicker className="mt-4 md:hidden" />
      <NotifySwitch className="mt-3 rounded-2xl bg-white px-4 py-1 ring-1 ring-line md:hidden" />

      <div className="mt-6 grid grid-cols-3 gap-2 md:mt-10 md:grid-cols-5 md:max-w-2xl">
        {supervisorTabs.map(({ status, label }) => (
          <Link
            key={status}
            to={`/supervisor?tab=${status.toLowerCase()}`}
            className={cn(
              'min-w-0 rounded-2xl px-2 py-3 text-center ring-1 transition md:rounded-3xl md:p-4 md:text-left',
              status === 'PENDING' ? 'bg-sky-50 text-sky-800 ring-sky-200' : status === 'ASSIGNED' ? 'bg-purple-50 text-purple-800 ring-purple-200' : status === 'DONE' ? 'bg-emerald-50 text-emerald-800 ring-emerald-200' : status === 'FEEDBACK' ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-stone-100 text-stone-700 ring-stone-300',
              tab === status ? 'ring-2' : 'opacity-80 hover:opacity-100',
            )}
          >
            <div className="text-2xl font-extrabold tabular-nums md:text-3xl">{counts[status]}</div>
            <div className="break-words text-[11px] font-semibold leading-tight md:text-sm">{t(label)}</div>
          </Link>
        ))}
      </div>

      {overdue > 0 && (
        <Link
          to="/supervisor?tab=pending"
          className="mt-4 flex items-center gap-2 rounded-2xl bg-red-600 px-4 py-3 text-sm font-semibold text-white md:max-w-xl"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {overdue === 1
            ? t('1 request has waited over 3 hours. Assign a housekeeper before it closes unhandled.')
            : t('{n} requests have waited over 3 hours. Assign housekeepers before they close unhandled.', { n: String(overdue) })}
        </Link>
      )}
      <NotifyCard who="supervisor" className="mt-4 md:max-w-xl" />
      {all.data && <SlotUsage requests={all.data} />}

      {tab === 'FEEDBACK' ? (
        <FeedbackList />
      ) : (
        <>
        <div className="mt-8 flex items-end justify-between gap-4">
          <div>
            <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t(tab === 'PENDING' ? 'Created requests' : tab === 'ASSIGNED' ? 'Assigned requests' : tab === 'DONE' ? 'Completed requests' : 'Cancelled requests')}</h1>
            <p className="text-sm text-muted">
              {t(tab === 'PENDING' ? 'Oldest first. Call a housekeeper, then assign them here.' : tab === 'ASSIGNED' ? 'Waiting for the student to confirm.' : tab === 'DONE' ? 'Cleaned or closed. Newest first.' : 'Cancelled by the student, by you or automatically. Newest first.')}
            </p>
          </div>
          <button
            onClick={() => refetch()}
            className="flex shrink-0 items-center gap-1.5 rounded-full px-3 py-2 text-xs font-semibold text-muted hover:bg-white"
            aria-label={t('Refresh')}
          >
            <RefreshCw className={cn('size-3.5', isFetching && 'animate-spin')} aria-hidden />
            <span className="hidden sm:inline">{t('Updated {time}', { time: waitingLabel(new Date(dataUpdatedAt || now).toISOString(), now) })}</span>
          </button>
        </div>

        {isLoading ? (
          <Spinner />
        ) : data && data.length > 0 ? (
          groups.map((g) => (
            <section key={g.title}>
              {g.title && <h2 className="mt-6 text-sm font-bold text-muted">{t(g.title)}</h2>}
              <ul className={g.title ? 'mt-2.5 space-y-2.5' : 'mt-5 space-y-2.5'}>
                <AnimatePresence initial={false}>
                  {g.items.map((r) => (
                    <Row key={r.id} r={r} now={now} />
                  ))}
                </AnimatePresence>
              </ul>
            </section>
          ))
        ) : (
          <div className="mt-6 rounded-3xl bg-white p-10 text-center ring-1 ring-line">
            <StatusPill status={tab} />
            <h2 className="mt-3 text-lg font-bold">{t(empty[tab].title)}</h2>
            <p className="mt-1 text-sm text-muted">{t(empty[tab].body)}</p>
          </div>
        )}
        </>
      )}
    </Page>
  )
}
