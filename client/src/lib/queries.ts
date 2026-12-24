import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { useDirectorBlock } from '@/lib/directorBlock'
import type { NewBlock, NewRequestInput, ReportRange, SlotLimit, StudentImportRow, Worker, RoomImportRow, StaffInput } from '@/lib/types'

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

/** All requests in the supervisor's block, or all their blocks; the page filters by tab. */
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
  return useMutation({ mutationFn: (id: string) => api.confirmRequest(token, id), onSuccess: done })
}

/** The server sends at most this many requests in one Excel report (oldest first). */
export const REPORT_ROW_LIMIT = 5_000

/**
 * Downloads the Excel report for any dates: every sheet is fetched for the same range and block.
 * Resolves to how many requests it lists. The file-writing code loads only when first used.
 */
export function useDownloadReport() {
  const token = useToken()
  return useMutation({
    mutationFn: async ({ range, scope, blockId }: { range: ReportRange; scope: string; blockId?: string }) => {
      const [requests, insights, analytics, overview, report] = await Promise.all([
        api.supervisorReport(token, range, blockId),
        api.supervisorInsights(token, range, blockId),
        api.supervisorAnalytics(token, range, blockId),
        blockId ? undefined : api.directorOverview(token, range),
        import('@/lib/report'),
      ])
      if (requests.length) report.downloadReport({ scope, insights, analytics, requests, blocks: overview?.blocks, blockTotals: overview?.totals })
      return requests.length
    },
  })
}

/** `null` = the dates picked are not usable yet, so nothing is loaded. */
const NO_RANGE: ReportRange = { days: 1 }

/** Endings, days and hours for the picked block (or all); refreshed every few minutes. */
export function useInsights(range: ReportRange | null) {
  const token = useToken()
  const blockId = useStaffBlock()
  return useQuery({ queryKey: ['requests', 'insights', range, blockId ?? 'all'], queryFn: () => api.supervisorInsights(token, range ?? NO_RANGE, blockId), enabled: !!range, refetchInterval: 5 * 60_000 })
}

export function useOperationsAnalytics(range: ReportRange | null) {
  const token = useToken()
  const blockId = useStaffBlock()
  return useQuery({ queryKey: ['requests', 'analytics', range, blockId ?? 'all'], queryFn: () => api.supervisorAnalytics(token, range ?? NO_RANGE, blockId), enabled: !!range, refetchInterval: 5 * 60_000 })
}

/** Superadmin: every block side by side. */
export function useDirectorOverview(range: ReportRange | null) {
  const token = useToken()
  return useQuery({ queryKey: ['requests', 'overview', range], queryFn: () => api.directorOverview(token, range ?? NO_RANGE), enabled: !!range, refetchInterval: 60_000 })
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

export function useSuperadminStudents(params: { q?: string; blockId?: string; noRoom?: boolean; page?: number; pageSize?: number } = {}) {
  const token = useToken()
  return useQuery({
    queryKey: ['students', params.q ?? '', params.blockId ?? '', !!params.noRoom, params.page ?? 1, params.pageSize ?? 50],
    queryFn: () => api.superadminStudents(token, params),
    placeholderData: keepPreviousData,
  })
}

export function useCreateSuperadminStudent() {
  const token = useToken()
  const done = useInvalidate('students', 'requests', 'campus')
  return useMutation({
    mutationFn: (input: { name: string; email: string; regNo?: string; block: string; room: string }) => api.superadminCreateStudent(token, input),
    onSuccess: done,
  })
}

export function useUpdateSuperadminStudent() {
  const token = useToken()
  const done = useInvalidate('students', 'requests', 'campus')
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name?: string; email?: string; regNo?: string; block?: string; room?: string; isActive?: boolean } }) =>
      api.superadminUpdateStudent(token, id, input),
    onSuccess: done,
  })
}

export function useDeleteSuperadminStudent() {
  const token = useToken()
  const done = useInvalidate('students', 'requests', 'campus')
  return useMutation({ mutationFn: (id: string) => api.superadminDeleteStudent(token, id), onSuccess: done })
}

export function useSuperadminImportStudents() {
  const token = useToken()
  return useMutation({ mutationFn: (rows: StudentImportRow[]) => api.superadminImportStudents(token, rows) })
}

export function useSuperadminSupervisors() {
  const token = useToken()
  return useQuery({ queryKey: ['staff', 'superadmin-supervisors'], queryFn: () => api.superadminSupervisors(token) })
}

export function useCreateSuperadminSupervisor() {
  const token = useToken()
  const done = useInvalidate('staff', 'requests', 'campus')
  return useMutation({
    mutationFn: (input: { name: string; username: string; email?: string; blockIds: string[] }) => api.superadminCreateSupervisor(token, input),
    onSuccess: done,
  })
}

