import { Copy, KeyRound, Pencil, Plus, Power, Trash2, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import {
  useBlocks,
  useCreateSuperadminSupervisor,
  useDeleteSuperadminSupervisor,
  useResetSupervisorPassword,
  useSuperadminSupervisors,
  useUpdateSuperadminSupervisor,
} from '@/lib/queries'
import type { SupervisorAccount } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, Card, Chip, ErrorNote, Input, Page, Spinner } from '@/components/ui'

/** Superadmin: supervisor accounts with username, temporary password handover, and multi-block assignment. */
export default function Supervisors() {
  const { data, isLoading, error } = useSuperadminSupervisors()
  const blocks = useBlocks().data ?? []
  const create = useCreateSuperadminSupervisor()
  const update = useUpdateSuperadminSupervisor()
  const reset = useResetSupervisorPassword()
  const remove = useDeleteSuperadminSupervisor()

  const [adding, setAdding] = useState(false)
  const [editing, setEditing] = useState<SupervisorAccount | null>(null)
  const [form, setForm] = useState<{ name: string; username: string; email: string; blockIds: string[] }>({ name: '', username: '', email: '', blockIds: [] })
  const [formError, setFormError] = useState('')
  const [handover, setHandover] = useState<{ who: string; username: string; password: string } | null>(null)
  const [busy, setBusy] = useState('')

  const toggleBlock = (id: string) => {
    setForm((f) => ({
      ...f,
      blockIds: f.blockIds.includes(id) ? f.blockIds.filter((b) => b !== id) : [...f.blockIds, id],
    }))
  }

  const openAdd = () => {
    setEditing(null)
    setForm({ name: '', username: '', email: '', blockIds: [] })
    setFormError('')
    setAdding(true)
  }

  const openEdit = (s: SupervisorAccount) => {
    setAdding(false)
    setEditing(s)
    const blockIds = s.blocks?.map((b) => b.id) ?? (s.blockId ? [s.blockId] : [])
    setForm({ name: s.name, username: s.username ?? '', email: s.email ?? '', blockIds })
    setFormError('')
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!form.name.trim() || form.blockIds.length === 0) {
      return setFormError(t('Fill in name and select at least one block.'))
    }
    if (!editing && !/^[A-Za-z0-9._-]{3,30}$/.test(form.username.trim())) {
      return setFormError(t('Username: 3-30 letters or numbers, no spaces.'))
    }
    setFormError('')
    if (editing) {
      update.mutate(
        {
          id: editing.id,
          input: {
            name: form.name.trim(),
            ...(form.email.trim() ? { email: form.email.trim().toLowerCase() } : {}),
            blockIds: form.blockIds,
          },
        },
        {
          onSuccess: () => {
            toast.success(t('Supervisor updated'))
            setEditing(null)
          },
          onError: (err) => setFormError(err.message),
        },
      )
    } else {
      create.mutate(
        {
          name: form.name.trim(),
          username: form.username.trim(),
          ...(form.email.trim() ? { email: form.email.trim().toLowerCase() } : {}),
          blockIds: form.blockIds,
        },
        {
          onSuccess: ({ temporaryPassword, username, name }) => {
            setHandover({ who: name, username: username ?? form.username.trim(), password: temporaryPassword })
            setAdding(false)
            setForm({ name: '', username: '', email: '', blockIds: [] })
          },
          onError: (err) => setFormError(err.message),
        },
      )
    }
  }

  const doReset = (s: SupervisorAccount) => {
    if (!window.confirm(t('Make a new password for {name}? Their old password stops working and they are signed out.', { name: s.name }))) return
    setBusy(s.id)
    reset.mutate(s.id, {
      onSuccess: ({ temporaryPassword }) => setHandover({ who: s.name, username: s.username ?? '', password: temporaryPassword }),
      onError: (err) => toast.error(err.message),
      onSettled: () => setBusy(''),
    })
  }

  const toggleActive = (s: SupervisorAccount) => {
    const next = !s.isActive
    if (!next && !window.confirm(t('Turn off {name}? They cannot sign in until you turn them back on.', { name: s.name }))) return
    setBusy(s.id)
    update.mutate(
      { id: s.id, input: { isActive: next } },
      {
        onSuccess: () => toast.success(next ? t('{name} turned on', { name: s.name }) : t('{name} turned off', { name: s.name })),
        onError: (err) => toast.error(err.message),
        onSettled: () => setBusy(''),
      },
    )
  }

  const doDelete = (s: SupervisorAccount) => {
    if (!window.confirm(t('Delete {name}?', { name: s.name }))) return
    setBusy(s.id)
    remove.mutate(s.id, {
      onSuccess: () => toast.success(t('Supervisor deleted')),
      onError: (err) => toast.error(err.message),
      onSettled: () => setBusy(''),
    })
  }

  const copy = async (text: string) => {
    try {
      await navigator.clipboard.writeText(text)
      toast.success(t('Copied'))
    } catch {
      toast.error(t("Couldn't copy. Select the text instead."))
    }
  }

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex flex-wrap items-center gap-3 pt-6 md:pt-10">
        <div className="flex-1">
          <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('Supervisors')}</h1>
          <p className="text-sm text-muted">{t('Assign supervisors across one or more blocks. New and reset passwords are shown once.')}</p>
        </div>
        {!adding && !editing && (
          <Button size="sm" className="w-auto" onClick={openAdd}>
            <Plus className="size-4" aria-hidden />
            {t('Add supervisor')}
          </Button>
        )}
      </header>

      {handover && (
        <Card className="mt-6 max-w-3xl bg-emerald-50 ring-emerald-200">
          <div className="flex items-start gap-3">
            <KeyRound className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden />
            <div className="min-w-0 flex-1">
              <h2 className="font-bold text-emerald-900">{t('Password for {name}', { name: handover.who })}</h2>
              <p className="text-sm text-emerald-900/80">{t('Shown only once. Give it to them in person; they choose a new one when they first sign in.')}</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Secret label={t('Username')} value={handover.username} onCopy={copy} />
                <Secret label={t('Password')} value={handover.password} onCopy={copy} />
              </div>
            </div>
            <button type="button" onClick={() => setHandover(null)} aria-label={t('Close')} className="grid size-9 place-items-center rounded-full text-emerald-800 hover:bg-emerald-100">
              <X className="size-4" />
            </button>
          </div>
        </Card>
      )}

      {(adding || editing) && (
        <Card className="mt-6 max-w-3xl">
          <form onSubmit={submit} className="space-y-4">
            <div className="flex items-center justify-between">
              <h2 className="font-bold">{editing ? t('Edit supervisor') : t('Add supervisor')}</h2>
              <button type="button" onClick={() => (setAdding(false), setEditing(null))} className="grid size-8 place-items-center rounded-full text-muted hover:bg-sand">
                <X className="size-4" />
              </button>
            </div>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm font-semibold">
                {t('Name')}
                <Input className="mt-1 font-normal" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ravi Shankar" />
              </label>
              <label className="block text-sm font-semibold">
                {t('Username')}
                <Input className="mt-1 font-normal" autoCapitalize="none" disabled={!!editing} value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} placeholder="supK" />
              </label>
              <label className="block text-sm font-semibold">
                {t('Email (optional)')}
                <Input className="mt-1 font-normal" type="email" value={form.email} onChange={(e) => setForm((f) => ({ ...f, email: e.target.value }))} placeholder="ravi.shankar@vit.ac.in" />
              </label>
            </div>
            <fieldset>
              <legend className="mb-2 text-sm font-semibold">{t('Assigned blocks')}</legend>
              <div className="flex flex-wrap gap-2">
                {blocks.map((b) => (
                  <Chip key={b.id} selected={form.blockIds.includes(b.id)} onClick={() => toggleBlock(b.id)}>
                    {b.name}
                  </Chip>
                ))}
              </div>
            </fieldset>
            {formError && <ErrorNote message={formError} />}
            <div className="flex gap-2">
              <Button type="submit" size="sm" className="w-auto" loading={create.isPending || update.isPending}>
                {editing ? t('Save changes') : t('Create account')}
              </Button>
              <Button type="button" size="sm" variant="ghost" className="w-auto" onClick={() => (setAdding(false), setEditing(null))}>
                {t('Cancel')}
              </Button>
            </div>
          </form>
        </Card>
      )}

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <ErrorNote message={error.message} />
      ) : (
        <ul className="mt-6 max-w-3xl space-y-2.5">
          {[...(data ?? [])]
            .sort((a, b) => a.name.localeCompare(b.name))
            .map((s) => {
              const blockNames = (s.blocks && s.blocks.length > 0 ? s.blocks.map((b) => b.name) : s.blockName ? [s.blockName] : []).join(', ') || t('No block')
              const badgeText = s.blocks && s.blocks.length > 1 ? `${s.blocks.length}` : (s.blocks?.[0]?.name ?? s.blockName ?? '?').replace('-block', '')
              return (
                <li key={s.id} className={cn('flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line', !s.isActive && 'opacity-70')}>
                  <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-50 text-lg font-extrabold text-brand-800">
                    {badgeText}
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-2">
                      <span className="truncate font-bold">{s.name}</span>
                      {!s.isActive && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{t('Turned off')}</span>}
                      {s.isActive && s.mustChangePassword && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">{t('New password not set yet')}</span>}
                    </div>
                    <div className="truncate text-sm text-muted">
                      {s.username ?? s.email} · {blockNames}
                    </div>
                  </div>
                  <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                    <Button size="sm" variant="secondary" className="flex-1 sm:flex-none" disabled={!!busy} onClick={() => openEdit(s)}>
                      <Pencil className="size-4" aria-hidden />
                      {t('Edit')}
                    </Button>
                    <Button size="sm" variant="secondary" className="flex-1 sm:flex-none" disabled={!!busy || !s.isActive} loading={busy === s.id && reset.isPending} onClick={() => doReset(s)}>
                      <KeyRound className="size-4" aria-hidden />
                      {t('New password')}
                    </Button>
                    <Button size="sm" variant={s.isActive ? 'ghost' : 'soft'} className="flex-1 sm:flex-none" disabled={!!busy} loading={busy === s.id && update.isPending} onClick={() => toggleActive(s)}>
                      <Power className="size-4" aria-hidden />
                      {s.isActive ? t('Turn off') : t('Turn on')}
                    </Button>
                    <Button size="sm" variant="ghost" className="text-red-600 hover:bg-red-50" disabled={!!busy} onClick={() => doDelete(s)}>
                      <Trash2 className="size-4" aria-hidden />
                    </Button>
                  </div>
                </li>
              )
            })}
        </ul>
      )}
    </Page>
  )
}

function Secret({ label, value, onCopy }: { label: string; value: string; onCopy: (v: string) => void }) {
  return (
    <div className="flex items-center gap-2 rounded-2xl bg-white px-3 py-2 ring-1 ring-emerald-200">
      <div className="min-w-0 flex-1">
        <div className="text-xs font-semibold text-muted">{label}</div>
        <div className="truncate font-mono text-[15px] font-semibold select-all">{value}</div>
      </div>
      <button type="button" onClick={() => onCopy(value)} aria-label={t('Copy {what}', { what: label })} className="grid size-9 place-items-center rounded-full text-muted hover:bg-sand hover:text-ink">
        <Copy className="size-4" />
      </button>
    </div>
  )
}
