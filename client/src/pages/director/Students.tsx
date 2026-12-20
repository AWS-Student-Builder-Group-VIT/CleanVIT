import { Pencil, Plus, Search, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import {
  useBlocks,
  useCreateSuperadminStudent,
  useDeleteSuperadminStudent,
  useSuperadminStudents,
  useUpdateSuperadminStudent,
} from '@/lib/queries'
import type { StudentAccount } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, Card, ErrorNote, Input, Page, Spinner } from '@/components/ui'

/** Superadmin: manage registered students and their block/room allocations. */
export default function Students() {
  const [q, setQ] = useState('')
  const [blockFilter, setBlockFilter] = useState('')
  const { data, isLoading, error } = useSuperadminStudents({ q: q.trim() || undefined, blockId: blockFilter || undefined, pageSize: 100 })
  const blocks = useBlocks().data ?? []
  const create = useCreateSuperadminStudent()
  const update = useUpdateSuperadminStudent()
  const remove = useDeleteSuperadminStudent()

  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<StudentAccount | null>(null)
  const [form, setForm] = useState({ name: '', email: '', regNo: '', block: '', room: '' })
  const [formError, setFormError] = useState('')

  const openAdd = () => {
    setEditing(null)
    setForm({ name: '', email: '', regNo: '', block: blocks[0]?.name.replace('-block', '') ?? '', room: '' })
    setFormError('')
    setAdding(true)
  }

  const openEdit = (s: StudentAccount) => {
    setAdding(false)
    setEditing(s)
    setForm({
      name: s.name,
      email: s.email ?? '',
      regNo: s.regNo ?? '',
      block: (s.blockName ?? '').replace('-block', ''),
      room: s.roomNumber ?? '',
    })
    setFormError('')
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || !form.email.trim() || !form.block.trim() || !form.room.trim()) {
      return setFormError(t('Fill in name, email, block, and room.'))
    }
    setFormError('')
    if (editing) {
      update.mutate(
        {
          id: editing.id,
          input: {
            name: form.name.trim(),
            email: form.email.trim().toLowerCase(),
            regNo: form.regNo.trim() || undefined,
            block: form.block.trim(),
            room: form.room.trim().toUpperCase(),
          },
        },
        {
          onSuccess: () => {
            toast.success(t('Student updated'))
            setEditing(null)
          },
          onError: (err) => setFormError(err.message),
        },
      )
    } else {
      create.mutate(
        {
          name: form.name.trim(),
          email: form.email.trim().toLowerCase(),
          regNo: form.regNo.trim() || undefined,
          block: form.block.trim(),
          room: form.room.trim().toUpperCase(),
        },
        {
          onSuccess: () => {
            toast.success(t('Student added'))
            setAdding(false)
          },
          onError: (err) => setFormError(err.message),
        },
      )
    }
  }

  const doDelete = (s: StudentAccount) => {
    if (!window.confirm(t('Delete {name}? They will no longer be able to sign in.', { name: s.name }))) return
    remove.mutate(s.id, {
      onSuccess: () => toast.success(t('Student deleted')),
      onError: (err) => toast.error(err.message),
    })
  }

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex flex-wrap items-center gap-3 pt-6 md:pt-10">
        <div className="flex-1">
          <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('Students')}</h1>
          <p className="text-sm text-muted">{t('Add, edit, or remove students and allocate their block and room.')}</p>
        </div>
        {!adding && !editing && (
          <Button size="sm" className="w-auto" onClick={openAdd}>
            <Plus className="size-4" aria-hidden />
            {t('Add student')}
          </Button>
        )}
      </header>

      {(adding || editing) && (
        <Card className="mt-6 max-w-3xl">
          <form onSubmit={submit} className="space-y-3">
            <div className="flex items-center justify-between">
              <h2 className="font-bold">{editing ? t('Edit student') : t('Add student')}</h2>
              <button type="button" onClick={() => (setAdding(false), setEditing(null))} className="grid size-8 place-items-center rounded-full text-muted hover:bg-sand">
                <X className="size-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block text-sm font-semibold">
                {t('Name')}
                <Input className="mt-1 font-normal" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Rahul Kumar" />
              </label>
              <label className="block text-sm font-semibold">
                {t('VIT email')}
                <Input className="mt-1 font-normal" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="rahul.kumar2023@vitstudent.ac.in" />
              </label>
              <label className="block text-sm font-semibold">
                {t('Reg No (optional)')}
                <Input className="mt-1 font-normal" value={form.regNo} onChange={(e) => setForm((f) => ({ ...f, regNo: e.target.value }))} placeholder="23BCE1001" />
              </label>
              <div className="grid grid-cols-2 gap-2">
                <label className="block text-sm font-semibold">
                  {t('Block')}
                  <select
                    value={form.block}
                    onChange={(e) => setForm((f) => ({ ...f, block: e.target.value }))}
                    className="mt-1 h-12 w-full rounded-2xl bg-white px-3 text-base font-normal ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-brand-400"
                  >
                    <option value="">{t('Pick')}</option>
                    {blocks.map((b) => {
                      const code = b.name.replace('-block', '')
                      return (
                        <option key={b.id} value={code}>
                          {b.name}
                        </option>
                      )
                    })}
                  </select>
                </label>
                <label className="block text-sm font-semibold">
                  {t('Room')}
                  <Input className="mt-1 font-normal" value={form.room} onChange={(e) => setForm((f) => ({ ...f, room: e.target.value }))} placeholder="418" />
                </label>
              </div>
            </div>
            {formError && <ErrorNote message={formError} />}
            <div className="flex gap-2">
              <Button type="submit" size="sm" className="w-auto" loading={create.isPending || update.isPending}>
                {editing ? t('Save changes') : t('Create student')}
              </Button>
              <Button type="button" size="sm" variant="ghost" className="w-auto" onClick={() => (setAdding(false), setEditing(null))}>
                {t('Cancel')}
              </Button>
            </div>
          </form>
        </Card>
      )}

      <div className="mt-6 flex max-w-3xl flex-wrap gap-2">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="pointer-events-none absolute left-3.5 top-1/2 size-4 -translate-y-1/2 text-muted" aria-hidden />
          <Input className="pl-10" placeholder={t('Search name, email, or reg no…')} value={q} onChange={(e) => setQ(e.target.value)} />
        </div>
        <select
          value={blockFilter}
          onChange={(e) => setBlockFilter(e.target.value)}
          className="h-12 rounded-2xl bg-white px-4 text-sm font-semibold ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-brand-400"
        >
          <option value="">{t('All blocks')}</option>
          {blocks.map((b) => (
            <option key={b.id} value={b.id}>
              {b.name}
            </option>
          ))}
        </select>
      </div>

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorNote message={error.message} />
      ) : (
        <ul className="mt-4 max-w-3xl space-y-2.5">
          {(data?.items ?? []).length === 0 ? (
            <li className="rounded-3xl bg-white p-8 text-center text-sm text-muted ring-1 ring-line">{t('No students found.')}</li>
          ) : (
            (data?.items ?? []).map((s) => (
              <li key={s.id} className={cn('flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line', !s.isActive && 'opacity-70')}>
                <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-50 text-sm font-extrabold text-brand-800">
                  {s.blockName ? `${s.blockName.replace('-block', '')}-${s.roomNumber ?? '?'}` : '?'}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-bold">{s.name}</span>
                    {s.regNo && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{s.regNo}</span>}
                  </div>
                  <div className="truncate text-sm text-muted">{s.email ?? t('No email')}</div>
                </div>
                <div className="flex gap-2">
                  <Button size="sm" variant="secondary" className="w-auto" onClick={() => openEdit(s)}>
                    <Pencil className="size-4" aria-hidden />
                    {t('Edit')}
                  </Button>
                  <Button size="sm" variant="ghost" className="w-auto text-red-600 hover:bg-red-50" onClick={() => doDelete(s)}>
                    <Trash2 className="size-4" aria-hidden />
                    {t('Delete')}
                  </Button>
                </div>
              </li>
            ))
          )}
        </ul>
      )}
    </Page>
  )
}
