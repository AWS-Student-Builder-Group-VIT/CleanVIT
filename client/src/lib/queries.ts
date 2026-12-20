import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useDirectorBlock } from '@/lib/directorBlock'
import type { BlockOverview, Insights, NewRequestInput, OperationsAnalytics, RatingInput, ReportDays, StudentImportRow, Worker } from '@/lib/types'

const LIVE = 15_000 // refresh lists every 15 s so new requests show up without reloading

function useToken() {
  const { session } = useAuth()
  return session?.token ?? ''
}

export const keys = {
  mine: ['requests', 'mine'] as const,
  request: (id: string) => ['requests', 'one', id] as const,
  block: ['requests', 'block'] as const,
  feedback: (id: string) => ['feedback', id] as const,
  blocks: ['blocks'] as const,
}

export const useBlocks = () => useQuery({ queryKey: keys.blocks, queryFn: () => api.getBlocks(), staleTime: Infinity })

/** Room cleanings the student's room has used this year (refreshed with the requests). */
export function useRoomUsage() {
  const token = useToken()
  return useQuery({ queryKey: ['requests', 'room-usage'], queryFn: () => api.roomUsage(token), staleTime: 60_000, retry: false })
}

export function useMyRequests() {
  const token = useToken()
  return useQuery({ queryKey: keys.mine, queryFn: () => api.myRequests(token), refetchInterval: LIVE })
}

export function useRequest(id: string) {
  const token = useToken()
  return useQuery({ queryKey: keys.request(id), queryFn: () => api.getRequest(token, id), refetchInterval: LIVE })
}

/** The block the shared staff screens show: the supervisor's picked block (or all assigned), or the Director's pick ('' = all). */
export function useStaffBlock(): string | undefined {
  const { session } = useAuth()
  const [picked] = useDirectorBlock()
  if (session?.role === 'superadmin') return picked || undefined
  if (session?.role === 'supervisor') {
    const blocks = session.user.blocks ?? []
    if (picked && blocks.some((b) => b.id === picked)) return picked
    return undefined
  }
  return undefined
}

/** All requests in the supervisor's block (the Director: the picked block, or all); pages filter by tab. */
export function useBlockRequests() {
  const token = useToken()
  const blockId = useStaffBlock()
  return useQuery({ queryKey: [...keys.block, blockId ?? 'all'], queryFn: () => api.supervisorRequests(token, blockId), refetchInterval: LIVE })
}

export function useFeedback(id: string) {
  const token = useToken()
  return useQuery({ queryKey: keys.feedback(id), queryFn: () => api.getFeedback(token, id), refetchInterval: LIVE })
}

function useInvalidateRequests() {
  const qc = useQueryClient()
  return () => qc.invalidateQueries({ queryKey: ['requests'] })
}

export function useCreateRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: (input: NewRequestInput) => api.createRequest(token, input), onSuccess: done })
}

export function useConfirmRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, rating }: { id: string; rating?: RatingInput }) => api.confirmRequest(token, id, rating), onSuccess: done })
}

export function useRateRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, rating }: { id: string; rating: RatingInput }) => api.rateRequest(token, id, rating), onSuccess: done })
}

/**
 * Downloads the Excel report: one row per request (room, cleaned yes/no, times, stars …) plus a
 * summary, and for the Director a sheet comparing blocks. The file-writing code loads only when first used.
 */
export function useDownloadReport() {
  const token = useToken()
  return useMutation({
    mutationFn: async (input: {
      days: ReportDays
      scope: string
      blockId?: string
      insights?: Insights
      analytics?: OperationsAnalytics
      blocks?: BlockOverview[]
      blockTotals?: Omit<BlockOverview, 'blockId' | 'blockName'>
      /** The dashboard's range (custom dates, this month, semester); the Excel uses the same one. */
      range?: { days?: number; from?: string; to?: string }
    }) => {
      const range = input.range ?? { days: input.days }
      const [requests, insights, analytics, report] = await Promise.all([
        api.supervisorReport(token, input.days, input.blockId, range),
        input.insights ?? api.supervisorInsights(token, input.days, input.blockId),
        input.analytics ?? api.supervisorAnalytics(token, { ...range, blockId: input.blockId }),
        import('@/lib/report'),
      ])
      report.downloadReport({
        scope: input.scope,
        days: input.days,
        insights,
        analytics,
        requests,
        blocks: input.blocks,
        blockTotals: input.blockTotals,
      })
    },
  })
}

/** Block numbers for the Stats page (the Director: picked block, or all); refreshed every few minutes. */
export function useInsights(days: ReportDays) {
  const token = useToken()
  const blockId = useStaffBlock()
  return useQuery({ queryKey: ['requests', 'insights', days, blockId ?? 'all'], queryFn: () => api.supervisorInsights(token, days, blockId), refetchInterval: 5 * 60_000 })
}

export function useOperationsAnalytics(params: { days?: number; from?: string; to?: string }) {
  const token = useToken()
  const blockId = useStaffBlock()
  return useQuery({
    queryKey: ['requests', 'analytics', params.days ?? null, params.from ?? null, params.to ?? null, blockId ?? 'all'],
    queryFn: () => api.supervisorAnalytics(token, { ...params, blockId }),
    refetchInterval: 5 * 60_000,
  })
}

