import { floorName } from '@/lib/blocks'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CheckCircle2, Clock, LogOut, Play, Sparkles } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { SERVICE_TYPE_LABEL, type CleaningRequest } from '@/lib/types'
import { Logo } from '@/components/ui'

export default function CleanerDashboard() {
  const { session, signOut } = useAuth()
  const qc = useQueryClient()
  const token = session?.token ?? ''

  const { data: requests = [], isLoading } = useQuery({
    queryKey: ['cleaner-requests', token],
    queryFn: () => api.cleanerRequests(token),
    enabled: !!token,
  })

  const startMut = useMutation({
    mutationFn: (id: string) => api.cleanerStart(token, id),
    onSuccess: () => {
      toast.success('Marked as in progress')
      void qc.invalidateQueries({ queryKey: ['cleaner-requests'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const completeMut = useMutation({
    mutationFn: (id: string) => api.cleanerComplete(token, id),
    onSuccess: () => {
      toast.success('Cleaning marked completed')
      void qc.invalidateQueries({ queryKey: ['cleaner-requests'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const active = requests.filter((r) => r.status === 'ASSIGNED' || r.status === 'CLEANING_PENDING')
  const completed = requests.filter((r) => r.status === 'DONE')

  return (
    <div className="min-h-dvh bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-4xl items-center justify-between">
          <div className="flex items-center gap-3">
            <Logo className="size-8" />
            <div>
              <div className="text-sm font-bold tracking-tight text-stone-900">CleanVIT Operations</div>
              <div className="text-xs text-stone-500">Cleaner Portal · {session?.user.name}</div>
            </div>
          </div>
          <button
            type="button"
            onClick={signOut}
            className="inline-flex items-center gap-1.5 rounded-lg border border-stone-200 px-3 py-1.5 text-xs font-medium text-stone-700 hover:bg-stone-100"
          >
            <LogOut className="size-3.5" /> Sign out
          </button>
        </div>
      </header>

      <main className="mx-auto max-w-4xl space-y-6 p-4 md:p-6">
        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
          <div className="rounded-xl border border-stone-200 bg-white p-4">
            <div className="text-xs font-medium text-stone-500">Assigned Jobs</div>
            <div className="mt-1 text-2xl font-bold text-stone-900">{active.length}</div>
          </div>
          <div className="rounded-xl border border-stone-200 bg-white p-4">
            <div className="text-xs font-medium text-stone-500">Completed</div>
            <div className="mt-1 text-2xl font-bold text-emerald-700">{completed.length}</div>
          </div>
        </div>

        <section className="space-y-3">
          <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-500">Active Queue</h2>
          {isLoading ? (
            <div className="rounded-xl border border-stone-200 bg-white p-6 text-sm text-stone-500">Loading assigned jobs...</div>
          ) : active.length === 0 ? (
            <div className="rounded-xl border border-dashed border-stone-300 bg-white p-8 text-center text-sm text-stone-500">
              No active cleaning jobs assigned right now.
            </div>
          ) : (
            <div className="grid gap-3">
              {active.map((r: CleaningRequest) => (
                <div key={r.id} className="flex flex-col justify-between gap-4 rounded-xl border border-stone-200 bg-white p-4 shadow-xs sm:flex-row sm:items-center">
                  <div className="space-y-1">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center gap-1 rounded-full bg-orange-50 px-2.5 py-0.5 text-xs font-semibold text-orange-700">
                        <Sparkles className="size-3" />
                        {SERVICE_TYPE_LABEL[r.serviceType ?? 'ROOM_CLEANING']}
                      </span>
                      <span className="rounded-full bg-stone-100 px-2.5 py-0.5 text-xs font-medium text-stone-700">
                        {r.status === 'CLEANING_PENDING' ? 'In Progress' : 'Assigned'}
                      </span>
                    </div>
                    <div className="text-base font-semibold text-stone-900">
                      Block {r.blockId} · {r.roomNo} ({floorName(r.floor ?? 1)})
                    </div>
                    <div className="flex items-center gap-3 text-xs text-stone-500">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="size-3.5" />
                        {r.slotStart && r.slotEnd ? `${r.slotDate ?? ''} ${r.slotStart}-${r.slotEnd}` : 'Flexible slot'}
                      </span>
                      {r.note && <span className="truncate">Note: {r.note}</span>}
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    {r.status === 'ASSIGNED' && (
                      <button
                        type="button"
                        disabled={startMut.isPending}
                        onClick={() => startMut.mutate(r.id)}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-stone-300 bg-white px-3 py-2 text-xs font-semibold text-stone-800 hover:bg-stone-50"
                      >
                        <Play className="size-3.5" /> Start
                      </button>
                    )}
                    <button
                      type="button"
                      disabled={completeMut.isPending}
                      onClick={() => completeMut.mutate(r.id)}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-brand-500 px-3.5 py-2 text-xs font-semibold text-ink hover:bg-brand-400"
                    >
                      <CheckCircle2 className="size-3.5" /> Mark Completed
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </section>

        {completed.length > 0 && (
          <section className="space-y-3">
            <h2 className="text-sm font-semibold uppercase tracking-wider text-stone-500">Recently Completed</h2>
            <div className="grid gap-2">
              {completed.slice(0, 10).map((r) => (
                <div key={r.id} className="flex items-center justify-between rounded-xl border border-stone-200 bg-white px-4 py-3 text-sm">
                  <div>
                    <span className="font-semibold">{r.roomNo}</span> · {SERVICE_TYPE_LABEL[r.serviceType ?? 'ROOM_CLEANING']}
                  </div>
                  <span className="rounded-full bg-emerald-50 px-2.5 py-0.5 text-xs font-semibold text-emerald-700">Completed</span>
                </div>
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  )
}
