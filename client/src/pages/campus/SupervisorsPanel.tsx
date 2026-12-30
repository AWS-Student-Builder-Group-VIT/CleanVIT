import { Copy, KeyRound, Pencil, Plus, Power, Trash2, UserMinus, X } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { blockCode, blockUsername } from '@/lib/blocks'
import { t } from '@/lib/i18n'
import { nameProblem } from '@/lib/limits'
import {
  useBlocks,
  useCreateSuperadminSupervisor,
  useDeleteSuperadminSupervisor,
  useResetSupervisorPassword,
  useSuperadminSupervisors,
  useUpdateSuperadminSupervisor,
} from '@/lib/queries'
import type { Block, CampusBlock, SupervisorAccount } from '@/lib/types'
import { cn } from '@/lib/utils'
import { Button, Card, Chip, ErrorNote, Input, Spinner } from '@/components/ui'
import OwnGoogle from './OwnGoogle'
import { ConfirmSheet, Field, FormSheet, nextFormKey, SearchBox, when, type Ask } from './parts'

interface Handover {
  who: string
  username: string
  password: string
}

const blockIdsOf = (s: SupervisorAccount) => s.blocks?.map((b) => b.id) ?? (s.blockId ? [s.blockId] : [])

/** Supervisors: everyone, or one block's. New and reset passwords are shown once. */
export default function SupervisorsPanel({ block }: { block?: CampusBlock }) {
  const { data, isLoading, error } = useSuperadminSupervisors()
  const update = useUpdateSuperadminSupervisor()
  const reset = useResetSupervisorPassword()
  const remove = useDeleteSuperadminSupervisor()
  const [form, setForm] = useState<{ supervisor: SupervisorAccount | null; key: number } | null>(null)
  const [assigning, setAssigning] = useState(false)
  const [q, setQ] = useState('')
  const [handover, setHandover] = useState<Handover | null>(null)
  const [ask, setAsk] = useState<Ask | null>(null)

  const everyone = [...(data ?? [])].sort((a, b) => a.name.localeCompare(b.name))
  const list = block
    ? everyone.filter((s) => blockIdsOf(s).includes(block.id))
    : everyone.filter((s) => [s.name, s.username, s.email, ...(s.blocks ?? []).map((b) => b.name)].some((v) => v?.toLowerCase().includes(q.trim().toLowerCase())))

  const askReset = (s: SupervisorAccount) =>
    setAsk({
      title: t('New password for {name}?', { name: s.name }),
      body: t('Their old password stops working and they are signed out.'),
      action: t('New password'),
      run: () => reset.mutateAsync(s.id).then(({ temporaryPassword }) => setHandover({ who: s.name, username: s.username ?? '', password: temporaryPassword })),
    })

  const setActive = (s: SupervisorAccount, isActive: boolean) =>
    update.mutateAsync({ id: s.id, input: { isActive } }).then(() => toast.success(isActive ? t('{name} turned on', { name: s.name }) : t('{name} turned off', { name: s.name })))
  const toggle = (s: SupervisorAccount) => {
    if (!s.isActive) return void setActive(s, true).catch((err: Error) => toast.error(err.message))
    setAsk({ title: t('Turn off {name}?', { name: s.name }), body: t('They cannot sign in until you turn them back on.'), action: t('Turn off'), run: () => setActive(s, false) })
  }

  const askDelete = (s: SupervisorAccount) =>
    setAsk({
      title: t('Delete {name}?', { name: s.name }),
      body: t('If they have ever signed in, their account is turned off instead so past records stay correct.'),
      action: t('Delete'),
      danger: true,
      run: () => remove.mutateAsync(s.id).then((outcome) => toast.success(outcome === 'deleted' ? t('Supervisor deleted') : t('{name} turned off', { name: s.name }))),
    })

  const askUnassign = (s: SupervisorAccount, from: Block) =>
    setAsk({
      title: t('Remove {name} from {block}?', { name: s.name, block: from.name }),
      body: t('They keep their account and any other blocks.'),
      action: t('Remove'),
      run: () => update.mutateAsync({ id: s.id, input: { blockIds: blockIdsOf(s).filter((id) => id !== from.id) } }).then(() => toast.success(t('Supervisor updated'))),
    })

  return (
    <section className="max-w-3xl">
      {!block && <OwnGoogle />}
      <div className="flex flex-wrap items-center gap-x-3 gap-y-2">
        <h2 className="flex-1 text-lg font-bold">{t('Supervisors')}</h2>
        {block && everyone.length > list.length && (
          <Button size="sm" variant="ghost" className="w-auto whitespace-nowrap" onClick={() => setAssigning(true)}>
            {t('Choose existing')}
          </Button>
        )}
        <Button size="sm" variant={block ? 'secondary' : 'primary'} className="w-auto whitespace-nowrap" onClick={() => setForm({ supervisor: null, key: nextFormKey() })}>
          <Plus className="size-4" aria-hidden />
          {t('Add supervisor')}
        </Button>
      </div>

      {!block && everyone.length > 8 && <SearchBox className="mt-3" label={t('Name, username, email or block')} value={q} onChange={setQ} />}

      {handover && (
        <Card className="mt-3 bg-emerald-50 ring-emerald-200">
          <div className="flex items-start gap-3">
            <KeyRound className="mt-0.5 size-5 shrink-0 text-emerald-700" aria-hidden />
            <div className="min-w-0 flex-1">
              <h3 className="font-bold text-emerald-900">{t('Password for {name}', { name: handover.who })}</h3>
              <p className="text-sm text-emerald-900/80">{t('Shown only once. Give it to them in person; they choose a new one when they first sign in.')}</p>
              <div className="mt-3 grid gap-2 sm:grid-cols-2">
                <Secret label={t('Username')} value={handover.username} onCopy={copy} />
                <Secret label={t('Password')} value={handover.password} onCopy={copy} />
              </div>
              <Button size="sm" variant="secondary" className="mt-3 w-full sm:w-auto" onClick={() => copy(`${t('Username')}: ${handover.username}\n${t('Password')}: ${handover.password}`)}>
                <Copy className="size-4" aria-hidden />
                {t('Copy both')}
              </Button>
            </div>
            <button type="button" onClick={() => setHandover(null)} aria-label={t('Close')} className="grid size-9 place-items-center rounded-full text-emerald-800 hover:bg-emerald-100">
              <X className="size-4" />
            </button>
          </div>
        </Card>
      )}

      {isLoading ? (
        <Spinner />
      ) : error ? (
        <div className="mt-3"><ErrorNote message={error.message} /></div>
      ) : list.length === 0 ? (
        <p className="mt-3 rounded-3xl bg-white p-6 text-center text-sm text-muted ring-1 ring-line">{block ? t('Nobody looks after this block yet.') : everyone.length ? t('Nobody found.') : t('No supervisors yet.')}</p>
      ) : (
        <ul className="mt-3 space-y-2.5">
          {list.map((s) => (
            <li key={s.id} className={cn('flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line', !s.isActive && 'opacity-70')}>
              <div className="min-w-0 flex-1 basis-52">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                  <span className="truncate font-bold">{s.name}</span>
                  {!s.isActive && <span className="rounded-full bg-sand px-2 py-0.5 text-xs font-semibold text-muted">{t('Turned off')}</span>}
                  {s.isActive && !s.email && <span className="rounded-full bg-amber-50 px-2 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">{t('Add their Google email')}</span>}
                </div>
                <div className="text-sm text-muted">
                  {s.email ?? s.username} · {(s.blocks ?? []).map((b) => b.name).join(', ') || t('No block')}
                </div>
                {s.lastLoginAt !== undefined && <div className="text-xs text-muted">{s.lastLoginAt ? t('Last signed in {when}', { when: when(s.lastLoginAt) }) : t('Never signed in')}</div>}
              </div>
              <div className="flex w-full flex-wrap gap-2 sm:w-auto">
                <Button size="sm" variant="secondary" className="flex-1 whitespace-nowrap sm:flex-none" onClick={() => setForm({ supervisor: s, key: nextFormKey() })}>
                  <Pencil className="size-4" aria-hidden />
                  {t('Edit')}
                </Button>
                <Button size="sm" variant="secondary" className="flex-1 whitespace-nowrap sm:flex-none" disabled={!s.isActive} onClick={() => askReset(s)}>
                  <KeyRound className="size-4" aria-hidden />
                  {t('New password')}
                </Button>
                <Button size="sm" variant={s.isActive ? 'ghost' : 'soft'} className="flex-1 whitespace-nowrap sm:flex-none" onClick={() => toggle(s)}>
                  <Power className="size-4" aria-hidden />
                  {s.isActive ? t('Turn off') : t('Turn on')}
                </Button>
                {block ? (
                  <Button size="sm" variant="ghost" className="w-auto px-3 text-red-600 hover:bg-red-50" aria-label={t('Remove {name} from {block}', { name: s.name, block: block.name })} title={t('Remove from this block')} onClick={() => askUnassign(s, block)}>
                    <UserMinus className="size-4" aria-hidden />
                  </Button>
                ) : (
                  <Button size="sm" variant="ghost" className="w-auto px-3 text-red-600 hover:bg-red-50" aria-label={t('Delete {name}', { name: s.name })} onClick={() => askDelete(s)}>
                    <Trash2 className="size-4" aria-hidden />
                  </Button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      <FormSheet open={!!form} title={form?.supervisor ? t('Edit supervisor') : t('Add supervisor')} onClose={() => setForm(null)}>
        {form && <SupervisorForm key={form.key} supervisor={form.supervisor} block={block} taken={everyone.map((s) => (s.username ?? '').toLowerCase())} onDone={() => setForm(null)} />}
      </FormSheet>
      {block && (
        <FormSheet open={assigning} title={t('Supervisors for {block}', { block: block.name })} onClose={() => setAssigning(false)}>
          <ul className="space-y-2">
            {everyone
              .filter((s) => s.isActive && !blockIdsOf(s).includes(block.id))
              .map((s) => (
                <li key={s.id} className="flex items-center gap-3 rounded-2xl p-3 ring-1 ring-line">
                  <div className="min-w-0 flex-1">
                    <div className="truncate font-semibold">{s.name}</div>
                    <div className="truncate text-sm text-muted">{(s.blocks ?? []).map((b) => b.name).join(', ') || t('No block')}</div>
                  </div>
                  <Button
                    size="sm"
                    variant="soft"
                    className="w-auto whitespace-nowrap"
                    disabled={update.isPending}
                    onClick={() =>
                      update.mutate(
                        { id: s.id, input: { blockIds: [...blockIdsOf(s), block.id] } },
                        { onSuccess: () => { toast.success(t('Supervisor updated')); setAssigning(false) }, onError: (err) => toast.error(err.message) },
                      )
                    }
                  >
                    {t('Add')}
                  </Button>
                </li>
              ))}
          </ul>
        </FormSheet>
      )}
      <ConfirmSheet ask={ask} onClose={() => setAsk(null)} />
    </section>
  )
}

function SupervisorForm({ supervisor, block, taken, onDone }: { supervisor: SupervisorAccount | null; block?: CampusBlock; taken: string[]; onDone: () => void }) {
  const blocks = useBlocks().data ?? []
  const create = useCreateSuperadminSupervisor()
  const update = useUpdateSuperadminSupervisor()
  // What the block's button on the sign-in page signs in with, so it works for them.
  const suggested = block ? (block.supervisorUsername ?? blockUsername(blockCode(block.name))) : ''
  const [form, setForm] = useState({
    name: supervisor?.name ?? '',
    username: supervisor?.username ?? (taken.includes(suggested.toLowerCase()) ? '' : suggested),
    email: supervisor?.email ?? '',
    blockIds: supervisor ? blockIdsOf(supervisor) : block ? [block.id] : [],
  })
  const [error, setError] = useState('')
  const set = (part: Partial<typeof form>) => setForm((f) => ({ ...f, ...part }))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    const name = form.name.trim()
    const username = form.username.trim()
    const email = form.email.trim().toLowerCase()
    if (!name) return setError(t('Fill in the name.'))
    const problem = name !== supervisor?.name && nameProblem(name)
    if (problem) return setError(problem)
    if (!email) return setError(t('Add the Google email they will sign in with.'))
    if (!supervisor && !form.blockIds.length) return setError(t('Pick at least one block.'))
    if (!supervisor && !/^[A-Za-z0-9._-]{3,30}$/.test(username)) return setError(t('Username: 3-30 letters or numbers, no spaces.'))
    setError('')
    const onError = (err: Error) => setError(err.message)
    if (supervisor) {
      update.mutate(
        { id: supervisor.id, input: { name, email, blockIds: form.blockIds } },
        { onSuccess: () => { toast.success(t('Supervisor updated')); onDone() }, onError },
      )
    } else {
      create.mutate(
        { name, username, email, blockIds: form.blockIds },
        { onSuccess: (made) => { toast.success(t('{name} can now sign in with Google', { name: made.name })); onDone() }, onError },
      )
    }
  }

  return (
    <form onSubmit={submit} className="space-y-3">
      <Field label={t('Name')}>
        <Input className="font-normal" maxLength={60} value={form.name} onChange={(e) => set({ name: e.target.value })} placeholder="Ravi Shankar" />
      </Field>
      <Field label={t('Username')} hint={supervisor ? undefined : t('A short name for the account. It cannot be changed later.')}>
        <Input className="font-normal disabled:bg-sand disabled:text-muted" autoCapitalize="none" disabled={!!supervisor} value={form.username} onChange={(e) => set({ username: e.target.value })} placeholder="supK" />
      </Field>
      <Field label={t('Google email')} hint={t('They sign in with this Google account. If you change it, they are signed out.')}>
        <Input className="font-normal" type="email" value={form.email} onChange={(e) => set({ email: e.target.value })} placeholder="ravi.shankar@vit.ac.in" />
      </Field>
      <fieldset>
        <legend className="mb-2 text-sm font-semibold">{t('Assigned blocks')}</legend>
        <div className="flex flex-wrap gap-2">
          {blocks.map((b) => (
            <Chip key={b.id} selected={form.blockIds.includes(b.id)} onClick={() => set({ blockIds: form.blockIds.includes(b.id) ? form.blockIds.filter((id) => id !== b.id) : [...form.blockIds, b.id] })}>
              {b.name}
            </Chip>
          ))}
        </div>
      </fieldset>
      {error && <ErrorNote message={error} />}
      <Button type="submit" className="w-full" loading={create.isPending || update.isPending}>
        {supervisor ? t('Save changes') : t('Create account')}
      </Button>
    </form>
  )
}

async function copy(text: string) {
  try {
    await navigator.clipboard.writeText(text)
    toast.success(t('Copied'))
  } catch {
    toast.error(t("Couldn't copy. Select the text instead."))
  }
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
