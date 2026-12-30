import { ChevronRight, MessageCircle, Plus, RotateCcw, Sparkles, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useStudent } from '@/lib/auth'
import { areasLabel, t } from '@/lib/i18n'
import { useBlocks, useConfirmRequest, useMyRequests, useNow, useRoomUsage } from '@/lib/queries'
import { isOpen, type CleaningRequest } from '@/lib/types'
import { SERVICES } from './services'
import { activeFreeTime, cn, firstName, formatDay, formatFreeTime, formatTime, greeting, shortId } from '@/lib/utils'
import { AutoCloseNote, BeInRoomNote } from '@/components/FreeTime'
import { NotifyCard } from '@/components/NotifyCard'
import { StatusTracker } from '@/components/StatusTracker'
import { Doodles, Housekeeper, ServiceArt } from '@/components/CleaningArt'
import { CleanNudge } from '@/components/CleanNudge'
import { RoomUsageBar } from '@/components/RoomUsage'
import { Button, Card, Page, Sheet, Spinner, StatusPill } from '@/components/ui'

export function blockName(blocks: { id: string; name: string }[] | undefined, id: string | null) {
  return blocks?.find((b) => b.id === id)?.name ?? (id && /^[A-Z0-9]{1,3}$/i.test(id) ? t('{block}-block', { block: id }) : '')
}

/** One line under the title that says something useful for this request. */
function rowDetail(r: CleaningRequest) {
  if (isOpen(r.status)) return formatFreeTime(activeFreeTime(r.freeTimes))
  if (r.status === 'DONE') return r.workerName ?? (r.doneAt ? `${formatTime(r.createdAt)} → ${formatTime(r.doneAt)}` : formatTime(r.createdAt))
  if (r.status === 'CANCELLED' && r.closeReason && (r.completedByRole === 'supervisor' || r.completedByRole === 'superadmin'))
    return t('Cancelled by your supervisor: {reason}', { reason: t(r.closeReason) })
  if (r.closeReason) return t(r.closeReason)
  if (r.status === 'CANCELLED') return t('Cancelled at {time}', { time: formatTime(r.doneAt) })
  return `${formatTime(r.createdAt)}${r.doneAt ? ` → ${formatTime(r.doneAt)}` : ''}`
}

export function RequestRow({ r }: { r: CleaningRequest }) {
  return (
    <Link to={`/student/requests/${r.id}`} className="flex items-center gap-3 rounded-3xl bg-white p-4 shadow-[0_1px_2px_rgba(35,26,22,.04),0_4px_16px_rgba(35,26,22,.05)] ring-1 ring-line transition hover:ring-brand-200">
      <div className="min-w-0 flex-1">
        <div className="flex items-baseline gap-2">
          <span className="truncate font-bold">
            {formatDay(r.createdAt)} · {areasLabel(r.areas) || t('Cleaning')}
          </span>
        </div>
        <p className="truncate text-sm text-muted">{rowDetail(r)}</p>
      </div>
      {r.feedbackCount > 0 && (
        <span className="flex items-center gap-1 text-xs font-semibold text-muted">
          <MessageCircle className="size-4" aria-hidden />
          {r.feedbackCount}
        </span>
      )}
      <StatusPill status={r.status} className="shrink-0" />
      <ChevronRight className="size-4 shrink-0 text-muted" aria-hidden />
    </Link>
  )
}

