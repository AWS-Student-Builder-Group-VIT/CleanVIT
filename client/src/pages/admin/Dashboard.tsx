import { useState } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { Activity, Clock, Layers, LogOut, Plus, Shield, Users } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { useAuth } from '@/lib/auth'
import { Logo } from '@/components/ui'

type Tab = 'overview' | 'users' | 'floors' | 'slots' | 'audit'

export default function SuperadminDashboard() {
  const { session, signOut } = useAuth()
  const qc = useQueryClient()
  const token = session?.token ?? ''
  const [tab, setTab] = useState<Tab>('overview')

  const [cleanerName, setCleanerName] = useState('')
  const [cleanerUsername, setCleanerUsername] = useState('')
  const [cleanerBlockId, setCleanerBlockId] = useState('')

  const [fgBlockId, setFgBlockId] = useState('A')
  const [fgName, setFgName] = useState('Floors 2-4')
  const [fgMin, setFgMin] = useState(2)
  const [fgMax, setFgMax] = useState(4)
  const [fgCap, setFgCap] = useState(5)

  const { data: blocks = [] } = useQuery({ queryKey: ['blocks'], queryFn: () => api.getBlocks() })
  const { data: analytics } = useQuery({
    queryKey: ['sa-analytics', token],
    queryFn: () => api.superadminAnalytics(token),
    enabled: !!token,
  })
  const { data: users = [] } = useQuery({
    queryKey: ['sa-users', token],
    queryFn: () => api.superadminUsers(token),
    enabled: !!token && tab === 'users',
  })
  const { data: floorGroups = [] } = useQuery({
    queryKey: ['sa-floor-groups', token],
    queryFn: () => api.superadminFloorGroups(token),
    enabled: !!token && tab === 'floors',
  })
  const { data: timeSlots = [] } = useQuery({
    queryKey: ['sa-time-slots', token],
    queryFn: () => api.superadminTimeSlots(token),
    enabled: !!token && tab === 'slots',
  })
  const { data: auditLogs = [] } = useQuery({
    queryKey: ['sa-audit', token],
    queryFn: () => api.superadminAuditLogs(token),
    enabled: !!token && tab === 'audit',
  })

  const createCleaner = useMutation({
    mutationFn: () =>
      api.superadminCreateCleaner(token, {
        name: cleanerName.trim(),
        username: cleanerUsername.trim(),
        blockId: cleanerBlockId || null,
      }),
    onSuccess: (res) => {
      toast.success(`Cleaner created. Temp password: ${res.temporaryPassword}`)
      setCleanerName('')
      setCleanerUsername('')
      void qc.invalidateQueries({ queryKey: ['sa-users'] })
      void qc.invalidateQueries({ queryKey: ['sa-analytics'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const toggleUser = useMutation({
    mutationFn: ({ id, isActive }: { id: string; isActive: boolean }) => api.superadminToggleUser(token, id, isActive),
    onSuccess: () => {
      toast.success('User status updated')
      void qc.invalidateQueries({ queryKey: ['sa-users'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  const saveFloorGroup = useMutation({
    mutationFn: () =>
      api.superadminUpsertFloorGroup(token, {
        blockId: fgBlockId,
        name: fgName,
        minFloor: fgMin,
        maxFloor: fgMax,
        maxCapacity: fgCap,
        isActive: true,
      }),
    onSuccess: () => {
      toast.success('Floor group saved')
      void qc.invalidateQueries({ queryKey: ['sa-floor-groups'] })
    },
    onError: (e: Error) => toast.error(e.message),
  })

  return (
    <div className="min-h-dvh bg-stone-50 text-stone-900">
      <header className="border-b border-stone-200 bg-white px-4 py-3">
        <div className="mx-auto flex max-w-6xl items-center justify-between">
          <div className="flex items-center gap-3">
            <Logo className="size-8" />
            <div>
              <div className="text-sm font-bold text-stone-900">CleanVIT 2.0 · Superadmin</div>
              <div className="text-xs text-stone-500">Campus Operations Control Plane</div>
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

      <div className="mx-auto max-w-6xl p-4 md:p-6">
        <nav className="mb-6 flex flex-wrap gap-2 border-b border-stone-200 pb-3">
          {(
            [
              ['overview', 'Overview', Activity],
              ['users', 'Users & Cleaners', Users],
              ['floors', 'Floor Groups', Layers],
              ['slots', 'Time Slots', Clock],
              ['audit', 'Audit Logs', Shield],
            ] as const
          ).map(([id, label, Icon]) => (
            <button
              key={id}
              type="button"
              onClick={() => setTab(id)}
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
                tab === id ? 'bg-[#D85A30] text-white' : 'bg-white text-stone-700 border border-stone-200 hover:bg-stone-100'
              }`}
            >
              <Icon className="size-3.5" /> {label}
            </button>
          ))}
        </nav>

        {tab === 'overview' && analytics && (
          <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
            {[
              ['Total Requests', analytics.totalRequests],
              ['Open / Active', analytics.pendingRequests],
              ['Completed', analytics.completedRequests],
              ['Uncleaned Reports', analytics.reportedUncleaned],
              ['Active Cleaners', analytics.activeCleaners],
              ['Supervisors', analytics.activeSupervisors],
            ].map(([label, val]) => (
              <div key={String(label)} className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="text-xs text-stone-500">{label}</div>
                <div className="mt-1 text-2xl font-bold text-stone-900">{val}</div>
              </div>
            ))}
          </div>
        )}

        {tab === 'users' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-stone-200 bg-white p-4">
              <h3 className="mb-3 text-sm font-semibold">Provision New Cleaner</h3>
              <div className="grid gap-3 sm:grid-cols-4">
                <input
                  value={cleanerName}
                  onChange={(e) => setCleanerName(e.target.value)}
                  placeholder="Full name (e.g. Ramesh Kumar)"
                  className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
                <input
                  value={cleanerUsername}
                  onChange={(e) => setCleanerUsername(e.target.value)}
                  placeholder="Username (e.g. cleanRamesh)"
                  className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
                />
                <select
                  value={cleanerBlockId}
                  onChange={(e) => setCleanerBlockId(e.target.value)}
                  className="rounded-lg border border-stone-300 px-3 py-2 text-sm"
                >
                  <option value="">All blocks</option>
                  {blocks.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <button
                  type="button"
                  disabled={!cleanerName.trim() || !cleanerUsername.trim() || createCleaner.isPending}
                  onClick={() => createCleaner.mutate()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#D85A30] px-4 py-2 text-sm font-semibold text-white disabled:opacity-50"
                >
                  <Plus className="size-4" /> Create Cleaner
                </button>
              </div>
            </div>

            <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
              <table className="w-full text-left text-sm">
                <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                  <tr>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Username / Email</th>
                    <th className="px-4 py-3">Block</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-stone-100">
                  {users.map((u) => (
                    <tr key={u.id}>
                      <td className="px-4 py-3 font-medium">{u.name}</td>
                      <td className="px-4 py-3 uppercase text-xs font-semibold">{u.role}</td>
                      <td className="px-4 py-3 text-stone-600">{u.username ?? '—'}</td>
                      <td className="px-4 py-3 text-stone-600">{u.blockName ?? 'All'}</td>
                      <td className="px-4 py-3">
                        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${u.isActive ? 'bg-emerald-50 text-emerald-700' : 'bg-stone-100 text-stone-500'}`}>
                          {u.isActive ? 'Active' : 'Disabled'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <button
                          type="button"
                          onClick={() => toggleUser.mutate({ id: u.id, isActive: !u.isActive })}
                          className="text-xs font-semibold text-[#D85A30] hover:underline"
                        >
                          {u.isActive ? 'Deactivate' : 'Activate'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}

        {tab === 'floors' && (
          <div className="space-y-6">
            <div className="rounded-xl border border-stone-200 bg-white p-4">
              <h3 className="mb-3 text-sm font-semibold">Configure 3-Floor Group Capacity</h3>
              <div className="grid gap-3 sm:grid-cols-6">
                <select value={fgBlockId} onChange={(e) => setFgBlockId(e.target.value)} className="rounded-lg border border-stone-300 px-3 py-2 text-sm">
                  {blocks.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
                <input value={fgName} onChange={(e) => setFgName(e.target.value)} placeholder="Group name" className="rounded-lg border border-stone-300 px-3 py-2 text-sm" />
                <input type="number" value={fgMin} onChange={(e) => setFgMin(Number(e.target.value))} placeholder="Min floor" className="rounded-lg border border-stone-300 px-3 py-2 text-sm" />
                <input type="number" value={fgMax} onChange={(e) => setFgMax(Number(e.target.value))} placeholder="Max floor" className="rounded-lg border border-stone-300 px-3 py-2 text-sm" />
                <input type="number" value={fgCap} onChange={(e) => setFgCap(Number(e.target.value))} placeholder="Max capacity" className="rounded-lg border border-stone-300 px-3 py-2 text-sm" />
                <button type="button" onClick={() => saveFloorGroup.mutate()} className="rounded-lg bg-[#D85A30] px-4 py-2 text-sm font-semibold text-white">
                  Save Group
                </button>
              </div>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              {floorGroups.map((g) => (
                <div key={g.id} className="rounded-xl border border-stone-200 bg-white p-4">
                  <div className="text-xs font-semibold text-stone-500">Block {g.blockId}</div>
                  <div className="text-base font-bold">{g.name}</div>
                  <div className="mt-1 text-xs text-stone-600">Floors {g.minFloor}–{g.maxFloor} · Max {g.maxCapacity} requests / slot</div>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'slots' && (
          <div className="grid gap-3 sm:grid-cols-4">
            {timeSlots.map((s) => (
              <div key={s.id} className="rounded-xl border border-stone-200 bg-white p-4">
                <div className="text-sm font-bold">{s.label}</div>
                <div className="mt-1 text-xs text-stone-500">{s.durationMinutes} min · {s.isActive ? 'Active' : 'Disabled'}</div>
              </div>
            ))}
          </div>
        )}

        {tab === 'audit' && (
          <div className="overflow-hidden rounded-xl border border-stone-200 bg-white">
            <table className="w-full text-left text-sm">
              <thead className="bg-stone-50 text-xs uppercase text-stone-500">
                <tr>
                  <th className="px-4 py-3">Action</th>
                  <th className="px-4 py-3">Target</th>
                  <th className="px-4 py-3">Time</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-stone-100">
                {auditLogs.map((a) => (
                  <tr key={a.id}>
                    <td className="px-4 py-3 font-mono text-xs font-semibold">{a.action}</td>
                    <td className="px-4 py-3 text-stone-600">{a.target ?? '—'}</td>
                    <td className="px-4 py-3 text-xs text-stone-500">{new Date(a.at).toLocaleString()}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  )
}
