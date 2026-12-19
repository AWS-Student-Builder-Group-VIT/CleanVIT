import { AlertTriangle, ArrowLeftRight, BarChart3, LogOut, MessageCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useAuth, useStaff } from '@/lib/auth'
import { BlockPicker } from '@/components/BlockPicker'
import { areasLabel, t } from '@/lib/i18n'
import { LanguagePicker } from '@/components/LanguagePicker'
import { useApprovalCount, useBlockRequests, useBlocks, useNow, useStaffBlock } from '@/lib/queries'
import { isOpen, tabOf, type CleaningRequest, type TabStatus } from '@/lib/types'
import { cn, formatDay, formatRange, formatTime, localDate, minutesSince, waitingLabel } from '@/lib/utils'
import { supervisorTabs, useSupervisorTab, useSwitchBlock } from '@/components/layouts'
import { AutoCloseNote, FreeTimeBadge } from '@/components/FreeTime'
import { NotifyCard } from '@/components/NotifyCard'
import { AssignSheet } from '@/components/AssignSheet'
import { Stars } from '@/components/RatingPicker'
import { Button, Logo, Page, Spinner, StatusPill } from '@/components/ui'

const empty: Record<TabStatus, { title: string; body: string }> = {
  PENDING: { title: 'All caught up', body: 'New requests from your block appear here straight away.' },
  ASSIGNED: { title: 'Nothing in progress', body: 'Requests move here after you mark them assigned.' },
  DONE: { title: 'No closed requests yet', body: 'Requests land here once the student confirms, cancels, or you mark one as not cleaned.' },
}

function Row({ r, now, base, blockLabel }: { r: CleaningRequest; now: number; base: string; blockLabel?: string }) {
  const [assigning, setAssigning] = useState(false)
  const late = r.status === 'PENDING' && minutesSince(r.createdAt, now) >= 30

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
      <Link to={`${base}/requests/${r.id}`} className="block min-w-0">
        <div className="flex items-start gap-3">
          <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-ink text-brand-500">
            <span className="text-center leading-tight">
              {blockLabel && <span className="block text-[10px] font-bold uppercase opacity-70">{blockLabel}</span>}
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
              {r.rating && <Stars rating={r.rating} />}
              {r.feedbackCount > 0 && (
                <span className="flex items-center gap-1 text-xs font-semibold">
                  <MessageCircle className="size-3.5" aria-hidden />
                  {r.feedbackCount}
                </span>
              )}
            </div>
          </div>
        </div>
        {(r.note || r.closeReason) && (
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
            {t('Assign housekeeper')}
          </Button>
          <AssignSheet request={assigning ? r : null} onClose={() => setAssigning(false)} />
        </>
      )}
    </motion.li>
  )
}

/** Same grouping as the server: floors 0-1, then threes (2-4, 5-7, ...). Each group has 5 places per slot. */
function floorGroup(floor: number) {
  if (floor <= 1) return { key: 0, label: t('Floors {range}', { range: '0-1' }) }
  const min = 2 + Math.floor((floor - 2) / 3) * 3
  return { key: min, label: t('Floors {range}', { range: `${min}-${min + 2}` }) }
}
const SLOT_CAPACITY = 5
const USES_A_PLACE = new Set(['PENDING', 'ASSIGNED', 'CLEANING_PENDING', 'DONE', 'REPORTED_UNCLEANED', 'UNCONFIRMED'])

