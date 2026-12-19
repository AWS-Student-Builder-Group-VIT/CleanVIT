import { ChevronRight, MessageCircle, Plus, RotateCcw, Sparkles, X } from 'lucide-react'
import { motion } from 'motion/react'
import { useState } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { useStudent } from '@/lib/auth'
import { areasLabel, t } from '@/lib/i18n'
import { useBlocks, useConfirmRequest, useMyRequests, useNow, useRoomUsage } from '@/lib/queries'
import { isOpen, type CleaningRequest } from '@/lib/types'
import { activeFreeTime, cn, firstName, formatDay, formatFreeTime, formatTime, greeting, shortId } from '@/lib/utils'
import { AutoCloseNote, BeInRoomNote } from '@/components/FreeTime'
import { NotifyCard } from '@/components/NotifyCard'
import { RatingPicker } from '@/components/RatingPicker'
import type { RatingInput } from '@/lib/types'
import { StatusTracker } from '@/components/StatusTracker'
import { RoomUsageBar } from '@/components/RoomUsage'
import { Button, Card, Page, Sheet, Spinner, StatusPill } from '@/components/ui'

export function blockName(blocks: { id: string; name: string }[] | undefined, id: string | null) {
  return blocks?.find((b) => b.id === id)?.name ?? (id && /^[A-Z0-9]{1,3}$/i.test(id) ? t('{block}-block', { block: id }) : '')
}

/** One line under the title that says something useful for this request. */
function rowDetail(r: CleaningRequest) {
  if (isOpen(r.status)) return formatFreeTime(activeFreeTime(r.freeTimes))
  if (r.status === 'DONE') return [r.workerName, r.rating ? '★'.repeat(r.rating) + '☆'.repeat(5 - r.rating) : t('Not rated yet')].filter(Boolean).join(' · ')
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
        <p className={cn('truncate text-sm', r.status === 'DONE' && r.rating ? 'text-brand-700' : 'text-muted')}>{rowDetail(r)}</p>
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
  const [rating, setRating] = useState<RatingInput | null>(null)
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
    confirm.mutate({ id: active.id, rating: rating ?? undefined }, {
      onSuccess: () => {
        setAsking(false)
        setRating(null)
        toast.success(t('Room {room} marked clean', { room: user.roomNo ?? '' }))
      },
      onError: (e) => toast.error(e.message),
    })
  }

  return (
    <Page className="px-5 pt-safe">
      <header className="-mx-5 mb-5 flex items-center justify-between rounded-b-3xl bg-ink px-5 pb-6 pt-8 text-white">
        <div>
          <p className="text-sm font-medium text-white/60">{greeting()}</p>
          <h1 className="text-[28px] font-extrabold leading-tight tracking-tight">{firstName(user.name)}</h1>
        </div>
        <span className="rounded-full bg-brand-500 px-3.5 py-2 text-sm font-bold text-white">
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

      {roomUsage && (
        <Card className="mb-4">
          <RoomUsageBar usage={roomUsage} />
        </Card>
      )}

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
            {active.status === 'PENDING' || active.status === 'ASSIGNED' ? (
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
          <Card className="relative overflow-hidden bg-brand-500 p-6 text-white ring-0">
            <div aria-hidden className="absolute -right-10 -top-10 size-40 rounded-full bg-white/10" />
            <div aria-hidden className="absolute -bottom-12 right-10 size-28 rounded-full bg-white/10" />
            {justFinished ? (
              <>
                <p className="text-sm font-semibold text-gold-400">{t('All done')}</p>
                <h2 className="mt-1 text-[28px] font-extrabold leading-tight">{t('Room {room} is clean.', { room: user.roomNo ?? '' })}</h2>
                <p className="mt-1 text-white/70">{t('Confirmed at {time}. Tell us how it went.', { time: formatTime(lastDone!.doneAt) })}</p>
              </>
            ) : (
              <>
                <p className="text-sm font-semibold text-gold-400">{t('No open request')}</p>
                <h2 className="mt-1 text-[28px] font-extrabold leading-tight">{t('Room needs a clean?')}</h2>
                <p className="mt-1 text-white/70">{t('Your block supervisor sees it straight away.')}</p>
              </>
            )}
            <Button size="lg" variant="secondary" className="relative mt-6 h-14 text-brand-700 ring-0" onClick={() => navigate('/student/new')}>
              <Plus className="size-5" aria-hidden />
              {t('Request room cleaning')}
            </Button>
            {last && (
              <button
                type="button"
                onClick={() => navigate('/student/new', { state: { repeat: last } })}
                className="relative mt-3 flex h-12 w-full items-center justify-center gap-2 rounded-2xl bg-white/15 px-4 text-sm font-semibold text-white ring-1 ring-white/30 transition active:scale-[0.98]"
              >
                <RotateCcw className="size-4 shrink-0" aria-hidden />
                <span className="truncate">{t('Repeat last request')} · {areasLabel(last.areas)}</span>
              </button>
            )}
            {justFinished && (
              <Link to={`/student/requests/${lastDone!.id}`} className="relative mt-3 block text-center text-sm font-semibold text-white underline-offset-4 hover:underline">
                {t('Leave feedback')}
              </Link>
            )}
          </Card>
        </motion.section>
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
        <div className="mt-5">
          <RatingPicker value={rating} onChange={setRating} />
        </div>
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
