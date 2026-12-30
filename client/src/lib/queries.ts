import { keepPreviousData, useInfiniteQuery, useMutation, useQueries, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { sendLists } from './importFile'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { hostelOf, isHostel, type Hostel } from '@/lib/blocks'
import { useDirectorBlock } from '@/lib/directorBlock'
import { localDate } from '@/lib/utils'
import type { ActivityQuery, CleaningRequest, StudentExport, NewBlock, NewRequestInput, ReportRange, FloorGroup, RoomLayout, StudentImportRow, Worker, StaffInput } from '@/lib/types'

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

/** Under 'requests', so answering or cancelling refreshes it too. */
export function useAlerts() {
  const token = useToken()
  return useQuery({ queryKey: ['requests', 'alerts'], queryFn: () => api.myAlerts(token), refetchInterval: 60_000 })
}

export function useRequest(id: string) {
  const token = useToken()
  return useQuery({ queryKey: keys.request(id), queryFn: () => api.getRequest(token, id), refetchInterval: LIVE })
}

/** The block the shared staff screens show: the supervisor's picked block (or all assigned), or the Superadmin's pick (undefined = all, MH or LH = that hostel). */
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

/** One day's booked requests, all of them: the main list stops at the latest 100. */
export function useDayRequests(date: string) {
  const token = useToken()
  const blockId = useStaffBlock()
  return useQuery({
    queryKey: [...keys.block, blockId ?? 'all', 'day', date],
    queryFn: async () => {
      const items: CleaningRequest[] = []
      for (let page = 1; ; page++) {
        const got = await api.findRequests(token, { page, date }, blockId)
        items.push(...got.items)
        if (got.items.length === 0 || items.length >= got.total) return items
      }
    },
    refetchInterval: LIVE,
  })
}

/** Older requests than the main list holds (`from` page 2), or every request of a room. Asked for page by page. */
export function useMoreRequests({ room, from, enabled }: { room?: string; from: number; enabled: boolean }) {
  const token = useToken()
  const blockId = useStaffBlock()
  return useInfiniteQuery({
    queryKey: [...keys.block, blockId ?? 'all', 'more', from, room ?? ''],
    queryFn: ({ pageParam }) => api.findRequests(token, { page: pageParam, room }, blockId),
    initialPageParam: from,
    getNextPageParam: (last, _all, page) => (last.items.length > 0 && page * 100 < last.total ? page + 1 : undefined),
    enabled,
    // New requests push older ones onto the next page, so what is loaded is read again.
    refetchInterval: 60_000,
  })
}

/** How many requests were cleaned and how many cancelled, all of them and not just the ones in the list. */
export function useClosedCounts() {
  const token = useToken()
  const blockId = useStaffBlock()
  return useQuery({ queryKey: [...keys.block, blockId ?? 'all', 'closed'], queryFn: () => api.closedCounts(token, blockId), refetchInterval: 60_000 })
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
        !blockId || isHostel(blockId) ? api.directorOverview(token, range, isHostel(blockId) ? blockId : undefined) : undefined,
        import('@/lib/report'),
      ])
      if (requests.length) report.downloadReport({ scope, insights, analytics, requests, blocks: overview?.blocks, blockTotals: overview?.totals })
      return requests.length
    },
  })
}

/** Every request between two India dates. The server sends a limited number at a time, so a full answer is asked for again in halves. */
async function allRequests(token: string, from: string, to: string): Promise<CleaningRequest[]> {
  const day = 86_400_000
  const span = Math.round((Date.parse(to) - Date.parse(from)) / day)
  const split = async () => {
    const mid = Date.parse(from) + Math.floor(span / 2) * day
    const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10)
    return [...(await allRequests(token, from, iso(mid))), ...(await allRequests(token, iso(mid + day), to))]
  }
  if (span > 360) return split()
  const rows = await api.supervisorReport(token, { from, to })
  return rows.length >= REPORT_ROW_LIMIT && span > 0 ? split() : rows
}

