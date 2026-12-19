import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { ArrowLeft, CheckCircle2 } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useStaff } from '@/lib/auth'
import { areasLabel, t } from '@/lib/i18n'
import { useAssignRequest, useCouldNotComplete, useNow, useRequest } from '@/lib/queries'
import { shortId, waitingLabel } from '@/lib/utils'
import { RATING_ISSUE_LABEL, SERVICE_TYPE_LABEL, tabOf, type RatingIssue } from '@/lib/types'
import { Stars } from '@/components/RatingPicker'
import { FeedbackThread } from '@/components/FeedbackThread'
import { AutoCloseNote, FreeTimeBadge } from '@/components/FreeTime'
import { Timeline } from '@/components/StatusTracker'
import { Button, Card, ErrorNote, Page, Sheet, Spinner, StatusPill, Textarea } from '@/components/ui'

export default function RequestView() {
  const id = useParams().id ?? ''
  const session = useStaff()
  const qc = useQueryClient()
  const token = session.token
  const listPath = session.isDirector ? '/admin/requests' : '/supervisor'
  const { data: r, isLoading, error } = useRequest(id)
  const assign = useAssignRequest()
  const notDone = useCouldNotComplete()
  const [selectedCleanerId, setSelectedCleanerId] = useState('')
  const [reasonOpen, setReasonOpen] = useState(false)
  const [reason, setReason] = useState('')
  const now = useNow()

  // The Director picks from the request's own block's housekeepers.
  const cleanerBlock = session.isDirector ? r?.blockId : undefined
  const { data: cleaners = [] } = useQuery({
    queryKey: ['supervisor-cleaners', token, cleanerBlock ?? ''],
    queryFn: () => api.supervisorCleaners(token, cleanerBlock),
    enabled: !!token && (!session.isDirector || !!r),
  })

  const assignWithCleaner = useMutation({
    mutationFn: () => api.assignRequest(token, id, selectedCleanerId || undefined),
    onSuccess: () => {
      toast.success('Cleaner assigned')
      void qc.invalidateQueries({ queryKey: ['requests'] })
      void qc.invalidateQueries({ queryKey: ['supervisor-cleaners'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const reassignMut = useMutation({
    mutationFn: () => api.reassignRequest(token, id, selectedCleanerId),
    onSuccess: () => {
      toast.success('Cleaner reassigned')
      void qc.invalidateQueries({ queryKey: ['requests'] })
      void qc.invalidateQueries({ queryKey: ['supervisor-cleaners'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const completeBySupervisor = useMutation({
    mutationFn: () => api.supervisorComplete(token, id),
    onSuccess: () => {
      toast.success('Marked completed by Supervisor')
      void qc.invalidateQueries({ queryKey: ['requests'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex items-center gap-3 pb-6 pt-6 md:pt-10">
        <Link
          to={`${listPath}?tab=${tabOf(r?.status ?? 'PENDING').toLowerCase()}`}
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
              <div className="grid size-16 place-items-center rounded-2xl bg-coral-50 text-2xl font-extrabold text-coral-800">{r.roomNo}</div>
              <div className="min-w-0">
                <div className="text-lg font-bold">{r.studentName ?? t('Room {room}', { room: r.roomNo })}</div>
                <div className="text-sm text-muted">
                  {SERVICE_TYPE_LABEL[r.serviceType ?? 'ROOM_CLEANING']} · {areasLabel(r.areas) || t('Cleaning')}
                </div>
                {r.assignedCleanerName && (
                  <div className="mt-1 text-xs font-semibold text-emerald-700">Cleaner: {r.assignedCleanerName}</div>
                )}
                {r.status === 'PENDING' && <div className="text-sm font-semibold text-red-600">{t('Waiting {time}', { time: waitingLabel(r.createdAt, now) })}</div>}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">
                  {t('Student is free')} <FreeTimeBadge request={r} />
                </div>
                <AutoCloseNote request={r} who="supervisor" className="mt-2" />
              </div>
            </Card>
            {r.rating && (
              <Card>
                <div className="text-xs font-semibold text-muted">{t("Student's rating")}</div>
                <Stars rating={r.rating} className="mt-1.5 [&_svg]:size-5" />
                {r.ratingIssues.length > 0 && (
                  <p className="mt-1.5 text-[15px]">{r.ratingIssues.map((i) => t(RATING_ISSUE_LABEL[i as RatingIssue] ?? i)).join(' · ')}</p>
                )}
              </Card>
            )}
            {r.closeReason && (
              <Card>
                <div className="text-xs font-semibold text-muted">{t("Why it couldn't be cleaned")}</div>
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
              <Card className="space-y-3">
                <label className="block text-xs font-semibold uppercase tracking-wider text-muted">Assign Cleaner</label>
                <select
                  value={selectedCleanerId}
                  onChange={(e) => setSelectedCleanerId(e.target.value)}
                  className="w-full rounded-xl border border-line bg-white px-3 py-2.5 text-sm font-medium"
                >
                  <option value="">Auto / Default Block Cleaner</option>
                  {cleaners.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name} ({c.activeCount} active)
                    </option>
                  ))}
                </select>
                <Button
                  size="lg"
                  className="h-14"
                  loading={assignWithCleaner.isPending || assign.isPending}
                  onClick={() => assignWithCleaner.mutate()}
                >
                  {t('Mark as assigned')}
                </Button>
              </Card>
            )}
            {(r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING') && (
              <div className="space-y-3">
                <Card className="space-y-2">
                  <label className="block text-xs font-semibold uppercase tracking-wider text-muted">Reassign Cleaner</label>
                  <div className="flex gap-2">
                    <select
                      value={selectedCleanerId}
                      onChange={(e) => setSelectedCleanerId(e.target.value)}
                      className="flex-1 rounded-xl border border-line bg-white px-3 py-2 text-sm"
                    >
                      <option value="">Select cleaner...</option>
                      {cleaners.map((c) => (
                        <option key={c.id} value={c.id}>
                          {c.name} ({c.activeCount} active)
                        </option>
                      ))}
                    </select>
                    <Button
                      size="sm"
                      variant="secondary"
                      disabled={!selectedCleanerId}
                      loading={reassignMut.isPending}
                      onClick={() => reassignMut.mutate()}
                    >
                      Reassign
                    </Button>
                  </div>
                </Card>
                <div className="grid grid-cols-2 gap-2">
                  <Button
                    size="lg"
                    loading={completeBySupervisor.isPending}
                    onClick={() => completeBySupervisor.mutate()}
                  >
                    <CheckCircle2 className="size-4" /> Mark Completed
                  </Button>
                  <Button size="lg" variant="secondary" onClick={() => setReasonOpen(true)}>
                    {t("Couldn't clean it")}
                  </Button>
                </div>
              </div>
            )}
          </div>
          <div>
            <FeedbackThread requestId={r.id} viewer="supervisor" />
          </div>
        </div>
      )}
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
    </Page>
  )
}
