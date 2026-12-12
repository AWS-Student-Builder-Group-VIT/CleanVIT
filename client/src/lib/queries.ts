import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import type { Insights, NewRequestInput, RatingInput } from '@/lib/types'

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

export function useMyRequests() {
  const token = useToken()
  return useQuery({ queryKey: keys.mine, queryFn: () => api.myRequests(token), refetchInterval: LIVE })
}

export function useRequest(id: string) {
  const token = useToken()
  return useQuery({ queryKey: keys.request(id), queryFn: () => api.getRequest(token, id), refetchInterval: LIVE })
}

/** All requests in the supervisor's block; pages filter by tab. */
export function useBlockRequests() {
  const token = useToken()
  return useQuery({ queryKey: keys.block, queryFn: () => api.supervisorRequests(token), refetchInterval: LIVE })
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

/** Downloads the block's Excel report. The file-writing code loads only when first used. */
export function useDownloadReport() {
  const token = useToken()
  return useMutation({
    mutationFn: async ({ days, block, insights }: { days: 7 | 30; block: string; insights: Insights }) => {
      const [requests, report] = await Promise.all([api.supervisorReport(token, days), import('@/lib/report')])
      report.downloadReport(block, insights, requests)
    },
  })
}

/** Block numbers for the Stats page; refreshed every few minutes. */
export function useInsights(days: 7 | 30) {
  const token = useToken()
  return useQuery({ queryKey: ['requests', 'insights', days], queryFn: () => api.supervisorInsights(token, days), refetchInterval: 5 * 60_000 })
}

export function useCancelRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: (id: string) => api.cancelRequest(token, id), onSuccess: done })
}

export function useCouldNotComplete() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: ({ id, reason }: { id: string; reason: string }) => api.couldNotComplete(token, id, reason), onSuccess: done })
}

export function useAssignRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: (id: string) => api.assignRequest(token, id), onSuccess: done })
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