/** Today's booked slots per floor group, so a full slot is obvious at a glance. */
function SlotUsage({ requests }: { requests: CleaningRequest[] }) {
  const today = localDate()
  const rows = new Map<string, { time: string; group: string; used: number }>()
  for (const r of requests) {
    if (!r.slotStart || !r.slotDate || r.slotDate.slice(0, 10) !== today || !USES_A_PLACE.has(r.status)) continue
    const g = floorGroup(r.floor ?? 1)
    const key = `${r.slotStart}|${g.key}`
    const row = rows.get(key) ?? { time: formatRange(r.slotStart, r.slotEnd ?? r.slotStart), group: g.label, used: 0 }
    row.used++
    rows.set(key, row)
  }
  const list = [...rows.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([, v]) => v)
  if (list.length === 0) return null
  return (
    <section className="mt-4 rounded-3xl bg-white p-4 ring-1 ring-line md:max-w-xl">
      <h2 className="mb-3 font-bold">{t("Today's slots")}</h2>
      <ul className="space-y-3">
        {list.map((row) => {
          const pct = Math.min(100, (row.used / SLOT_CAPACITY) * 100)
          const full = row.used >= SLOT_CAPACITY
          return (
            <li key={`${row.time}${row.group}`}>
              <div className="flex justify-between gap-2 text-sm">
                <span className="truncate">
                  <span className="font-semibold">{row.time}</span> <span className="text-muted">· {row.group}</span>
                </span>
                <span className={cn('shrink-0 font-semibold tabular-nums', full ? 'text-fuchsia-800' : 'text-muted')}>
                  {full ? t('{n}/{max} full', { n: row.used, max: SLOT_CAPACITY }) : `${row.used}/${SLOT_CAPACITY}`}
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
  const { user, isDirector, base } = useStaff()
  const approvals = useApprovalCount()
  const pickedBlock = useStaffBlock()
  const blocks = useBlocks().data ?? []
  // On "All blocks" each row says which block it is from.
  const blockOf = (r: CleaningRequest) => (isDirector && !pickedBlock ? (blocks.find((b) => b.id === r.blockId)?.id ?? '') : undefined)
  const { signOut } = useAuth()
  const switchBlock = useSwitchBlock()
  const tab = useSupervisorTab()
  const counts = useOutletContext<Record<TabStatus, number>>()
  const all = useBlockRequests()
  const { isLoading, isFetching, refetch, dataUpdatedAt } = all
  const data = all.data?.filter((r) => tabOf(r.status) === tab)
  const now = useNow()
  // Requests waiting long enough that the supervisor also got a reminder.
  const overdue = all.data?.filter((r) => r.status === 'PENDING' && minutesSince(r.createdAt, now) >= 180).length ?? 0

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      {/* Phone header (the Director's menu already has one) */}
      {!isDirector && (
      <header className="-mx-5 flex items-center justify-between gap-2 rounded-b-3xl bg-ink px-5 pb-5 pt-6 text-white md:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo className="size-9 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium truncate text-white/60">{t(isDirector ? 'MH Director' : 'Supervisor')}</div>
            <div className="truncate font-bold leading-tight">{isDirector ? t('All hostels') : user.name.replace(' supervisor', '')}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!isDirector && <button onClick={switchBlock} className="flex h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-white/10 px-4 text-sm font-semibold text-white ring-1 ring-white/15">
            <ArrowLeftRight className="size-4" aria-hidden />
            {t('Switch block')}
          </button>}
          <button onClick={signOut} aria-label={t('Sign out')} className="grid size-11 place-items-center rounded-full bg-white/10 text-white/80 ring-1 ring-white/15">
            <LogOut className="size-5" />
          </button>
        </div>
      </header>
      )}
      {!isDirector && (
        <div className="mt-4 flex flex-wrap items-center justify-between gap-2 md:hidden">
          <LanguagePicker />
          <div className="flex shrink-0 gap-2">
            <Link to="/supervisor/approvals" className="relative flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-semibold text-ink ring-1 ring-line">
              <ShieldCheck className="size-4" aria-hidden />
              {t('Approvals')}
              {approvals > 0 && <span className="min-w-5 rounded-full bg-red-500 px-1.5 text-center text-xs text-white tabular-nums">{approvals}</span>}
            </Link>
            <Link to="/supervisor/stats" className="flex h-10 shrink-0 items-center gap-1.5 rounded-full bg-white px-3.5 text-sm font-semibold text-ink ring-1 ring-line">
              <BarChart3 className="size-4" aria-hidden />
              {t('Stats')}
            </Link>
          </div>
        </div>
      )}
      {isDirector && <BlockPicker className="mt-4 md:mt-10" />}

      <div className={cn('mt-6 grid grid-cols-3 gap-2 md:max-w-xl', isDirector ? 'md:mt-6' : 'md:mt-10')}>
        {supervisorTabs.map(({ status, label }) => (
          <Link
            key={status}
            to={`${base === '/admin' ? '/admin/requests' : base}?tab=${status.toLowerCase()}`}
            className={cn(
              'rounded-3xl p-3 ring-1 transition md:p-4',
              status === 'PENDING' ? 'bg-sky-50 text-sky-800 ring-sky-200' : status === 'ASSIGNED' ? 'bg-purple-50 text-purple-800 ring-purple-200' : 'bg-emerald-50 text-emerald-800 ring-emerald-200',
              tab === status ? 'ring-2' : 'opacity-80 hover:opacity-100',
            )}
          >
            <div className="text-2xl font-extrabold tabular-nums md:text-3xl">{counts[status]}</div>
            <div className="truncate text-xs font-semibold md:text-sm">{t(label)}</div>
          </Link>
        ))}
      </div>

      {overdue > 0 && (
        <Link
          to={`${base === '/admin' ? '/admin/requests' : base}?tab=pending`}
          className="mt-4 flex items-center gap-2 rounded-2xl bg-red-600 px-4 py-3 text-sm font-semibold text-white md:max-w-xl"
        >
          <AlertTriangle className="size-4 shrink-0" aria-hidden />
          {overdue === 1
            ? t('1 request has waited over 3 hours. Assign a housekeeper before it closes unhandled.')
            : t('{n} requests have waited over 3 hours. Assign housekeepers before they close unhandled.', { n: String(overdue) })}
        </Link>
      )}
      {!isDirector && <NotifyCard who="supervisor" className="mt-4 md:max-w-xl" />}
      {(!isDirector || pickedBlock) && all.data && <SlotUsage requests={all.data} />}

      <div className="mt-8 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t(tab === 'PENDING' ? 'Pending requests' : tab === 'ASSIGNED' ? 'Assigned requests' : 'Closed requests')}</h1>
          <p className="text-sm text-muted">
            {t(tab === 'PENDING' ? 'Oldest first. Call a housekeeper, then assign them here.' : tab === 'ASSIGNED' ? 'Waiting for the student to confirm.' : 'Cleaned, cancelled or closed. Newest first.')}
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
        <ul className="mt-5 space-y-2.5">
          <AnimatePresence initial={false}>
            {data.map((r) => (
              <Row key={r.id} r={r} now={now} base={base} blockLabel={blockOf(r)} />
            ))}
          </AnimatePresence>
        </ul>
      ) : (
        <div className="mt-6 rounded-3xl bg-white p-10 text-center ring-1 ring-line">
          <StatusPill status={tab} />
          <h2 className="mt-3 text-lg font-bold">{t(empty[tab].title)}</h2>
          <p className="mt-1 text-sm text-muted">{t(empty[tab].body)}</p>
        </div>
      )}
    </Page>
  )
}
