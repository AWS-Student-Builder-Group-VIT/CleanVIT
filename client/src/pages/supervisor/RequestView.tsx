import { ArrowLeft } from 'lucide-react'
import { Link, useParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useAssignRequest, useNow, useRequest } from '@/lib/queries'
import { waitingLabel } from '@/lib/utils'
import { FeedbackThread } from '@/components/FeedbackThread'
import { FreeTimeBadge } from '@/components/FreeTime'
import { Timeline } from '@/components/StatusTracker'
import { Button, Card, ErrorNote, Page, Spinner, StatusPill } from '@/components/ui'

export default function RequestView() {
  const id = Number(useParams().id)
  const { data: r, isLoading, error } = useRequest(id)
  const assign = useAssignRequest()
  const now = useNow()

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex items-center gap-3 pb-6 pt-6 md:pt-10">
        <Link
          to={`/supervisor?tab=${(r?.status ?? 'PENDING').toLowerCase()}`}
          aria-label="Back"
          className="grid size-11 place-items-center rounded-full bg-white ring-1 ring-line"
        >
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
        <div className="grid gap-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,1fr)]">
          <div className="space-y-4">
            <Card className="flex items-center gap-4">
              <div className="grid size-16 place-items-center rounded-2xl bg-coral-50 text-2xl font-extrabold text-coral-800">{r.roomNo}</div>
              <div className="min-w-0">
                <div className="text-lg font-bold">{r.studentName}</div>
                <div className="text-sm text-muted">{r.areas.join(', ')}</div>
                {r.status === 'PENDING' && <div className="text-sm font-semibold text-red-600">Waiting {waitingLabel(r.createdAt, now)}</div>}
                <div className="mt-2 flex flex-wrap items-center gap-2 text-xs font-semibold text-muted">
                  Student is free <FreeTimeBadge request={r} />
                </div>
              </div>
            </Card>
            {r.note && (
              <Card>
                <div className="text-xs font-semibold text-muted">Student's note</div>
                <p className="mt-1 text-[15px]">{r.note}</p>
              </Card>
            )}
            <Card>
              <Timeline request={r} />
            </Card>
            {r.status === 'PENDING' && (
              <Button
                size="lg"
                className="h-14"
                loading={assign.isPending}
                onClick={() =>
                  assign.mutate(r.id, {
                    onSuccess: () => toast.success(`Room ${r.roomNo} marked as assigned`),
                    onError: (e) => toast.error(e.message),
                  })
                }
              >
                Mark as assigned
              </Button>
            )}
          </div>
          <div>
            <FeedbackThread requestId={r.id} viewer="supervisor" />
          </div>
        </div>
      )}
    </Page>
  )
}
