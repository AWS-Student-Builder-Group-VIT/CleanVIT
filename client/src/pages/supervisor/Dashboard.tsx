import { AlertTriangle, ArrowLeftRight, Check, ListChecks, LogOut, MessageCircle, RefreshCw, Search, X } from 'lucide-react'
import { AnimatePresence, motion } from 'motion/react'
import { useDeferredValue, useState } from 'react'
import { Link, useOutletContext } from 'react-router-dom'
import { useAuth, useSupervisor } from '@/lib/auth'
import { useDirectorBlock } from '@/lib/directorBlock'
import { areasLabel, t } from '@/lib/i18n'
import { useBlockRequests, useMoreRequests, useNow, useSupervisorFeedback } from '@/lib/queries'
import { isCleaned, isOpen, tabOf, type CleaningRequest, type TabStatus } from '@/lib/types'
import { cn, formatDay, formatTime, minutesSince, waitingLabel } from '@/lib/utils'
import { supervisorTabs, useSupervisorTab, useSwitchBlock, type SupervisorTab } from '@/components/layouts'
import { AutoCloseNote, FreeTimeBadge } from '@/components/FreeTime'
import { LanguagePicker } from '@/components/LanguagePicker'
import { NotifyCard } from '@/components/NotifyCard'
import { NotifySwitch } from '@/components/NotifySwitch'
import { AssignSheet } from '@/components/AssignSheet'
import { ChangePassword } from '@/components/ChangePassword'
import { RequestTags } from '@/components/RequestTags'
import { TodayPlan } from '@/components/TodayPlan'
import { slotEnded } from '@/lib/slots'
import { Button, Chip, ErrorNote, Input, Logo, Page, Spinner, StatusPill } from '@/components/ui'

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

interface RowProps {
  r: CleaningRequest
  now: number
  /** Shown when the list mixes blocks. */
  block: string | null
  /** Shown when the list mixes statuses. */
  showStatus?: boolean
  onAssign: (r: CleaningRequest) => void
  /** Set while picking several rooms. */
  pick?: { on: boolean; disabled: boolean; toggle: () => void }
}

function Row({ r, now, block, showStatus, onAssign, pick }: RowProps) {
  const late = r.status === 'PENDING' && minutesSince(r.createdAt, now) >= 30

  return (
    <motion.li
      layout
      initial={{ opacity: 0, y: 10 }}
      animate={{ opacity: 1, y: 0 }}
      exit={{ opacity: 0, x: 40, transition: { duration: 0.2 } }}
      className={cn(
        'relative rounded-3xl bg-white p-4 shadow-[0_1px_2px_rgba(35,26,22,.04),0_4px_16px_rgba(35,26,22,.05)] ring-1 ring-line',
        late && 'ring-fuchsia-300',
        pick && 'pb-12',
        pick?.on && 'bg-brand-50 ring-2 ring-brand-500',
        pick?.disabled && 'opacity-50',
      )}
    >
      {pick && (
        <button type="button" role="checkbox" aria-checked={pick.on} disabled={pick.disabled} aria-label={t('Room {room}', { room: r.roomNo })} onClick={pick.toggle} className="absolute inset-0 z-10 flex items-end justify-end rounded-3xl p-3">
          <span className={cn('grid size-7 place-items-center rounded-full ring-2', pick.on ? 'bg-brand-500 text-on-brand ring-brand-500' : 'bg-white ring-line')}>{pick.on && <Check className="size-4" aria-hidden />}</span>
        </button>
      )}
      <Link to={`/supervisor/requests/${r.id}`} className="block min-w-0" tabIndex={pick ? -1 : undefined}>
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
              {(!isOpen(r.status) || (showStatus && r.status !== 'PENDING')) && <StatusPill status={r.status} className="shrink-0" />}
            </div>
            <div className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-1 text-sm text-muted">
              <span className="min-w-0 break-words">{[block, r.studentName ?? t('Room {room}', { room: r.roomNo })].filter(Boolean).join(' · ')}</span>
              {r.feedbackCount > 0 && (
                <span className="flex items-center gap-1 text-xs font-semibold">
                  <MessageCircle className="size-3.5" aria-hidden />
                  {r.feedbackCount}
                </span>
              )}
            </div>
          </div>
        </div>
        <RequestTags request={r} className="mt-2" />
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
      {!pick && r.status === 'PENDING' && (
        <Button size="sm" className="mt-3 h-11 w-full md:w-auto md:px-8" onClick={() => onAssign(r)}>
          {slotEnded(r, now) ? t('Ask student to request again') : t('Assign housekeeper')}
        </Button>
      )}
      {!pick && tabOf(r.status) === 'ASSIGNED' && (
        <Button size="sm" variant="secondary" className="mt-3 h-11 w-full md:w-auto md:px-8" onClick={() => onAssign(r)}>
          {t('Change housekeeper')}
        </Button>
      )}
    </motion.li>
  )
}