/** Superadmin: every block side by side. */
export function useDirectorOverview(days: ReportDays) {
  const token = useToken()
  return useQuery({ queryKey: ['requests', 'overview', days], queryFn: () => api.directorOverview(token, days), refetchInterval: 60_000 })
}

function useInvalidate(...prefixes: string[]) {
  const qc = useQueryClient()
  return () => prefixes.forEach((p) => qc.invalidateQueries({ queryKey: [p] }))
}

// ---------- Superadmin only ----------

export function useSupervisorAccounts() {
  const token = useToken()
  return useQuery({ queryKey: ['staff', 'supervisors'], queryFn: () => api.supervisors(token) })
}

export function useCreateSupervisor() {
  const token = useToken()
  const done = useInvalidate('staff', 'requests')
  return useMutation({ mutationFn: (input: { username: string; name: string; blockId: string }) => api.createSupervisor(token, input), onSuccess: done })
}

export function useResetSupervisorPassword() {
  const token = useToken()
  const done = useInvalidate('staff')
  return useMutation({ mutationFn: (id: string) => api.resetSupervisorPassword(token, id), onSuccess: done })
}

export function useSetUserActive() {
  const token = useToken()
  const done = useInvalidate('staff', 'requests')
  return useMutation({ mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => api.setUserActive(token, id, isActive), onSuccess: done })
}

export function useImportStudents() {
  const token = useToken()
  const done = useInvalidate('students', 'requests')
  return useMutation({ mutationFn: (rows: StudentImportRow[]) => api.importStudents(token, rows), onSuccess: done })
}

export function useSuperadminStudents(params: { q?: string; blockId?: string; page?: number; pageSize?: number } = {}) {
  const token = useToken()
  return useQuery({
    queryKey: ['students', params.q ?? '', params.blockId ?? '', params.page ?? 1, params.pageSize ?? 50],
    queryFn: () => api.superadminStudents(token, params),
  })
}

export function useCreateSuperadminStudent() {
  const token = useToken()
  const done = useInvalidate('students', 'requests')
  return useMutation({
    mutationFn: (input: { name: string; email: string; regNo?: string; block: string; room: string }) => api.superadminCreateStudent(token, input),
    onSuccess: done,
  })
}

export function useUpdateSuperadminStudent() {
  const token = useToken()
  const done = useInvalidate('students', 'requests')
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name?: string; email?: string; regNo?: string; block?: string; room?: string; isActive?: boolean } }) =>
      api.superadminUpdateStudent(token, id, input),
    onSuccess: done,
  })
}

export function useDeleteSuperadminStudent() {
  const token = useToken()
  const done = useInvalidate('students', 'requests')
  return useMutation({ mutationFn: (id: string) => api.superadminDeleteStudent(token, id), onSuccess: done })
}

export function useSuperadminImportStudents() {
  const token = useToken()
  const done = useInvalidate('students', 'requests')
  return useMutation({ mutationFn: (rows: StudentImportRow[]) => api.superadminImportStudents(token, rows), onSuccess: done })
}

export function useSuperadminSupervisors() {
  const token = useToken()
  return useQuery({ queryKey: ['staff', 'superadmin-supervisors'], queryFn: () => api.superadminSupervisors(token) })
}

export function useCreateSuperadminSupervisor() {
  const token = useToken()
  const done = useInvalidate('staff', 'requests')
  return useMutation({
    mutationFn: (input: { name: string; username: string; email?: string; blockIds: string[] }) => api.superadminCreateSupervisor(token, input),
    onSuccess: done,
  })
}

export function useUpdateSuperadminSupervisor() {
  const token = useToken()
  const done = useInvalidate('staff', 'requests')
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name?: string; email?: string; blockIds?: string[]; isActive?: boolean } }) =>
      api.superadminUpdateSupervisor(token, id, input),
    onSuccess: done,
  })
}

export function useDeleteSuperadminSupervisor() {
  const token = useToken()
  const done = useInvalidate('staff', 'requests')
  return useMutation({ mutationFn: (id: string) => api.superadminDeleteSupervisor(token, id), onSuccess: done })
}

export function useImportRooms() {
  const token = useToken()
  return useMutation({ mutationFn: (rows: { block: string; number: string }[]) => api.importRooms(token, rows) })
}

export function useCancelRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => api.cancelRequest(token, id, reason), onSuccess: done })
}

export function useSkipToday() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => api.skipToday(token, id, reason), onSuccess: done })
}

export function useDayCheck() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({
    mutationFn: ({ id, done: cleaned, reason }: { id: string; done: boolean; reason?: string }) => api.dayCheck(token, id, cleaned, reason),
    onSuccess: done,
  })
}

export function useSupervisorCancel() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => api.supervisorCancel(token, id, reason), onSuccess: done })
}

export function useCouldNotComplete() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => api.couldNotComplete(token, id, reason), onSuccess: done })
}

export function useAssignRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, worker }: { id: string; worker: Worker }) => api.assignRequest(token, id, worker), onSuccess: done })
}

export function usePostFeedback(id: string) {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: (message: string) => api.postFeedback(token, id, message),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.feedback(id) })
      qc.invalidateQueries({ queryKey: ['requests'] })
    },
  })
}

/** Re-renders every `ms` so "waiting 12 min" labels stay current. */
export function useNow(ms = 30_000) {
  const [now, setNow] = useState(() => Date.now())
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms)
    return () => clearInterval(t)
  }, [ms])
  return now
}
