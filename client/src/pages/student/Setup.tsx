import { useState, type FormEvent } from 'react'
import { api } from '@/lib/api'
import { useAuth, useStudent } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useBlocks } from '@/lib/queries'
import { LanguagePicker } from '@/components/LanguagePicker'
import { firstName } from '@/lib/utils'
import { Button, Chip, ErrorNote, Input, Page } from '@/components/ui'
import { ScanAllotmentButton } from '@/components/Allotment'

/** First sign-in: the student tells us their block and room once. */
export default function Setup() {
  const { token, user } = useStudent()
  const { setStudent, signOut } = useAuth()
  const blocks = useBlocks()
  const [blockId, setBlockId] = useState(user.blockId ?? '')
  const [roomNo, setRoomNo] = useState(user.roomNo ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const submit = async (e: FormEvent) => {
    e.preventDefault()
    if (!blockId) return setError(t('Pick your block.'))
    if (!/^\d{1,4}[A-Za-z]?$/.test(roomNo.trim())) return setError(t('Enter a room number like 223.'))
    setBusy(true)
    setError('')
    try {
      setStudent(await api.updateProfile(token, { blockId, roomNo }))
    } catch (err) {
      setError((err as Error).message)
      setBusy(false)
    }
  }

  return (
    <Page className="mx-auto flex min-h-dvh max-w-md flex-col px-6 pt-safe pb-safe">
      <form onSubmit={submit} className="flex flex-1 flex-col">
        <LanguagePicker className="mt-5 justify-end" />
        <div className="mt-8">
          <p className="text-sm font-semibold text-coral-600">{t('Hi {name}', { name: firstName(user.name) })}</p>
          <h1 className="mt-1 text-[34px] font-extrabold leading-tight tracking-tight">{t('Where do you stay?')}</h1>
          <p className="mt-2 text-muted">{t("We send your requests to your block's supervisor. You only do this once.")}</p>
        </div>

        <div className="mt-7 rounded-3xl bg-white p-4 ring-1 ring-line">
          <p className="mb-3 text-sm text-muted">{t('Got an allotment QR from the hostel office? Scan it and your room is set and approved at once.')}</p>
          <ScanAllotmentButton />
        </div>
        <p className="mt-6 text-center text-xs font-semibold uppercase tracking-wide text-muted">{t('Or type it in')}</p>

        <fieldset className="mt-4">
          <legend className="mb-3 text-sm font-semibold">{t('Block')}</legend>
          <div className="flex flex-wrap gap-2">
            {blocks.data?.map((b) => (
              <Chip key={b.id} selected={blockId === b.id} onClick={() => setBlockId(b.id)}>
                {b.name}
              </Chip>
            ))}
          </div>
        </fieldset>

        <label htmlFor="room" className="mb-3 mt-7 block text-sm font-semibold">
          {t('Room number')}
        </label>
        <Input id="room" inputMode="numeric" placeholder="223" maxLength={5} value={roomNo} onChange={(e) => setRoomNo(e.target.value)} className="text-2xl font-bold tracking-wide" />

        <div className="mt-auto space-y-3 pb-6 pt-10">
          {error && <ErrorNote message={error} />}
          <Button size="lg" type="submit" loading={busy} className="h-14">
            {t('Save and continue')}
          </Button>
          <Button size="lg" variant="ghost" type="button" onClick={signOut}>
            {t('Use a different account')}
          </Button>
        </div>
      </form>
    </Page>
  )
}
