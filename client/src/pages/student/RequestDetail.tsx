import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, Sparkles, UserCheck } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { areasLabel, t } from '@/lib/i18n'
import { useCancelRequest, useConfirmRequest, useNow, useRateRequest, useRequest } from '@/lib/queries'
import { RatingPicker, Stars } from '@/components/RatingPicker'
import { RATING_ISSUE_LABEL, RATING_WINDOW_DAYS, SERVICE_TYPE_LABEL, type RatingInput, type RatingIssue } from '@/lib/types'
import { FeedbackThread } from '@/components/FeedbackThread'
import { AutoCloseNote, BeInRoomNote } from '@/components/FreeTime'
import { formatFreeTimes, shortId } from '@/lib/utils'
import { StatusTracker, Timeline } from '@/components/StatusTracker'
import { Button, Card, ErrorNote, Page, Sheet, Spinner, StatusPill, Textarea } from '@/components/ui'

export default function RequestDetail() {
  const id = useParams().id ?? ''
  const { session } = useAuth()
  const qc = useQueryClient()
  const navigate = useNavigate()
  const { data: r, isLoading, error } = useRequest(id)
  const confirm = useConfirmRequest()
  const cancel = useCancelRequest()
  const rate = useRateRequest()
  const [asking, setAsking] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [createFollowUp, setCreateFollowUp] = useState(true)
  const [cancelling, setCancelling] = useState(false)
  const [rating, setRating] = useState<RatingInput | null>(null)
  const [rateOpen, setRateOpen] = useState(false)
  const now = useNow()
  const canRate = r?.status === 'DONE' && !!r.doneAt && now - new Date(r.doneAt).getTime() < RATING_WINDOW_DAYS * 86_400_000

  const reportMut = useMutation({
    mutationFn: () =>
      api.reportUncleaned(session?.token ?? '', id, {
        reason: reportReason.trim(),
        createFollowUp,
      }),
    onSuccess: (res) => {
      toast.success(res.followUp ? 'Reported uncleaned & follow-up request created' : 'Reported as uncleaned')
      setReporting(false)
      setReportReason('')
      void qc.invalidateQueries({ queryKey: ['requests'] })
      if (res.followUp) navigate(`/student/requests/${res.followUp.id}`)
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <Page className="px-5 pt-safe">
      <header className="flex items-center gap-3 pb-6 pt-6">
        <Link to="/student" aria-label={t('Back')} className="grid size-11 place-items-center rounded-full bg-white ring-1 ring-line">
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
        <div className="space-y-4">
          <StatusTracker request={r} compact />
          {r.assignedCleanerName && (
            <Card className="flex items-center gap-3 border-emerald-200 bg-emerald-50/60">
              <UserCheck className="size-5 text-emerald-700" aria-hidden />
              <div className="text-sm">
                <div className="text-xs font-semibold text-emerald-800">Assigned Cleaner</div>
                <div className="font-bold text-stone-900">{r.assignedCleanerName}</div>
              </div>
            </Card>
          )}
          {r.status === 'DONE' && r.completedByRole && (
            <Card className="text-sm">
              <span className="text-muted">Completed by: </span>
              <span className="font-semibold capitalize">{r.completedByRole}</span>
              {r.completedAt && <span className="text-muted"> at {new Date(r.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</span>}
            </Card>
          )}
          <BeInRoomNote request={r} />
          <AutoCloseNote request={r} who="student" className="px-2" />
          {(r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING') && (
            <div className="grid grid-cols-2 gap-2">
              <Button size="lg" className="h-14" onClick={() => setAsking(true)}>
                <Sparkles className="size-5" aria-hidden />
                {t('Mark cleaning done')}
              </Button>
              <Button size="lg" variant="secondary" className="h-14 text-red-700" onClick={() => setReporting(true)}>
                <AlertTriangle className="size-5" aria-hidden />
                Not cleaned
              </Button>
            </div>
          )}
          {r.status === 'DONE' && (
            <Button size="lg" variant="ghost" className="text-red-700" onClick={() => setReporting(true)}>
              <AlertTriangle className="size-4" aria-hidden />
              Report not cleaned
            </Button>
          )}
          {r.status === 'PENDING' && (
            <Button size="lg" variant="ghost" className="text-muted" onClick={() => setCancelling(true)}>
              {t('Cancel this request')}
            </Button>
          )}
          <Card>
            <Timeline request={r} />
            <div className="mt-4 border-t border-line pt-4 text-sm">
              <p>
                <span className="text-muted">Service: </span>
                <span className="font-semibold">{SERVICE_TYPE_LABEL[r.serviceType ?? 'ROOM_CLEANING']}</span>
              </p>
              <p className="mt-1">
                <span className="text-muted">{t('Cleaning:')} </span>
                <span className="font-semibold">{areasLabel(r.areas) || t('Not specified')}</span>
              </p>
              <p className="mt-1">
                <span className="text-muted">{t("You're free:")} </span>
                <span className="font-semibold">{formatFreeTimes(r.freeTimes)}</span>
              </p>
              {r.note && (
                <p className="mt-1">
                  <span className="text-muted">{t('Your note:')} </span>
                  {r.note}
                </p>
              )}
            </div>
          </Card>
          {r.status === 'DONE' && (r.rating || canRate) && (
            <Card className="flex items-center justify-between gap-3">
              <div className="min-w-0 text-sm">
                <p className="font-semibold">{t('Your rating')}</p>
                {r.rating ? (
                  <>
                    <Stars rating={r.rating} className="mt-1" />
                    {r.ratingIssues.length > 0 && (
                      <p className="mt-1 text-muted">{r.ratingIssues.map((i) => t(RATING_ISSUE_LABEL[i as RatingIssue] ?? i)).join(' · ')}</p>
                    )}
                  </>
                ) : (
                  <p className="text-muted">{t('Tell your supervisor how it went.')}</p>
                )}
              </div>
              {canRate && (
                <Button
                  size="sm"
                  variant="secondary"
                  onClick={() => {
                    setRating(r.rating ? { rating: r.rating, issues: r.ratingIssues as RatingIssue[] } : null)
                    setRateOpen(true)
                  }}
                >
                  {r.rating ? t('Change') : t('Rate')}
                </Button>
              )}
            </Card>
          )}
          <div id="feedback" className="pt-2">
            <FeedbackThread requestId={r.id} viewer="student" />
          </div>
        </div>
      )}

      <Sheet open={asking} onClose={() => setAsking(false)}>
        <h2 className="text-2xl font-extrabold">{t('Is your room clean?')}</h2>
        <p className="mt-2 text-muted">{t("This closes request #{id} and tells your supervisor it's done.", { id: shortId(id) })}</p>
        <div className="mt-5">
          <RatingPicker value={rating} onChange={setRating} />
        </div>
        <div className="mt-6 space-y-3">
          <Button
            size="lg"
            variant="success"
            className="h-14"
            loading={confirm.isPending}
            onClick={() =>
              confirm.mutate({ id, rating: rating ?? undefined }, {
                onSuccess: () => {
                  setAsking(false)
                  setRating(null)
                  toast.success(t('Marked clean. Thanks!'))
                },
                onError: (e) => toast.error(e.message),
              })
            }
          >
            {t("Yes, it's clean")}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setAsking(false)}>
            {t('Not yet')}
          </Button>
        </div>
      </Sheet>

      <Sheet open={rateOpen} onClose={() => setRateOpen(false)}>
        <h2 className="text-2xl font-extrabold">{t('Rate this cleaning')}</h2>
        <div className="mt-5">
          <RatingPicker value={rating} onChange={setRating} />
        </div>
        <Button
          size="lg"
          className="mt-6 h-14"
          disabled={!rating}
          loading={rate.isPending}
          onClick={() =>
            rating &&
            rate.mutate(
              { id, rating },
              {
                onSuccess: () => {
                  setRateOpen(false)
                  toast.success(t('Thanks for the rating'))
                },
                onError: (e) => toast.error(e.message),
              },
            )
          }
        >
          {t('Save rating')}
        </Button>
      </Sheet>

      <Sheet open={cancelling} onClose={() => setCancelling(false)}>
        <h2 className="text-2xl font-extrabold">{t('Cancel this request?')}</h2>
        <p className="mt-2 text-muted">{t("Your supervisor won't send a housekeeper. You can make a new request any time.")}</p>
        <div className="mt-6 space-y-3">
          <Button
            size="lg"
            className="h-14"
            loading={cancel.isPending}
            onClick={() =>
              cancel.mutate(id, {
                onSuccess: () => {
                  setCancelling(false)
                  toast.success(t('Request cancelled'))
                },
                onError: (e) => toast.error(e.message),
              })
            }
          >
            {t('Yes, cancel it')}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setCancelling(false)}>
            {t('Keep it')}
          </Button>
        </div>
      </Sheet>

      <Sheet open={reporting} onClose={() => setReporting(false)}>
        <h2 className="text-2xl font-extrabold">Report not cleaned</h2>
        <p className="mt-2 text-muted">
          Tell your supervisor what was missed. You can also create a linked follow-up cleaning request right away.
        </p>
        <label htmlFor="report-reason" className="mt-5 block text-sm font-semibold">
          What was missed?
        </label>
        <Textarea
          id="report-reason"
          rows={3}
          maxLength={300}
          value={reportReason}
          onChange={(e) => setReportReason(e.target.value)}
          placeholder="e.g. Washroom floor was not mopped, dustbin not emptied"
          className="mt-2"
        />
        <label className="mt-4 flex items-center gap-2.5 text-sm font-medium">
          <input
            type="checkbox"
            checked={createFollowUp}
            onChange={(e) => setCreateFollowUp(e.target.checked)}
            className="size-4 accent-[#D85A30]"
          />
          Automatically create a follow-up cleaning request
        </label>
        <div className="mt-6 space-y-3">
          <Button
            size="lg"
            className="h-14"
            disabled={!reportReason.trim()}
            loading={reportMut.isPending}
            onClick={() => reportMut.mutate()}
          >
            {createFollowUp ? 'Submit report & create follow-up' : 'Submit report'}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setReporting(false)}>
            Cancel
          </Button>
        </div>
      </Sheet>
    </Page>
  )
}
