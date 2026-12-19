import { useMutation, useQueryClient } from '@tanstack/react-query'
import { AlertTriangle, ArrowLeft, CalendarClock, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Link, useNavigate, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { areasLabel, t } from '@/lib/i18n'
import { useCancelRequest, useConfirmRequest, useDayCheck, useNow, useRateRequest, useRequest, useSkipToday } from '@/lib/queries'
import { RatingPicker, Stars } from '@/components/RatingPicker'
import { RATING_ISSUE_LABEL, RATING_WINDOW_DAYS, SERVICE_TYPE_LABEL, type RatingInput, type RatingIssue } from '@/lib/types'
import { FeedbackThread } from '@/components/FeedbackThread'
import { AutoCloseNote, BeInRoomNote } from '@/components/FreeTime'
import { formatFreeTime, formatFreeTimes, localDate, shortId } from '@/lib/utils'
import { StatusTracker, Timeline } from '@/components/StatusTracker'
import { WorkerCard } from '@/components/AssignSheet'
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
  const dayCheck = useDayCheck()
  const skipToday = useSkipToday()
  const [cancelReason, setCancelReason] = useState('')
  const [skipping, setSkipping] = useState(false)
  const [skipReason, setSkipReason] = useState('')
  const [notCleaned, setNotCleaned] = useState(false)
  const [notCleanedReason, setNotCleanedReason] = useState('')
  const [asking, setAsking] = useState(false)
  const [reporting, setReporting] = useState(false)
  const [reportReason, setReportReason] = useState('')
  const [createFollowUp, setCreateFollowUp] = useState(true)
  // Home's Cancel button links here with #cancel to open the sheet straight away.
  const [cancelling, setCancelling] = useState(() => window.location.hash === '#cancel')
  const [rating, setRating] = useState<RatingInput | null>(null)
  const [rateOpen, setRateOpen] = useState(false)
  const now = useNow()
  const backup = r?.backupSlotDate && r.backupSlotStart && r.backupSlotEnd
    ? { date: r.backupSlotDate, from: r.backupSlotStart, to: r.backupSlotEnd }
    : null
  const isOpenStatus = r?.status === 'PENDING' || r?.status === 'ASSIGNED' || r?.status === 'CLEANING_PENDING'
  // Today's slot was marked done (or has ended): ask before letting the backup go.
  const askDay = !!backup && !!r?.doneCheckAt && (isOpenStatus || r?.status === 'DONE')
  const canSkipToday = !!backup && isOpenStatus && !askDay && r?.freeTimes[0]?.date === localDate()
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
          {askDay && backup && (
            <Card className="space-y-3 bg-brand-50 ring-brand-200">
              <p className="text-lg font-extrabold">{t('Was your room cleaned today?')}</p>
              <p className="text-sm text-muted">
                {t('Your backup slot ({time}) is still kept for you.', { time: formatFreeTime(backup) })}
              </p>
              <div className="grid grid-cols-2 gap-2">
                <Button
                  size="lg"
                  variant="success"
                  loading={dayCheck.isPending && dayCheck.variables?.done === true}
                  onClick={() =>
                    dayCheck.mutate({ id, done: true }, {
                      onSuccess: () => toast.success(t('Great! Your backup slot has been let go.')),
                      onError: (e) => toast.error(e.message),
                    })
                  }
                >
                  {t('Yes, cleaned')}
                </Button>
                <Button size="lg" variant="secondary" className="text-red-700" onClick={() => setNotCleaned(true)}>
                  {t('No')}
                </Button>
              </div>
            </Card>
          )}
          {r.status === 'DONE' && r.completedByRole && (
            <Card className="text-sm">
              <span className="text-muted">{t('Completed by:')} </span>
              <span className="font-semibold">{t(r.completedByRole === 'student' ? 'You' : r.completedByRole === 'supervisor' ? 'Supervisor' : r.completedByRole === 'superadmin' ? 'MH Director' : r.completedByRole)}</span>
              {r.completedAt && <span className="text-muted"> {t('at {time}', { time: new Date(r.completedAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) })}</span>}
            </Card>
          )}
          {r.status !== 'PENDING' && <WorkerCard request={r} />}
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
                {t('Not cleaned')}
              </Button>
            </div>
          )}
          {r.status === 'DONE' && (
            <Button size="lg" variant="ghost" className="text-red-700" onClick={() => setReporting(true)}>
              <AlertTriangle className="size-4" aria-hidden />
              Report not cleaned
            </Button>
          )}
          {canSkipToday && backup && (
            <Button size="lg" variant="secondary" onClick={() => setSkipping(true)}>
              <CalendarClock className="size-5" aria-hidden />
              {t("Can't make today? Use my backup slot")}
            </Button>
          )}
          {isOpenStatus && (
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
        <label htmlFor="cancel-reason" className="mt-5 block text-sm font-semibold">
          {t('Why are you cancelling?')}
        </label>
        <Textarea
          id="cancel-reason"
          rows={2}
          maxLength={300}
          value={cancelReason}
          onChange={(e) => setCancelReason(e.target.value)}
          placeholder={t("e.g. I'm going home this weekend")}
          className="mt-2"
        />
        <div className="mt-6 space-y-3">
          <Button
            size="lg"
            className="h-14"
            disabled={!cancelReason.trim()}
            loading={cancel.isPending}
            onClick={() =>
              cancel.mutate({ id, reason: cancelReason }, {
                onSuccess: () => {
                  setCancelling(false)
                  setCancelReason('')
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

      <Sheet open={skipping} onClose={() => setSkipping(false)}>
        <h2 className="text-2xl font-extrabold">{t('Use your backup slot?')}</h2>
        <p className="mt-2 text-muted">
          {backup ? t("Today's slot is let go and the housekeeper comes at {time} instead.", { time: formatFreeTime(backup) }) : ''}
        </p>
        <label htmlFor="skip-reason" className="mt-5 block text-sm font-semibold">
          {t("Why can't you make today?")}
        </label>
        <Textarea
          id="skip-reason"
          rows={2}
          maxLength={300}
          value={skipReason}
          onChange={(e) => setSkipReason(e.target.value)}
          placeholder={t('e.g. I have a lab till 5 PM')}
          className="mt-2"
        />
        <div className="mt-6 space-y-3">
          <Button
            size="lg"
            className="h-14"
            disabled={!skipReason.trim()}
            loading={skipToday.isPending}
            onClick={() =>
              skipToday.mutate({ id, reason: skipReason }, {
                onSuccess: () => {
                  setSkipping(false)
                  setSkipReason('')
                  toast.success(t('Moved to your backup slot'))
                },
                onError: (e) => toast.error(e.message),
              })
            }
          >
            {t('Move to backup slot')}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setSkipping(false)}>
            {t('Keep today')}
          </Button>
        </div>
      </Sheet>

      <Sheet open={notCleaned} onClose={() => setNotCleaned(false)}>
        <h2 className="text-2xl font-extrabold">{t('Not cleaned today?')}</h2>
        <p className="mt-2 text-muted">
          {backup ? t('Your request moves to your backup slot ({time}) and your supervisor is told.', { time: formatFreeTime(backup) }) : ''}
        </p>
        <label htmlFor="not-cleaned-reason" className="mt-5 block text-sm font-semibold">
          {t('What happened? (optional)')}
        </label>
        <Textarea
          id="not-cleaned-reason"
          rows={2}
          maxLength={300}
          value={notCleanedReason}
          onChange={(e) => setNotCleanedReason(e.target.value)}
          placeholder={t('e.g. Nobody came')}
          className="mt-2"
        />
        <div className="mt-6 space-y-3">
          <Button
            size="lg"
            className="h-14"
            loading={dayCheck.isPending && dayCheck.variables?.done === false}
            onClick={() =>
              dayCheck.mutate({ id, done: false, reason: notCleanedReason }, {
                onSuccess: () => {
                  setNotCleaned(false)
                  setNotCleanedReason('')
                  toast.success(t('Moved to your backup slot'))
                },
                onError: (e) => toast.error(e.message),
              })
            }
          >
            {t('Move to backup slot')}
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setNotCleaned(false)}>
            {t('Go back')}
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
            className="size-4 accent-brand-500"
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
