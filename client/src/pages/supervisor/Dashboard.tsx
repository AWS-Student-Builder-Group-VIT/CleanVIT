import { AlertTriangle, ArrowLeftRight, BarChart3, ChevronRight, LogOut, MessageCircle, RefreshCw, ShieldCheck } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useAuth, useStaff } from '@/lib/auth'
import { BlockPicker } from '@/components/BlockPicker'
import { areasLabel, t } from '@/lib/i18n'
import { LanguagePicker } from '@/components/LanguagePicker'
import { useApprovalCount, useBlockRequests, useBlocks, useNow, useStaffBlock } from '@/lib/queries'
import { isOpen, tabOf, type CleaningRequest, type TabStatus } from '@/lib/types'
import { cn, formatDay, formatTime, minutesSince, waitingLabel } from '@/lib/utils'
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
        'flex flex-wrap items-center gap-x-4 gap-y-3 rounded-3xl bg-white p-4 ring-1 ring-line xl:flex-nowrap',
        r.status === 'PENDING' && 'border-l-[5px] border-red-500',
        late && 'bg-red-50/60',
      )}
    >
      <Link to={`${base}/requests/${r.id}`} className="flex min-w-0 flex-1 items-center gap-4">
        <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-coral-50 text-coral-800">
          <span className="text-center leading-tight">
            {blockLabel && <span className="block text-[11px] font-bold uppercase opacity-70">{blockLabel}</span>}
            <span className="text-lg font-extrabold">{r.roomNo}</span>
          </span>
        </div>
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <span className="truncate font-bold">{r.studentName ?? t('Room {room}', { room: r.roomNo })}</span>
            {!isOpen(r.status) && r.status !== 'DONE' && <StatusPill status={r.status} />}
            {r.rating && <Stars rating={r.rating} />}
            {r.feedbackCount > 0 && (
              <span className="flex items-center gap-1 text-xs font-semibold text-muted">
                <MessageCircle className="size-3.5" aria-hidden />
                {r.feedbackCount}
              </span>
            )}
          </div>
          {/* What to clean (and which wing's washroom) always shows in full; the note may be cut. */}
          <p className="text-sm font-semibold text-ink/80">{areasLabel(r.areas) || t('Cleaning')}</p>
          {(r.note || r.closeReason) && (
            <p className="truncate text-sm text-muted">
              {r.note && `"${r.note}"`}
              {r.note && r.closeReason && ' · '}
              {r.closeReason && t(r.closeReason)}
            </p>
          )}
          {isOpen(r.status) && <FreeTimeBadge request={r} className="mt-1.5" />}
          <AutoCloseNote request={r} who="supervisor" className="mt-1.5" />
        </div>
      </Link>
      <div className="whitespace-nowrap text-right text-sm">
        {r.status === 'PENDING' && (
          <span className={cn('font-semibold tabular-nums', late ? 'text-red-600' : 'text-muted')}>{t('waiting {time}', { time: waitingLabel(r.createdAt, now) })}</span>
        )}
        {r.status === 'ASSIGNED' && (
          <span className="text-muted">
            {t('assigned {time}', { time: formatTime(r.assignedAt) })}
            {r.workerName && ` · ${r.workerName}${r.workerEmpId ? ` (${r.workerEmpId})` : ''}`}
          </span>
        )}
        {!isOpen(r.status) && r.doneAt && (
          <span className="text-muted">
            {formatDay(r.doneAt!)} · {formatTime(r.doneAt)}
          </span>
        )}
      </div>
      {r.status === 'PENDING' ? (
        <>
          <Button size="sm" className="h-10 w-full xl:w-auto" onClick={() => setAssigning(true)}>
            {t('Mark assigned')}
          </Button>
          <AssignSheet request={assigning ? r : null} onClose={() => setAssigning(false)} />
        </>
      ) : (
        <Link to={`${base}/requests/${r.id}`} aria-label={t('Open request {id}', { id: r.id })} className="hidden text-muted xl:block">
          <ChevronRight className="size-5" />
        </Link>
      )}
    </motion.li>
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
      <header className="flex items-center justify-between gap-2 pt-6 md:hidden">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo className="size-9 shrink-0" />
          <div className="min-w-0">
            <div className="text-xs font-medium truncate text-muted">{t(isDirector ? 'MH Director' : 'Supervisor')}</div>
            <div className="truncate font-bold leading-tight">{isDirector ? t('All hostels') : user.name.replace(' supervisor', '')}</div>
          </div>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {!isDirector && <button onClick={switchBlock} className="flex h-11 items-center gap-1.5 whitespace-nowrap rounded-full bg-white px-4 text-sm font-semibold text-ink ring-1 ring-line">
            <ArrowLeftRight className="size-4" aria-hidden />
            {t('Switch block')}
          </button>}
          <button onClick={signOut} aria-label={t('Sign out')} className="grid size-11 place-items-center rounded-full bg-white text-muted ring-1 ring-line">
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
              status === 'PENDING' ? 'bg-red-50 text-red-700 ring-red-200' : status === 'ASSIGNED' ? 'bg-amber-50 text-amber-800 ring-amber-200' : 'bg-emerald-50 text-emerald-700 ring-emerald-200',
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

      <div className="mt-8 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t(tab === 'PENDING' ? 'Pending requests' : tab === 'ASSIGNED' ? 'Assigned requests' : 'Closed requests')}</h1>
          <p className="text-sm text-muted">
            {t(tab === 'PENDING' ? 'Oldest first. Call a housekeeper, then mark it assigned.' : tab === 'ASSIGNED' ? 'Waiting for the student to confirm.' : 'Cleaned, cancelled or closed. Newest first.')}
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
