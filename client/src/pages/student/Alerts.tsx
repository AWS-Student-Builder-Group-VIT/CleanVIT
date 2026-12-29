import { AlertTriangle, Bell, CalendarClock, CheckCheck, CheckCircle2, ChevronRight, DoorOpen, MessageCircle, UserCheck, UserRound, XCircle, type LucideIcon } from 'lucide-react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useStudentAlerts } from '@/lib/alerts'
import { t } from '@/lib/i18n'
import { useDayCheck } from '@/lib/queries'
import type { AlertKind, CleaningRequest, StudentAlert } from '@/lib/types'
import { cn, formatClock, formatDay, formatFreeTime, formatTime } from '@/lib/utils'
import { NotifyCard } from '@/components/NotifyCard'
import { Button, Card, ErrorNote, Page, Spinner } from '@/components/ui'

const LOOK: Record<AlertKind, { icon: LucideIcon; title: string; body?: string; tone?: 'good' | 'bad' }> = {
  assigned: { icon: UserCheck, title: 'Housekeeper assigned', body: 'Please be in your room at your slot time.' },
  reassigned: { icon: UserCheck, title: 'Your housekeeper changed', body: 'Someone else will come. Your slot is the same.' },
  moved: { icon: CalendarClock, title: 'Moved to your backup slot' },
  done: { icon: CheckCircle2, title: 'Marked as cleaned', body: 'Not cleaned? Open the request and report it.', tone: 'good' },
  cancelled: { icon: XCircle, title: 'Your supervisor cancelled this request', tone: 'bad' },
  missed: { icon: XCircle, title: 'Cancelled automatically', tone: 'bad' },
  'not-done': { icon: AlertTriangle, title: 'Could not be cleaned', tone: 'bad' },
  'auto-closed': { icon: CheckCircle2, title: 'Request closed by itself', body: "You didn't say if it was cleaned." },
  message: { icon: MessageCircle, title: 'New message from your supervisor' },
  'room-changed': { icon: DoorOpen, title: 'Your room was changed', body: 'See your new room in Profile.' },
  'details-changed': { icon: UserRound, title: 'Your details were updated', body: 'Check them in Profile.' },
}

function bodyOf(a: StudentAlert) {
  if (a.kind === 'moved' && a.slotDate && a.slotStart) return t('New time: {time}', { time: `${formatDay(`${a.slotDate}T00:00`)}, ${formatClock(a.slotStart)}` })
  if (a.kind === 'message') return a.text
  if (a.text) return t('Reason: {reason}', { reason: t(a.text) })
  const body = LOOK[a.kind]?.body
  return body ? t(body) : null
}

export default function Alerts() {
  const { list, alerts, questions, today, isNew, markRead, markAllRead, unread } = useStudentAlerts()
  // An app older than the server may not know a new kind yet.
  const shown = alerts.filter((a) => LOOK[a.kind])
  const groups = new Map<string, StudentAlert[]>()
  for (const a of shown) groups.set(formatDay(a.at), [...(groups.get(formatDay(a.at)) ?? []), a])
  const empty = shown.length + questions.length + today.length === 0

  return (
    <Page className="px-5 pt-safe">
      <header className="flex items-end justify-between gap-3 pb-4 pt-8">
        <h1 className="text-[28px] font-extrabold tracking-tight">{t('Alerts')}</h1>
        {unread > 0 && (
          <button onClick={markAllRead} className="flex min-h-11 items-center gap-1.5 text-sm font-semibold text-brand-700">
            <CheckCheck className="size-4 shrink-0" aria-hidden />
            {t('Mark all as read')}
          </button>
        )}
      </header>

      <div className="space-y-6">
        {questions.map((r) => (
          <Question key={r.id} r={r} />
        ))}
        {today.map((r) => (
          <Link key={r.id} to={`/student/requests/${r.id}`} className="flex items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-brand-200">
            <span className="grid size-10 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-700">
              <Bell className="size-5" aria-hidden />
            </span>
            <span className="min-w-0 flex-1 text-sm">
              <span className="block font-bold">{t('Your cleaning is at {time} today', { time: formatClock(r.slotStart!) })}</span>
              <span className="block text-muted">{t('Please be in your room.')}</span>
            </span>
            <ChevronRight className="size-5 shrink-0 text-muted" aria-hidden />
          </Link>
        ))}
        <NotifyCard who="student" />

        {list.isLoading ? (
          <Spinner />
        ) : list.error && !list.data ? (
          <ErrorNote message={list.error.message} />
        ) : empty ? (
          <div className="rounded-3xl bg-white p-8 text-center ring-1 ring-line">
            <h2 className="text-lg font-bold">{t('No alerts yet')}</h2>
            <p className="mt-1 text-sm text-muted">{t('Updates about your requests and your room will show up here.')}</p>
          </div>
        ) : (
          [...groups].map(([day, items]) => (
            <section key={day}>
              <h2 className="mb-2 px-1 text-xs font-semibold text-muted">{day}</h2>
              <ul className="space-y-2">
                {items.map((a) => (
                  <li key={a.id}>
                    <AlertRow a={a} fresh={isNew(a)} onOpen={() => markRead([a.id])} />
                  </li>
                ))}
              </ul>
            </section>
          ))
        )}
        {shown.length > 0 && <p className="text-center text-xs text-muted">{t('Alerts are kept for 30 days.')}</p>}
      </div>
    </Page>
  )
}

