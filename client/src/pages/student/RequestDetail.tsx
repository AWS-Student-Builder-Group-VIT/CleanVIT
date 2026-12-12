import { ArrowLeft, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { areasLabel, t } from '@/lib/i18n'
import { useCancelRequest, useConfirmRequest, useRequest } from '@/lib/queries'
import { FeedbackThread } from '@/components/FeedbackThread'
import { AutoCloseNote, BeInRoomNote } from '@/components/FreeTime'
import { formatFreeTimes, shortId } from '@/lib/utils'
import { StatusTracker, Timeline } from '@/components/StatusTracker'
import { Button, Card, ErrorNote, Page, Sheet, Spinner, StatusPill } from '@/components/ui'

export default function RequestDetail() {
  const id = useParams().id ?? ''
  const { data: r, isLoading, error } = useRequest(id)
  const confirm = useConfirmRequest()
  const cancel = useCancelRequest()
  const [asking, setAsking] = useState(false)
  const [cancelling, setCancelling] = useState(false)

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
          <BeInRoomNote request={r} />
          <AutoCloseNote request={r} who="student" className="px-2" />
          {r.status === 'ASSIGNED' && (
            <Button size="lg" className="h-14" onClick={() => setAsking(true)}>
              <Sparkles className="size-5" aria-hidden />
              {t('Mark cleaning done')}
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
          <div id="feedback" className="pt-2">
            <FeedbackThread requestId={r.id} viewer="student" />
          </div>
        </div>
      )}

      <Sheet open={asking} onClose={() => setAsking(false)}>
        <h2 className="text-2xl font-extrabold">{t('Is your room clean?')}</h2>
        <p className="mt-2 text-muted">{t("This closes request #{id} and tells your supervisor it's done.", { id: shortId(id) })}</p>
        <div className="mt-6 space-y-3">
          <Button
            size="lg"
            variant="success"
            className="h-14"
            loading={confirm.isPending}
            onClick={() =>
              confirm.mutate(id, {
                onSuccess: () => {
                  setAsking(false)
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
    </Page>
  )
}