export default function Home() {
  const { user } = useStudent()
  const blocks = useBlocks()
  const { data, isLoading } = useMyRequests()
  const { data: roomUsage } = useRoomUsage()
  const confirm = useConfirmRequest()
  const navigate = useNavigate()
  const [asking, setAsking] = useState(false)
  const now = useNow()

  const active = data?.find((r) => isOpen(r.status))
  // Marked done by the supervisor while a backup slot is still kept: the student must answer.
  const needsCheck = data?.find((r) => !!r.backupSlotDate && !!r.doneCheckAt && r.status === 'DONE')
  const lastDone = !active && data?.[0]?.status === 'DONE' ? data[0] : undefined
  const justFinished = lastDone?.doneAt && now - new Date(lastDone.doneAt).getTime() < 60 * 60 * 1000
  const recent = (data ?? []).filter((r) => r.id !== active?.id).slice(0, 3)
  // Newest past request, to fill the form in one tap.
  const last = !active ? data?.find((r) => r.areas.length > 0) : undefined

  const doConfirm = () => {
    if (!active) return
    confirm.mutate(active.id, {
      onSuccess: () => {
        setAsking(false)
        toast.success(t('Room {room} marked clean', { room: user.roomNo ?? '' }))
      },
      onError: (e) => toast.error(e.message),
    })
  }

  return (
    <Page className="px-5 pt-safe">
      <header className="mb-5 flex items-center justify-between gap-3 pt-5">
        <div className="glass flex min-w-0 items-center gap-3 rounded-full py-1.5 pl-1.5 pr-5">
          <span aria-hidden className="grid size-11 shrink-0 place-items-center rounded-full bg-brand-500 text-lg font-extrabold text-on-brand">{firstName(user.name).charAt(0)}</span>
          <div className="min-w-0">
            <p className="text-xs font-medium text-muted">{greeting()}</p>
            <h1 className="truncate text-base font-extrabold leading-tight">{firstName(user.name)}</h1>
          </div>
        </div>
        <span className="glass shrink-0 rounded-full px-4 py-3 text-sm font-bold text-brand-700">
          {blockName(blocks.data, user.blockId)} · {user.roomNo}
        </span>
      </header>

      {user.profileStatus === 'PENDING_APPROVAL' && (
        <Card className="mb-4 bg-amber-50 ring-amber-200">
          <p className="font-bold text-amber-900">{t('Room waiting for approval')}</p>
          <p className="mt-1 text-sm text-amber-800">{t('The hostel office is checking that you live in room {room}. You can request cleaning once they approve it.', { room: user.roomNo ?? '' })}</p>
        </Card>
      )}

      {needsCheck && (
        <Link to={`/student/requests/${needsCheck.id}`} className="mb-4 block">
          <Card className="bg-brand-50 ring-brand-200">
            <p className="font-extrabold">{t('Was your room cleaned today?')}</p>
            <p className="mt-1 text-sm text-muted">{t('Tap to answer. Your backup slot is kept until you do.')}</p>
          </Card>
        </Link>
      )}

      <NotifyCard who="student" className="mb-4" />

      {isLoading ? (
        <Spinner />
      ) : active ? (
        <section className="space-y-3">
          <Link to={`/student/requests/${active.id}`} className="block">
            <StatusTracker request={active} />
          </Link>
          <BeInRoomNote request={active} compact />
          {active.status === 'ASSIGNED' && (
            <Button size="lg" className="h-14" onClick={() => setAsking(true)}>
              <Sparkles className="size-5" aria-hidden />
              {t('Mark cleaning done')}
            </Button>
          )}
          <div className="grid grid-cols-2 gap-3">
            <Button size="lg" variant="secondary" onClick={() => navigate(`/student/requests/${active.id}`)}>
              <MessageCircle className="size-4" aria-hidden />
              {t('Details')}
            </Button>
            {active.status === 'PENDING' ? (
              <Button size="lg" variant="secondary" className="text-red-700" onClick={() => navigate(`/student/requests/${active.id}#cancel`)}>
                <X className="size-4" aria-hidden />
                {t('Cancel')}
              </Button>
            ) : (
              <span />
            )}
          </div>
          <AutoCloseNote request={active} who="student" className="justify-center px-2 text-center" />
        </section>
      ) : (
        <motion.section initial={{ scale: 0.97, opacity: 0 }} animate={{ scale: 1, opacity: 1 }}>
          {/* What needs cleaning: each picture opens the booking page with that one picked. */}
          <h2 className="mb-3 text-[26px] font-extrabold leading-tight tracking-tight">{t('What needs cleaning?')}</h2>
          <div className="mb-5 grid grid-cols-4 gap-2.5">
            {SERVICES.map(({ label, tint }) => (
              <button key={label} type="button" onClick={() => navigate('/student/new', { state: { service: label } })} className="min-w-0 text-center">
                <span className={cn('glass grid aspect-square place-items-center rounded-3xl', tint)}>
                  <ServiceArt service={label} className="w-[78%]" />
                </span>
                <span className="mt-2 block break-words text-xs font-semibold leading-tight">{t(label)}</span>
              </button>
            ))}
          </div>

          <div className="relative isolate overflow-hidden rounded-[32px] bg-[linear-gradient(160deg,#ffe3b3,#ffd2b0_55%,#dfe6ff)] p-5 shadow-[0_10px_30px_rgba(110,60,20,.12)] ring-2 ring-white">
            <Doodles className="-z-10 opacity-[0.14] [mask-image:linear-gradient(#000_35%,transparent_50%)]" />
            <Housekeeper blob={false} className="mx-auto h-48 w-auto" />
            {justFinished ? (
              <>
                <p className="text-sm font-semibold text-brand-700">{t('All done')}</p>
                <h2 className="mt-1 text-xl font-extrabold leading-tight">{t('Room {room} is clean.', { room: user.roomNo ?? '' })}</h2>
                <p className="mt-1 text-sm text-ink/80">{t('Confirmed at {time}. Tell us how it went.', { time: formatTime(lastDone!.doneAt) })}</p>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-brand-700">{t('No open request')}</p>
                <h2 className="mt-1 text-xl font-extrabold leading-tight">{t('Room needs a clean?')}</h2>
                <p className="mt-1 text-sm text-ink/80">{t('Your block supervisor sees it straight away.')}</p>
              </>
            )}
            <Button size="lg" className="mt-5 h-14" onClick={() => navigate('/student/new')}>
              <Plus className="size-5" aria-hidden />
              {t('Request room cleaning')}
            </Button>
            {last && (
              <button
                type="button"
                onClick={() => navigate('/student/new', { state: { repeat: last } })}
                className="glass mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-full px-4 text-sm font-semibold text-ink"
              >
                <RotateCcw className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{t('Repeat last request')} · {areasLabel(last.areas)}</span>
              </button>
            )}
            {justFinished && (
              <Link to={`/student/requests/${lastDone!.id}`} className="mt-3 block text-center text-sm font-semibold text-brand-700 underline-offset-4 hover:underline">
                {t('Leave feedback')}
              </Link>
            )}
          </div>
        </motion.section>
      )}

      {roomUsage && (
        <Card className="mt-4">
          <RoomUsageBar usage={roomUsage} dashboard />
        </Card>
      )}

      {data && !active && user.profileStatus !== 'PENDING_APPROVAL' && (
        <div className="mt-4">
          <CleanNudge requests={data} />
        </div>
      )}

      {recent.length > 0 && (
        <section className="mt-8">
          <div className="mb-3 flex items-center justify-between">
            <h2 className="text-lg font-bold">{t('Recent')}</h2>
            <Link to="/student/history" className="text-sm font-semibold text-brand-700">
              {t('See all')}
            </Link>
          </div>
          <div className="space-y-2">
            {recent.map((r) => (
              <RequestRow key={r.id} r={r} />
            ))}
          </div>
        </section>
      )}

      <Sheet open={asking} onClose={() => setAsking(false)}>
        <h2 className="text-2xl font-extrabold">{t('Is your room clean?')}</h2>
        <p className="mt-2 text-muted">{t("Check it first. This closes request #{id} and tells your supervisor it's done.", { id: active ? shortId(active.id) : '' })}</p>
        <div className="mt-6 space-y-3">
          <Button size="lg" variant="success" className="h-14" loading={confirm.isPending} onClick={doConfirm}>
            {t("Yes, it's clean")}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => navigate(`/student/requests/${active?.id}#feedback`)}>
            {t('Not yet, tell the supervisor')}
          </Button>
        </div>
      </Sheet>
    </Page>
  )
}