function Question({ r }: { r: CleaningRequest }) {
  const navigate = useNavigate()
  const dayCheck = useDayCheck()
  const backup = r.backupSlotDate && r.backupSlotStart && r.backupSlotEnd ? { date: r.backupSlotDate, from: r.backupSlotStart, to: r.backupSlotEnd } : null
  return (
    <Card className="space-y-3 bg-brand-50 ring-brand-200">
      <p className="text-lg font-extrabold">{t('Was your room cleaned today?')}</p>
      {backup && <p className="text-sm text-muted">{t('Your backup slot ({time}) is still kept for you.', { time: formatFreeTime(backup) })}</p>}
      <div className="grid grid-cols-2 gap-2">
        <Button
          size="lg"
          variant="success"
          loading={dayCheck.isPending}
          onClick={() =>
            dayCheck.mutate(
              { id: r.id, done: true },
              { onSuccess: () => toast.success(t('Great! Your backup slot has been let go.')), onError: (e) => toast.error(e.message) },
            )
          }
        >
          {t('Yes, cleaned')}
        </Button>
        <Button size="lg" variant="secondary" className="text-red-700" onClick={() => navigate(`/student/requests/${r.id}#not-cleaned`)}>
          {t('No')}
        </Button>
      </div>
    </Card>
  )
}

function AlertRow({ a, fresh, onOpen }: { a: StudentAlert; fresh: boolean; onOpen: () => void }) {
  const { icon: Icon, title, tone } = LOOK[a.kind]
  const body = bodyOf(a)
  return (
    <Link
      to={a.requestId ? `/student/requests/${a.requestId}` : '/student/profile'}
      onClick={onOpen}
      className={cn('flex gap-3 rounded-3xl p-4 ring-1', fresh ? 'bg-white ring-brand-200' : 'bg-white/60 ring-line')}
    >
      <span
        className={cn(
          'grid size-10 shrink-0 place-items-center rounded-2xl',
          tone === 'good' ? 'bg-emerald-50 text-emerald-700' : tone === 'bad' ? 'bg-red-50 text-red-700' : 'bg-brand-50 text-brand-700',
        )}
      >
        <Icon className="size-5" aria-hidden />
      </span>
      <span className="min-w-0 flex-1 text-sm">
        <span className={cn('block', fresh ? 'font-bold' : 'font-semibold')}>{t(title)}</span>
        {body && <span className="line-clamp-3 break-words text-muted">{body}</span>}
        <span className="mt-1 block text-xs text-muted">{formatTime(a.at)}</span>
      </span>
      {fresh && (
        <span className="mt-1.5 size-2.5 shrink-0 rounded-full bg-red-500">
          <span className="sr-only">{t('New')}</span>
        </span>
      )}
    </Link>
  )
}
