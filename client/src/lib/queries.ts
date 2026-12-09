import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useEffect, useState } from 'react'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import type { NewRequestInput, RequestStatus } from '@/lib/types'

const LIVE = 15_000 // refresh lists every 15 s so new requests show up without reloading

function useToken() {
  const { session } = useAuth()
  return session?.token ?? ''
}

export const keys = {
  mine: ['requests', 'mine'] as const,
  request: (id: number) => ['requests', 'one', id] as const,
  block: (status?: RequestStatus) => ['requests', 'block', status ?? 'all'] as const,
  feedback: (id: number) => ['feedback', id] as const,
  blocks: ['blocks'] as const,
}

export const useBlocks = () => useQuery({ queryKey: keys.blocks, queryFn: () => api.getBlocks(), staleTime: Infinity })

export function useMyRequests() {
  const token = useToken()
  return useQuery({ queryKey: keys.mine, queryFn: () => api.myRequests(token), refetchInterval: LIVE })
}

export function useRequest(id: number) {
  const token = useToken()
  return useQuery({ queryKey: keys.request(id), queryFn: () => api.getRequest(token, id), refetchInterval: LIVE })
}

export function useBlockRequests(status?: RequestStatus) {
  const token = useToken()
  return useQuery({ queryKey: keys.block(status), queryFn: () => api.supervisorRequests(token, status), refetchInterval: LIVE })
}

export function useFeedback(id: number) {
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
  return useMutation({ mutationFn: (id: number) => api.confirmRequest(token, id), onSuccess: done })
}

export function useAssignRequest() {
  const token = useToken()
  const done = useInvalidateRequests()
  return useMutation({ mutationFn: (id: number) => api.assignRequest(token, id), onSuccess: done })
}

export function usePostFeedback(id: number) {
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
