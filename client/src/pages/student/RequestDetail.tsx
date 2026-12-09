import { ArrowLeft, Sparkles } from 'lucide-react'
import { useState } from 'react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useConfirmRequest, useRequest } from '@/lib/queries'
import { FeedbackThread } from '@/components/FeedbackThread'
import { BeInRoomNote } from '@/components/FreeTime'
import { formatFreeTime } from '@/lib/utils'
import { StatusTracker, Timeline } from '@/components/StatusTracker'
import { Button, Card, ErrorNote, Page, Sheet, Spinner, StatusPill } from '@/components/ui'

export default function RequestDetail() {
  const id = Number(useParams().id)
  const { data: r, isLoading, error } = useRequest(id)
  const confirm = useConfirmRequest()
  const [asking, setAsking] = useState(false)

  return (
    <Page className="px-5 pt-safe">
      <header className="flex items-center gap-3 pb-6 pt-6">
        <Link to="/student" aria-label="Back" className="grid size-11 place-items-center rounded-full bg-white ring-1 ring-line">
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="flex-1 text-2xl font-extrabold tracking-tight">Request #{id}</h1>
        {r && <StatusPill status={r.status} />}
      </header>

      {isLoading ? (
        <Spinner />
      ) : error || !r ? (
        <ErrorNote message={error?.message ?? 'Request not found.'} />
      ) : (
        <div className="space-y-4">
          <StatusTracker request={r} compact />
          <BeInRoomNote request={r} />
          {r.status === 'ASSIGNED' && (
            <Button size="lg" className="h-14" onClick={() => setAsking(true)}>
              <Sparkles className="size-5" aria-hidden />
              Mark cleaning done
            </Button>
          )}
          <Card>
            <Timeline request={r} />
            <div className="mt-4 border-t border-line pt-4 text-sm">
              <p>
                <span className="text-muted">Cleaning: </span>
                <span className="font-semibold">{r.areas.join(', ')}</span>
              </p>
              <p className="mt-1">
                <span className="text-muted">You're free: </span>
                <span className="font-semibold">{formatFreeTime(r.freeTime)}</span>
              </p>
              {r.note && (
                <p className="mt-1">
                  <span className="text-muted">Your note: </span>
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
        <h2 className="text-2xl font-extrabold">Is your room clean?</h2>
        <p className="mt-2 text-muted">This closes request #{id} and tells your supervisor it's done.</p>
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
                  toast.success('Marked clean. Thanks!')
                },
                onError: (e) => toast.error(e.message),
              })
            }
          >
            Yes, it's clean
          </Button>
          <Button size="lg" variant="secondary" onClick={() => setAsking(false)}>
            Not yet
          </Button>
        </div>
      </Sheet>
    </Page>
  )
}
