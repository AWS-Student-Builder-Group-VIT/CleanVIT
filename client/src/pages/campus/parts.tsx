import { X } from 'lucide-react'
import { useState, type ReactNode } from 'react'
import { t } from '@/lib/i18n'
import { Button, ErrorNote, Sheet } from '@/components/ui'

export const selectClass = 'h-12 w-full rounded-2xl bg-white px-3 text-base font-normal ring-1 ring-line focus:outline-none focus:ring-2 focus:ring-brand-400'

/** Every form on Campus setup opens in one of these. Long ones scroll inside. */
export function FormSheet({ open, title, onClose, children }: { open: boolean; title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet open={open} onClose={onClose}>
      <div className="mb-4 flex items-center justify-between gap-3">
        <h2 className="text-lg font-extrabold">{title}</h2>
        <button type="button" onClick={onClose} aria-label={t('Close')} className="grid size-9 shrink-0 place-items-center rounded-full text-muted hover:bg-sand">
          <X className="size-4" aria-hidden />
        </button>
      </div>
      <div className="-mx-2 max-h-[70dvh] overflow-y-auto px-2 pb-2">{children}</div>
    </Sheet>
  )
}

let opened = 0
/**
 * A different key for each opening of a form. A form that is still sliding away would otherwise be
 * reused for the next person, and save the first person's details onto the second.
 */
export const nextFormKey = () => ++opened

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block text-sm font-semibold">
      {label}
      <div className="mt-1">{children}</div>
      {hint && <span className="mt-1 block text-xs font-normal text-muted">{hint}</span>}
    </label>
  )
}

/** "84 rooms · 1 student" */
export const roomsAndStudents = (rooms: number, students: number) =>
  `${rooms === 1 ? t('1 room') : t('{n} rooms', { n: rooms })} · ${students === 1 ? t('1 student') : t('{n} students', { n: students })}`

export interface Ask {
  title: string
  body: string
  action: string
  danger?: boolean
  run: () => Promise<unknown>
}

/** "Are you sure?" for anything that removes someone or something. Stays open with the reason if it fails. */
export function ConfirmSheet({ ask, onClose }: { ask: Ask | null; onClose: () => void }) {
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const close = () => {
    if (busy) return
    setError('')
    onClose()
  }
  const run = async () => {
    if (!ask) return
    setBusy(true)
    setError('')
    try {
      await ask.run()
      onClose()
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }
  return (
    <FormSheet open={!!ask} title={ask?.title ?? ''} onClose={close}>
      <p className="text-[15px] text-ink/80">{ask?.body}</p>
      {error && <div className="mt-3"><ErrorNote message={error} /></div>}
      <div className="mt-5 grid grid-cols-2 gap-2">
        <Button variant="secondary" onClick={close} disabled={busy}>{t('Cancel')}</Button>
        <Button onClick={run} loading={busy} className={ask?.danger ? 'bg-red-600 text-white hover:bg-red-700' : undefined}>{ask?.action}</Button>
      </div>
    </FormSheet>
  )
}
