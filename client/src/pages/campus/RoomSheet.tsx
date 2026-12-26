import { LayoutGrid, Pencil, Plus, Power, Trash2 } from 'lucide-react'
import { useState } from 'react'
import { toast } from 'sonner'
import { floorName } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { useBlocks, useDeleteRoom, useRoomStudents, useUpdateSuperadminStudent } from '@/lib/queries'
import type { Block, CampusRoom, StudentAccount } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, ErrorNote, Spinner } from '@/components/ui'
import { ConfirmSheet, FormSheet, type Ask } from './parts'
import { StudentForm } from './StudentsPanel'

/** One room: who lives there, with moving and adding. Mounted while it is open. */
export default function RoomSheet({ block, room, onEditLayout, onClose }: { block: Block; room: CampusRoom; onEditLayout: () => void; onClose: () => void }) {
  const { data, isLoading, error } = useRoomStudents(room.id)
  const blocks = useBlocks().data ?? []
  const update = useUpdateSuperadminStudent()
  const remove = useDeleteRoom()
  /** The form takes the place of the list, so there is never a sheet on top of a sheet. */
  const [form, setForm] = useState<{ student: StudentAccount | null } | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)
  const people = [...(data ?? [])].sort((a, b) => Number(b.isActive) - Number(a.isActive) || a.name.localeCompare(b.name))
  const living = data ? people.filter((s) => s.isActive).length : room.students
  const full = room.beds !== null && living >= room.beds

  const turnOn = (s: StudentAccount) =>
    update.mutate({ id: s.id, input: { isActive: true } }, { onSuccess: () => toast.success(t('{name} turned on', { name: s.name })), onError: (e) => toast.error(e.message) })
  const askDelete = () =>
    setAsk({
      title: t('Delete room {room}?', { room: room.number }),
      body: t('Nobody lives here and it was never cleaned, so it is removed for good.'),
      action: t('Delete'),
      danger: true,
      run: () =>
        remove.mutateAsync(room.id).then(() => {
          toast.success(t('Room {room} deleted', { room: room.number }))
          onClose()
        }),
    })

  if (ask) return <ConfirmSheet ask={ask} onClose={() => setAsk(null)} />
  if (form) {
    return (
      <FormSheet open title={form.student ? t('Edit or move {name}', { name: form.student.name }) : t('Add student to {room}', { room: room.number })} onClose={() => setForm(null)}>
        <StudentForm student={form.student} blocks={blocks} startBlock={block.id} startRoom={room.number} onDone={() => setForm(null)} />
      </FormSheet>
    )
  }
  return (
    <FormSheet open title={t('{block}, room {room}', { block: block.name, room: room.number })} onClose={onClose}>
      <p className="text-sm text-muted">
        {[floorName(room.floor), room.type, room.beds === null ? t('No bed count yet') : t('{n} of {beds} beds taken', { n: living, beds: room.beds })].filter(Boolean).join(' · ')}
      </p>
      {isLoading ? (
        <Spinner />
      ) : error ? (
        <div className="mt-3"><ErrorNote message={error.message} /></div>
      ) : people.length === 0 ? (
        <p className="mt-3 rounded-2xl bg-sand p-4 text-center text-sm text-muted">{t('Nobody lives here.')}</p>
      ) : (
        <ul className="mt-3 space-y-2">
          {people.map((s) => (
            <li key={s.id} className={cn('rounded-2xl p-3 ring-1 ring-line', !s.isActive && 'opacity-70')}>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                <span className="font-bold">{s.name}</span>
                {s.regNo && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{s.regNo}</span>}
                {!s.isActive && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{t('Turned off')}</span>}
              </div>
              <div className="truncate text-sm text-muted">{s.email ?? t('No email')}</div>
              <div className="mt-2 flex gap-2">
                <Button size="sm" variant="secondary" className="flex-1 whitespace-nowrap" onClick={() => setForm({ student: s })}>
                  <Pencil className="size-4" aria-hidden />
                  {t('Edit or move')}
                </Button>
                {!s.isActive && (
                  <Button size="sm" variant="soft" className="flex-1 whitespace-nowrap" disabled={update.isPending} onClick={() => turnOn(s)}>
                    <Power className="size-4" aria-hidden />
                    {t('Turn on')}
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}
      <div className="mt-4 flex flex-wrap gap-2">
        {!error && (
          <Button size="sm" className="w-auto" disabled={full || isLoading} onClick={() => setForm({ student: null })}>
            <Plus className="size-4" aria-hidden />
            {full ? t('Room is full') : t('Add student')}
          </Button>
        )}
        <Button size="sm" variant="secondary" className="w-auto" onClick={onEditLayout}>
          <LayoutGrid className="size-4" aria-hidden />
          {t('Edit room')}
        </Button>
        {!room.used && (
          <Button size="sm" variant="ghost" className="w-auto text-red-600 hover:bg-red-50" onClick={askDelete}>
            <Trash2 className="size-4" aria-hidden />
            {t('Delete room')}
          </Button>
        )}
      </div>
    </FormSheet>
  )
}
