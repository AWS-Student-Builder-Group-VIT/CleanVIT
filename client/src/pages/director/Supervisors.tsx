import { Copy, KeyRound, Plus, Power, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { t } from '@/lib/i18n'
import { useBlocks, useCreateSupervisor, useResetSupervisorPassword, useSetUserActive, useSupervisorAccounts } from '@/lib/queries'
import { cn } from '@/lib/utils'
import { Button, Card, ErrorNote, Input, Page, Spinner } from '@/components/ui'

/** MH Director: block supervisor accounts. New and reset passwords are shown once, to hand over. */
export default function Supervisors() {
  const { data, isLoading, error } = useSupervisorAccounts()
  const blocks = useBlocks().data ?? []
  const create = useCreateSupervisor()
  const reset = useResetSupervisorPassword()
  const setActive = useSetUserActive()
  const [adding, setAdding] = useState(false)
  const [form, setForm] = useState({ blockId: '', name: '', username: '' })
  const [formError, setFormError] = useState('')
  // The one-time password just made, and whose it is.
  const [handover, setHandover] = useState<{ who: string; username: string; password: string } | null>(null)
  const [busy, setBusy] = useState('')

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const { blockId, name, username } = form
    if (!blockId || !name.trim() || !username.trim()) return setFormError(t('Fill in the block, name and username.'))
    if (!/^[A-Za-z0-9._-]{3,30}$/.test(username.trim())) return setFormError(t('Username: 3-30 letters or numbers, no spaces.'))
    setFormError('')
    create.mutate(
      { blockId, name: name.trim(), username: username.trim() },
      {
        onSuccess: ({ temporaryPassword }) => {
          setHandover({ who: name.trim(), username: username.trim(), password: temporaryPassword })
          setForm({ blockId: '', name: '', username: '' })
          setAdding(false)
        },
        onError: (err) => setFormError(err.message),
      },
    )
  }

  const doReset = (id: string, who: string, username: string) => {
    if (!window.confirm(t('Make a new password for {name}? Their old password stops working and they are signed out.', { name: who }))) return
    setBusy(id)
    reset.mutate(id, {
      onSuccess: ({ temporaryPassword }) => setHandover({ who, username, password: temporaryPassword }),
      onError: (err) => toast.error(err.message),
      onSettled: () => setBusy(''),
    })
  }

  const toggle = (id: string, who: string, isActive: boolean) => {
    if (!isActive && !window.confirm(t('Turn off {name}? They cannot sign in until you turn them back on.', { name: who }))) return
    setBusy(id)
    setActive.mutate(
      { id, isActive },
      {
        onSuccess: () => toast.success(isActive ? t('{name} turned on', { name: who }) : t('{name} turned off', { name: who })),
        onError: (err) => toast.error(err.message),
        onSettled: () => setBusy(''),
      },
    )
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
          <p className="text-sm text-muted">{t('One account per block supervisor.')}</p>
        </div>
        {!adding && (
          <Button size="sm" className="w-auto" onClick={() => setAdding(true)}>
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

      {adding && (
        <Card className="mt-6 max-w-3xl">
          <form onSubmit={submit} className="space-y-3">
            <h2 className="font-bold">{t('Add supervisor')}</h2>
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="block text-sm font-semibold">
                {t('Hostel block')}
                <select
                  value={form.blockId}
                  onChange={(e) => setForm((f) => ({ ...f, blockId: e.target.value }))}
                  className="mt-1 h-12 w-full rounded-2xl bg-white px-3 text-base font-normal ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-brand-400"
                >
                  <option value="">{t('Pick a block')}</option>
                  {blocks.map((b) => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </label>
              <label className="block text-sm font-semibold">
                {t('Name')}
                <Input className="mt-1 font-normal" value={form.name} onChange={(e) => setForm((f) => ({ ...f, name: e.target.value }))} placeholder="Ravi Shankar" />
              </label>
              <label className="block text-sm font-semibold">
                {t('Username')}
                <Input className="mt-1 font-normal" autoCapitalize="none" value={form.username} onChange={(e) => setForm((f) => ({ ...f, username: e.target.value }))} placeholder="supK" />
              </label>
            </div>
            {formError && <ErrorNote message={formError} />}
            <div className="flex gap-2">
              <Button type="submit" size="sm" className="w-auto" loading={create.isPending}>
                {t('Create account')}
              </Button>
              <Button type="button" size="sm" variant="ghost" className="w-auto" onClick={() => (setAdding(false), setFormError(''))}>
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
            .sort((a, b) => (a.blockName ?? '').localeCompare(b.blockName ?? '') || a.name.localeCompare(b.name))
            .map((s) => (
              <li key={s.id} className={cn('flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line', !s.isActive && 'opacity-70')}>
                <div className="grid size-12 shrink-0 place-items-center rounded-2xl bg-brand-50 text-lg font-extrabold text-brand-800">
                  {(s.blockName ?? '?').replace('-block', '')}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex items-center gap-2">
                    <span className="truncate font-bold">{s.name}</span>
                    {!s.isActive && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{t('Turned off')}</span>}
                    {s.isActive && s.mustChangePassword && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">{t('New password not set yet')}</span>}
                  </div>
                  <div className="text-sm text-muted">
                    {s.username} · {s.blockName ?? t('No block')}
                  </div>
                </div>
                <div className="flex w-full gap-2 sm:w-auto">
                  <Button size="sm" variant="secondary" className="flex-1 sm:flex-none" disabled={!!busy || !s.isActive} loading={busy === s.id && reset.isPending} onClick={() => doReset(s.id, s.name, s.username ?? '')}>
                    <KeyRound className="size-4" aria-hidden />
                    {t('New password')}
                  </Button>
                  <Button size="sm" variant={s.isActive ? 'ghost' : 'soft'} className="flex-1 sm:flex-none" disabled={!!busy} loading={busy === s.id && setActive.isPending} onClick={() => toggle(s.id, s.name, !s.isActive)}>
                    <Power className="size-4" aria-hidden />
                    {s.isActive ? t('Turn off') : t('Turn on')}
                  </Button>
                </div>
              </li>
            ))}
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