export function useUpdateSuperadminSupervisor() {
  const token = useToken()
  const done = useInvalidate('staff', 'requests', 'campus')
  return useMutation({
    mutationFn: ({ id, input }: { id: string; input: { name?: string; email?: string; blockIds?: string[]; isActive?: boolean } }) =>
      api.superadminUpdateSupervisor(token, id, input),
    onSuccess: done,
  })
}

export function useDeleteSuperadminSupervisor() {
  const token = useToken()
  const done = useInvalidate('staff', 'requests', 'campus')
  return useMutation({ mutationFn: (id: string) => api.superadminDeleteSupervisor(token, id), onSuccess: done })
}

// ---------- Campus setup ----------

const CAMPUS = ['campus', 'blocks', 'staff', 'students', 'requests']

export function useCampus() {
  const token = useToken()
  return useQuery({ queryKey: ['campus', 'blocks'], queryFn: () => api.campus(token) })
}

/** Block names for the sign-in page. Until the server answers, the usual ten are shown. */
export const useBlockNames = () => useQuery({ queryKey: ['blocks', 'names'], queryFn: () => api.blockNames(), staleTime: 60_000, retry: 1 })

export function useBlockRooms(blockId: string) {
  const token = useToken()
  return useQuery({ queryKey: ['campus', 'rooms', blockId], queryFn: () => api.blockRooms(token, blockId), enabled: !!blockId })
}

export function useCreateBlock() {
  const token = useToken()
  const done = useInvalidate(...CAMPUS)
  return useMutation({ mutationFn: (input: NewBlock) => api.createBlock(token, input), onSuccess: done })
}

export function useRenameBlock() {
  const token = useToken()
  const done = useInvalidate(...CAMPUS)
  return useMutation({ mutationFn: ({ id, name }: { id: string; name: string }) => api.renameBlock(token, id, name), onSuccess: done })
}

/** Refreshes even when refused: a refusal means the counts on screen were out of date. */
export function useDeleteBlock() {
  const token = useToken()
  const done = useInvalidate(...CAMPUS)
  return useMutation({ mutationFn: (id: string) => api.deleteBlock(token, id), onSettled: done })
}

export function useReopenBlock() {
  const token = useToken()
  const done = useInvalidate(...CAMPUS)
  return useMutation({ mutationFn: (id: string) => api.reopenBlock(token, id), onSuccess: done })
}

export function useAddRooms(blockId: string) {
  const token = useToken()
  const done = useInvalidate('campus')
  return useMutation({ mutationFn: ({ numbers, beds }: { numbers: string[]; beds?: number }) => api.addRooms(token, blockId, numbers, beds), onSuccess: done })
}

export function useSetBeds(blockId: string) {
  const token = useToken()
  const done = useInvalidate('campus')
  return useMutation({ mutationFn: ({ numbers, beds }: { numbers: string[]; beds: number }) => api.setBeds(token, blockId, numbers, beds), onSuccess: done })
}

/** The cleaning staff list, for the Superadmin to edit. */
export function useStaff() {
  const token = useToken()
  return useQuery({ queryKey: ['staff', 'cleaning'], queryFn: () => api.staff(token) })
}

export function useSaveStaff() {
  const token = useToken()
  const done = useInvalidate('staff', 'campus')
  return useMutation({ mutationFn: ({ id, input }: { id?: string; input: StaffInput }) => api.saveStaff(token, id, input), onSuccess: done })
}

/** Who a supervisor can send to this block. */
export function useBlockStaff(blockId: string) {
  const token = useToken()
  return useQuery({ queryKey: ['staff', 'pick', blockId], queryFn: () => api.supervisorCleaners(token, blockId) })
}

export function useDeleteRoom() {
  const token = useToken()
  const done = useInvalidate('campus')
  return useMutation({ mutationFn: (id: string) => api.deleteRoom(token, id), onSuccess: done })
}

export function useSaveSlotLimit(blockId: string) {
  const token = useToken()
  const done = useInvalidate('campus')
  return useMutation({ mutationFn: (limit: SlotLimit) => api.superadminUpsertFloorGroup(token, { ...limit, blockId, isActive: true }), onSuccess: done })
}

export function useCampusImportRooms() {
  const token = useToken()
  return useMutation({
    mutationFn: ({ rows, addBlocks }: { rows: RoomImportRow[]; addBlocks: boolean }) => api.campusImportRooms(token, rows, addBlocks),
  })
}

/**
 * Call once after the last part of an import. Refreshing after every part would use up the
 * calls the server allows per minute and stop a big file halfway.
 */
export const useImportFinished = () => useInvalidate(...CAMPUS, 'students', 'requests')

export function useActivityLog() {
  const token = useToken()
  return useQuery({ queryKey: ['campus', 'activity'], queryFn: () => api.superadminAuditLogs(token) })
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