/** The whole year with names, before they are removed. `since` is when its first request was made. */
export function useDownloadYear() {
  const token = useToken()
  return useMutation({
    mutationFn: async (since: string | null) => {
      const today = localDate()
      const first = since ? localDate(0, new Date(since)) : today
      // A day more on each side, as this computer may not be on India time.
      const lastYear = localDate(-364)
      const range = { from: first > lastYear ? first : lastYear, to: today }
      const [students, requests, insights, analytics, overview, report] = await Promise.all([
        api.allStudents(token),
        allRequests(token, localDate(-1, new Date(first)), localDate(1)),
        api.supervisorInsights(token, range),
        api.supervisorAnalytics(token, range),
        api.directorOverview(token, range),
        import('@/lib/report'),
      ])
      report.downloadYear({ scope: 'All hostels', insights, analytics, requests, blocks: overview.blocks, blockTotals: overview.totals }, students)
    },
  })
}

export function useYearEnd() {
  const token = useToken()
  return useQuery({ queryKey: ['campus', 'year-end'], queryFn: () => api.yearEnd(token), staleTime: 0, retry: false })
}

/** Refreshes even when refused: a refusal means the number on screen was out of date. */
export function useEndYear() {
  const token = useToken()
  const done = useInvalidate(...CAMPUS)
  return useMutation({ mutationFn: (students: number) => api.endYear(token, students), onSettled: done })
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

/** Superadmin: every block side by side, or only the MH or LH ones. */
export function useDirectorOverview(range: ReportRange | null, hostel?: Hostel) {
  const token = useToken()
  return useQuery({ queryKey: ['requests', 'overview', range, hostel ?? 'all'], queryFn: () => api.directorOverview(token, range ?? NO_RANGE, hostel), enabled: !!range, refetchInterval: 60_000 })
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

/** Who lives in one room, turned off students too. */
export function useRoomStudents(roomId: string) {
  const token = useToken()
  return useQuery({ queryKey: ['students', 'room', roomId], queryFn: () => api.superadminStudents(token, { roomId, pageSize: 100 }).then((page) => page.items), retry: false })
}

/** An Excel of the students a block and search show, in the shape the import takes. Returns how many are in it. */
export function useDownloadStudents() {
  const token = useToken()
  return useMutation({
    mutationFn: async ({ q = '', block, noRoom }: { q?: string; block?: string; noRoom?: boolean }) => {
      const [all, report] = await Promise.all([api.allStudents(token), import('@/lib/report')])
      const text = q.trim().toLowerCase()
      const inBlock = (s: StudentExport) => (noRoom ? !s.roomNumber && s.isActive : !block || (!!s.blockName && (isHostel(block) ? hostelOf(s.blockName) === block : s.blockName === block)))
      // The same rules as the list: a full email or reg no, else a number means a room and the rest a name.
      const exact = all.filter((s) => text && [s.email, s.regNo].some((v) => v?.toLowerCase() === text))
      const found = (exact.length ? exact : all.filter((s) => (/\d/.test(text) && !noRoom ? (s.roomNumber ?? '') : s.name).toLowerCase().includes(text))).filter(inBlock)
      if (found.length) report.downloadStudents(found, noRoom ? 'No room' : (block ?? ''))
      return found.length
    },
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

/** The Google account the Superadmin signs in with. */
export function useOwnGoogle() {
  const token = useToken()
  return useQuery({ queryKey: ['own-google'], queryFn: () => api.ownGoogle(token) })
}

export function useLinkGoogle() {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: ({ credential, password }: { credential: string; password: string }) => api.linkGoogle(token, credential, password),
    onSuccess: (email) => qc.setQueryData(['own-google'], email),
  })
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

/**
 * Renames several blocks, then refreshes the lists once and waits for them. Refreshing after every
 * block made four calls each, enough to hit the server's limit of 100 a minute.
 */
export function useRenameBlocks() {
  const token = useToken()
  const qc = useQueryClient()
  return useMutation({
    mutationFn: async (blocks: { id: string; name: string }[]) => {
      for (const b of blocks) await api.renameBlock(token, b.id, b.name)
    },
    // Also when one is refused: the ones before it were renamed.
    onSettled: () => Promise.all(CAMPUS.map((p) => qc.invalidateQueries({ queryKey: [p] }))),
  })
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

export function useEditLayout(blockId: string) {
  const token = useToken()
  const done = useInvalidate(...CAMPUS)
  return useMutation({ mutationFn: (layout: RoomLayout) => api.editLayout(token, blockId, layout), onSuccess: done })
}

export function useSetGroundFloor(blockId: string) {
  const token = useToken()
  const done = useInvalidate(...CAMPUS)
  return useMutation({ mutationFn: (floorOf101: 0 | 1) => api.setGroundFloor(token, blockId, floorOf101), onSuccess: done })
}

export function useSaveFloorGroups(blockId: string) {
  const token = useToken()
  const done = useInvalidate('campus', 'requests')
  return useMutation({ mutationFn: (groups: FloorGroup[]) => api.saveFloorGroups(token, blockId, groups), onSuccess: done })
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

/** Who can go to these requests (all of one block): someone is busy if they already have a room in any of the slots. */
export function useStaffFor(requests: CleaningRequest[]) {
  const token = useToken()
  const blockId = requests[0]!.blockId
  const slots = [...new Map(requests.map((r) => [`${r.slotDate?.slice(0, 10)} ${r.slotStart}`, r.slotDate && r.slotStart ? { date: r.slotDate.slice(0, 10), start: r.slotStart } : undefined])).values()]
  return useQueries({
    queries: slots.map((slot) => ({ queryKey: ['staff', 'pick', blockId, slot], queryFn: () => api.supervisorCleaners(token, blockId, slot), // Always asked again: someone else may have just been given a room in the same slot.
      staleTime: 0 })),
    combine: (all) => {
      const lists = all.map((q) => q.data)
      return {
        isLoading: all.some((q) => q.isLoading),
        people: (lists.find(Boolean) ?? []).map((p) => {
          const each = lists.flatMap((l) => l?.find((x) => x.id === p.id) ?? [])
          return { ...p, busy: each.some((x) => x.busy) ? true : p.busy }
        }),
      }
    },
  })
}

export function useDeleteRoom() {
  const token = useToken()
  const done = useInvalidate('campus')
  return useMutation({ mutationFn: (id: string) => api.deleteRoom(token, id), onSuccess: done })
}

/**
 * Call once after the last part of an import. Refreshing after every part would use up the
 * calls the server allows per minute and stop a big file halfway.
 */
export function useSendLists() {
  const token = useToken()
  return (input: Omit<Parameters<typeof sendLists>[0], 'api' | 'token'>) => sendLists({ api, token, ...input })
}

export const useImportFinished = () => useInvalidate(...CAMPUS, 'students', 'requests')

export function useActivityLog(query: Omit<ActivityQuery, 'before'>) {
  const token = useToken()
  return useInfiniteQuery({
    queryKey: ['campus', 'activity', query.kind ?? '', query.q ?? ''],
    queryFn: ({ pageParam }) => api.superadminAuditLogs(token, { ...query, before: pageParam }),
    initialPageParam: undefined as string | undefined,
    getNextPageParam: (last) => (last.more ? last.items.at(-1)?.id : undefined),
    placeholderData: keepPreviousData,
  })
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

export function useReassignRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, worker }: { id: string; worker: Worker }) => api.reassignRequest(token, id, worker), onSuccess: done })
}

/** One after the other, so one room that fails does not stop the rest. Answers with the ones that failed. */
export function useAssignMany() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({
    mutationFn: async ({ requests, worker }: { requests: CleaningRequest[]; worker: Worker }) => {
      const failed: { request: CleaningRequest; reason: string }[] = []
      for (const request of requests) {
        try {
          await api.assignRequest(token, request.id, worker)
        } catch (err) {
          failed.push({ request, reason: (err as Error).message })
        }
      }
      return failed
    },
    onSettled: done,
  })
}

export function useChangePassword() {
  const token = useToken()
  return useMutation({ mutationFn: ({ current, next }: { current: string; next: string }) => api.changePassword(current, next, token) })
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

/** Good and bad student messages for the supervisor's Feedback tab. */
export function useSupervisorFeedback() {
  const token = useToken()
  const blockId = useStaffBlock()
  return useQuery({ queryKey: [...keys.block, blockId ?? 'all', 'feedback'], queryFn: () => api.supervisorFeedback(token, blockId), refetchInterval: 60_000 })
}
