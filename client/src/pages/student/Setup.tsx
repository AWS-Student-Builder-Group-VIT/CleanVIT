import { useState, type FormEvent } from 'react'
import { api } from '@/lib/api'
import { useAuth, useStudent } from '@/lib/auth'
import { useBlocks } from '@/lib/queries'
import { firstName } from '@/lib/utils'
import { Button, Chip, ErrorNote, Input, Page } from '@/components/ui'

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
    if (!blockId) return setError('Pick your block.')
    if (!/^\d{1,4}[A-Za-z]?$/.test(roomNo.trim())) return setError('Enter a room number like 223.')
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
        <div className="mt-14">
          <p className="text-sm font-semibold text-coral-600">Hi {firstName(user.name)}</p>
          <h1 className="mt-1 text-[34px] font-extrabold leading-tight tracking-tight">Where do you stay?</h1>
          <p className="mt-2 text-muted">We send your requests to your block's supervisor. You only do this once.</p>
        </div>

        <fieldset className="mt-8">
          <legend className="mb-3 text-sm font-semibold">Block</legend>
          <div className="flex flex-wrap gap-2">
            {blocks.data?.map((b) => (
              <Chip key={b.id} selected={blockId === b.id} onClick={() => setBlockId(b.id)}>
                {b.name}
              </Chip>
            ))}
          </div>
        </fieldset>

        <label htmlFor="room" className="mb-3 mt-7 block text-sm font-semibold">
          Room number
        </label>
        <Input id="room" inputMode="numeric" placeholder="223" maxLength={5} value={roomNo} onChange={(e) => setRoomNo(e.target.value)} className="text-2xl font-bold tracking-wide" />

        <div className="mt-auto space-y-3 pb-6 pt-10">
          {error && <ErrorNote message={error} />}
          <Button size="lg" type="submit" loading={busy} className="h-14">
            Save and continue
          </Button>
          <Button size="lg" variant="ghost" type="button" onClick={signOut}>
            Use a different account
          </Button>
        </div>
      </form>
    </Page>
  )
}