const MAX_AT_ONCE = 20

export default function Dashboard() {
  const { user } = useSupervisor()
  const { signOut } = useAuth()
  const { canSwitch, currentName, switchBlock } = useSwitchBlock()
  const [pickedBlock] = useDirectorBlock()
  const tab = useSupervisorTab()
  const counts = useOutletContext<Record<SupervisorTab, number>>()
  const all = useBlockRequests()
  const { isLoading, isFetching, refetch, dataUpdatedAt } = all
  const now = useNow()

  // The main list is the latest 100. Older ones, and a room's whole history, come a page at a time.
  const [text, setText] = useState('')
  const room = useDeferredValue(text.trim())
  const [wantOlder, setWantOlder] = useState(false)
  const older = useMoreRequests({ from: 2, enabled: wantOlder })
  const found = useMoreRequests({ from: 1, room, enabled: room.length > 0 })
  const merged = [...new Map([...(older.data?.pages.flatMap((p) => p.items) ?? []), ...(all.data ?? [])].map((r) => [r.id, r])).values()]
  const more = room ? found.hasNextPage : wantOlder ? older.hasNextPage : (all.data?.length ?? 0) >= 100
  const loadingMore = room ? found.isFetchingNextPage : older.isFetchingNextPage || older.isLoading
  const loadMore = async () => {
    if (room) return void found.fetchNextPage()
    if (!wantOlder) return setWantOlder(true)
    // A page can hold nothing for this tab, so look a little further before giving up.
    const before = older.data?.pages.length ?? 0
    for (let i = 0; i < 5; i++) {
      const got = await older.fetchNextPage()
      const fresh = got.data?.pages.slice(before).flatMap((p) => p.items) ?? []
      if (!got.hasNextPage || got.isError || fresh.some((r) => tabOf(r.status) === tab)) return
    }
  }

  const byTab = (a: CleaningRequest, b: CleaningRequest) => (tab === 'PENDING' ? a.createdAt.localeCompare(b.createdAt) : b.createdAt.localeCompare(a.createdAt))
  const data = room ? found.data?.pages.flatMap((p) => p.items) : all.data && merged.filter((r) => tabOf(r.status) === tab).sort(byTab)

  // Several rooms at once: only waiting ones, all of one block, while their slot is still ahead.
  const [picking, setPicking] = useState(false)
  const [pickedIds, setPickedIds] = useState<string[]>([])
  const [assigning, setAssigning] = useState<CleaningRequest[] | null>(null)
  const canPick = !room && tab === 'PENDING'
  const pickable = (r: CleaningRequest) => r.status === 'PENDING' && !slotEnded(r, now)
  const picked = canPick && picking ? (data ?? []).filter((r) => pickedIds.includes(r.id) && pickable(r)) : []
  const stopPicking = () => {
    setPicking(false)
    setPickedIds([])
  }
  const pickOf = (r: CleaningRequest) => {
    if (!canPick || !picking) return undefined
    const on = picked.some((p) => p.id === r.id)
    return {
      on,
      disabled: !on && (!pickable(r) || picked.length >= MAX_AT_ONCE || (picked.length > 0 && picked[0]!.blockId !== r.blockId)),
      toggle: () => setPickedIds(on ? pickedIds.filter((id) => id !== r.id) : [...picked.map((p) => p.id), r.id]),
    }
  }
  // Room numbers repeat between blocks, so say which one when the list has both.
  const mixed = (user.blocks?.length ?? 0) > 1 && !pickedBlock
  const blockName = (id: string) => (mixed ? (user.blocks?.find((b) => b.id === id)?.name ?? null) : null)
  const groups =
    tab === 'DONE' && !room
      ? [
          { title: 'Cleaned', items: data?.filter((r) => isCleaned(r.status)) ?? [] },
          { title: 'Not cleaned', items: data?.filter((r) => !isCleaned(r.status)) ?? [] },
        ].filter((g) => g.items.length > 0)
      : [{ title: '', items: data ?? [] }]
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
      <div className="mt-3 rounded-2xl bg-white px-4 py-1 ring-1 ring-line md:hidden">
        <NotifySwitch />
        <ChangePassword />
      </div>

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
      <TodayPlan now={now} blockName={blockName} onAssign={(r) => setAssigning([r])} />

      {tab === 'FEEDBACK' ? (
        <FeedbackList />
      ) : (
        <>
      <div className="relative mt-8 md:max-w-md">
        <Search className="pointer-events-none absolute left-4 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
        <Input className="px-11" inputMode="search" maxLength={20} value={text} onChange={(e) => (stopPicking(), setText(e.target.value))} placeholder={t('Search by room number')} aria-label={t('Search by room number')} />
        {text && (
          <button type="button" aria-label={t('Clear search')} onClick={() => setText('')} className="absolute right-0 top-0 grid h-full w-12 place-items-center text-muted">
            <X className="size-4" aria-hidden />
          </button>
        )}
      </div>

      <div className="mt-5 flex items-end justify-between gap-4">
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{room ? t('Room {room}', { room }) : t(tab === 'PENDING' ? 'Created requests' : tab === 'ASSIGNED' ? 'Assigned requests' : tab === 'DONE' ? 'Completed requests' : 'Cancelled requests')}</h1>
          <p className="text-sm text-muted">
            {room ? (found.data ? t('{n} requests found', { n: found.data.pages[0]!.total }) : t('Searching…')) : t(tab === 'PENDING' ? 'Oldest first. Call a housekeeper, then assign them here.' : tab === 'ASSIGNED' ? 'Waiting for the student to confirm.' : tab === 'DONE' ? 'Cleaned or closed. Newest first.' : 'Cancelled by the student, by you or automatically. Newest first.')}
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

      {canPick && (data?.filter(pickable).length ?? 0) > 1 && !picking && (
        <Button size="sm" variant="secondary" className="mt-4 h-11 px-5" onClick={() => setPicking(true)}>
          <ListChecks className="size-4" aria-hidden />
          {t('Assign several rooms')}
        </Button>
      )}
      {canPick && picking && <p className="mt-4 text-sm font-semibold text-muted">{t('Tap the rooms one person will clean. Up to {n}, from one block.', { n: MAX_AT_ONCE })}</p>}

      {(room ? found.isLoading : isLoading) ? (
        <Spinner />
      ) : (room ? found.error : all.error) && !data ? (
        <div className="mt-5"><ErrorNote message={(room ? found.error : all.error)!.message} /></div>
      ) : data && data.length > 0 ? (
        groups.map((g) => (
          <section key={g.title}>
            {g.title && <h2 className="mt-6 text-sm font-bold text-muted">{t(g.title)}</h2>}
            <ul className={g.title ? 'mt-2.5 space-y-2.5' : 'mt-5 space-y-2.5'}>
              <AnimatePresence initial={false}>
                {g.items.map((r) => (
                  <Row key={r.id} r={r} now={now} block={blockName(r.blockId)} showStatus={!!room} onAssign={(x) => setAssigning([x])} pick={pickOf(r)} />
                ))}
              </AnimatePresence>
            </ul>
          </section>
        ))
      ) : room ? (
        <p className="mt-6 rounded-3xl bg-white p-8 text-center text-muted ring-1 ring-line">{t('No requests for this room.')}</p>
      ) : (
        <div className="mt-6 rounded-3xl bg-white p-10 text-center ring-1 ring-line">
          <StatusPill status={tab} />
          <h2 className="mt-3 text-lg font-bold">{t(empty[tab].title)}</h2>
          <p className="mt-1 text-sm text-muted">{t(empty[tab].body)}</p>
        </div>
      )}
      {more && !(room ? found.isLoading : isLoading) && (
        <Button size="lg" variant="secondary" className="mt-4" loading={loadingMore} onClick={() => void loadMore()}>
          {t(room ? 'Load more' : 'Load older requests')}
        </Button>
      )}
        </>
      )}

      {canPick && picking && (
        <div className="sticky bottom-0 z-20 -mx-5 mt-5 grid grid-cols-[1fr_2fr] gap-2 border-t border-line bg-white px-5 pb-[calc(1rem+env(safe-area-inset-bottom))] pt-4 md:mx-0 md:rounded-3xl md:border md:pb-4">
          <Button size="lg" variant="secondary" onClick={stopPicking}>{t('Cancel')}</Button>
          <Button size="lg" disabled={picked.length === 0} onClick={() => setAssigning(picked)}>
            {picked.length === 0 ? t('Pick rooms') : t(picked.length === 1 ? 'Assign 1 room' : 'Assign {n} rooms', { n: picked.length })}
          </Button>
        </div>
      )}
      <AssignSheet requests={assigning} onClose={() => setAssigning(null)} onDone={stopPicking} />
    </Page>
  )
}
