import { useMutation, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useSupervisor } from '@/lib/auth'
import { areasLabel, t } from '@/lib/i18n'
import { useCouldNotComplete, useNow, useRequest, useSupervisorCancel } from '@/lib/queries'
import { shortId, waitingLabel } from '@/lib/utils'
import { SERVICE_TYPE_LABEL, tabOf } from '@/lib/types'
import { FeedbackThread } from '@/components/FeedbackThread'
import { AutoCloseNote, ConfirmLaterNote, FreeTimeBadge } from '@/components/FreeTime'
import { Timeline } from '@/components/StatusTracker'
import { AssignSheet, WorkerCard } from '@/components/AssignSheet'
import { RequestTags } from '@/components/RequestTags'
import { slotAhead, slotEnded } from '@/lib/slots'
import { RoomUsageBar } from '@/components/RoomUsage'
import { Button, Card, Chip, ErrorNote, Page, Sheet, Spinner, StatusPill, Textarea } from '@/components/ui'

const CANCEL_REASONS = ['Water supply is off', 'No housekeeper available', 'Nobody in the room', 'Duplicate request']

export default function RequestView() {
  const id = useParams().id ?? ''
  const { token } = useSupervisor()
  const qc = useQueryClient()
  const { data: r, isLoading, error } = useRequest(id)
  const [assigning, setAssigning] = useState(false)
  const notDone = useCouldNotComplete()
  const [reasonOpen, setReasonOpen] = useState(false)
  const [reason, setReason] = useState('')
  const cancel = useSupervisorCancel()
  const [cancelOpen, setCancelOpen] = useState(false)
  const [cancelReason, setCancelReason] = useState('')
  const now = useNow()

  const completeBySupervisor = useMutation({
    mutationFn: () => api.supervisorComplete(token, id),
    onSuccess: () => {
      toast.success(t('Marked completed by Supervisor'))
      void qc.invalidateQueries({ queryKey: ['requests'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex items-center gap-3 pb-6 pt-6 md:pt-10">
        <Link
          to={`/supervisor?tab=${tabOf(r?.status ?? 'PENDING').toLowerCase()}`}
          aria-label={t('Back')}
          className="grid size-11 place-items-center rounded-full bg-white ring-1 ring-line"
        >
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="flex-1 text-2xl font-extrabold tracking-tight">{t('Request #{id}', { id: shortId(id) })}</h1>
        {r && <StatusPill status={r.status} />}
      </header>

      {isLoading ? (
        <Spinner />
      ) : error || !r ? (
        <ErrorNote message={error?.message ?? t('Request not found.')} />
      ) : (
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-4">
            <Card className="flex items-center gap-4">
              <div className="grid size-16 place-items-center rounded-2xl bg-brand-50 text-2xl font-extrabold text-brand-800">{r.roomNo}</div>
              <div className="min-w-0">
                <div className="text-lg font-bold">{r.studentName ?? t('Room {room}', { room: r.roomNo })}</div>
                <div className="text-sm text-muted">
                  {SERVICE_TYPE_LABEL[r.serviceType ?? 'ROOM_CLEANING']} · {areasLabel(r.areas) || t('Cleaning')}
                </div>
                {r.status === 'PENDING' && <div className="text-sm font-semibold text-red-600">{t('Waiting {time}', { time: waitingLabel(r.createdAt, now) })}</div>}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">
                  {t('Student is free')} <FreeTimeBadge request={r} />
                </div>
                <RequestTags request={r} className="mt-2" />
                <AutoCloseNote request={r} className="mt-2" />
              </div>
            </Card>
            {r.roomUsage && (
              <Card>
                <RoomUsageBar usage={r.roomUsage} />
              </Card>
            )}
            <WorkerCard request={r} />
            {(r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING') && (
              <Button size="lg" variant="secondary" onClick={() => setAssigning(true)}>
                {t('Change housekeeper')}
              </Button>
            )}
            {r.closeReason && (
              <Card>
                <div className="text-xs font-semibold text-muted">{t(r.status === 'CANCELLED' ? 'Why it was cancelled' : "Why it couldn't be cleaned")}</div>
                <p className="mt-1 text-[15px]">{t(r.closeReason)}</p>
              </Card>
            )}
            {r.note && (
              <Card>
                <div className="text-xs font-semibold text-muted">{t("Student's note")}</div>
                <p className="mt-1 text-[15px]">{r.note}</p>
              </Card>
            )}
            <Card>
              <Timeline request={r} />
            </Card>
            {r.status === 'PENDING' && (
              <Button size="lg" className="h-14 w-full" onClick={() => setAssigning(true)}>
                {slotEnded(r, now) ? t('Ask student to request again') : t('Mark as assigned')}
              </Button>
            )}
            {(r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING') && (
              <div className="space-y-3">
                {slotAhead(r, now) && <ConfirmLaterNote request={r} who="supervisor" />}
                <div className={slotAhead(r, now) ? 'grid' : 'grid grid-cols-2 gap-2'}>
                  {!slotAhead(r, now) && (
                    <Button
                      size="lg"
                      loading={completeBySupervisor.isPending}
                      onClick={() => completeBySupervisor.mutate()}
                    >
                      <CheckCircle2 className="size-4" /> {t('Mark completed')}
                    </Button>
                  )}
                  <Button size="lg" variant="secondary" onClick={() => setReasonOpen(true)}>
                    {t("Couldn't clean it")}
                  </Button>
                </div>
              </div>
            )}
            {(r.status === 'PENDING' || r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING') && (
              <Button size="lg" variant="ghost" className="w-full text-muted" onClick={() => setCancelOpen(true)}>
                {t('Cancel this request')}
              </Button>
            )}
          </div>
          <div>
            <FeedbackThread requestId={r.id} viewer="supervisor" />
          </div>
        </div>
      )}
      <AssignSheet requests={assigning && r ? [r] : null} onClose={() => setAssigning(false)} />
      <Sheet open={reasonOpen} onClose={() => setReasonOpen(false)}>
        <h2 className="text-2xl font-extrabold">{t("Couldn't clean room {room}?", { room: r?.roomNo ?? '' })}</h2>
        <p className="mt-2 text-muted">{t('This closes the request. The student sees your reason and can make a new request.')}</p>
        <label htmlFor="reason" className="mt-5 block text-sm font-semibold">
          {t('Reason')}
        </label>
        <Textarea
          id="reason"
          rows={3}
          maxLength={300}
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          placeholder={t('No one was in the room')}
          className="mt-2"
        />
        <div className="mt-5 space-y-3">
          <Button
            size="lg"
            className="h-14"
            disabled={!reason.trim()}
            loading={notDone.isPending}
            onClick={() =>
              notDone.mutate(
                { id, reason },
                {
                  onSuccess: () => {
                    setReasonOpen(false)
                    setReason('')
                    toast.success(t('Room {room} marked as not cleaned', { room: r?.roomNo ?? '' }))
                  },
                  onError: (e) => toast.error(e.message),
                },
              )
            }
          >
            {t('Close request')}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setReasonOpen(false)}>
            {t('Go back')}
          </Button>
        </div>
      </Sheet>
      <Sheet open={cancelOpen} onClose={() => setCancelOpen(false)}>
        <h2 className="text-2xl font-extrabold">{t('Cancel request for room {room}?', { room: r?.roomNo ?? '' })}</h2>
        <p className="mt-2 text-muted">{t('The student is told why and can make a new request. Any backup slot is let go.')}</p>
        <label htmlFor="cancel-reason" className="mt-5 block text-sm font-semibold">
          {t('Reason')}
        </label>
        <div className="mt-2 flex flex-wrap gap-2">
          {CANCEL_REASONS.map((q) => (
            <Chip key={q} selected={cancelReason === t(q)} onClick={() => setCancelReason(t(q))}>
              {t(q)}
            </Chip>
          ))}
        </div>
        <Textarea
          id="cancel-reason"
          rows={2}
          maxLength={300}
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder={t('e.g. Water supply is off in the block today')}
          className="mt-2"
        />
        <div className="mt-5 space-y-3">
          <Button
            size="lg"
            className="h-14"
            disabled={!cancelReason.trim()}
            loading={cancel.isPending}
            onClick={() =>
              cancel.mutate(
                // A quick reply is saved in English, so the student reads it in their own language.
                { id, reason: CANCEL_REASONS.find((q) => t(q) === cancelReason) ?? cancelReason },
                {
                  onSuccess: () => {
                    setCancelOpen(false)
                    setCancelReason('')
                    toast.success(t('Request cancelled'))
                  },
                  onError: (e) => toast.error(e.message),
                },
              )
            }
          >
            {t('Yes, cancel it')}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setCancelOpen(false)}>
            {t('Go back')}
          </Button>
        </div>
      </Sheet>
    </Page>
  )
}
