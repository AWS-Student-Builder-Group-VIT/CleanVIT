import { ArrowLeft, DoorOpen } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { CLEANING_AREAS } from '@/lib/api/seed'
import { useStudent } from '@/lib/auth'
import { useBlocks, useCreateRequest, useMyRequests } from '@/lib/queries'
import { defaultFreeTime, FreeTimePicker, toFreeTime, type FreeTimeValue } from '@/components/FreeTimePicker'
import { Button, Chip, ErrorNote, Page, Textarea } from '@/components/ui'
import { formatFreeTime, shortId } from '@/lib/utils'
import { isOpen } from '@/lib/types'
import { blockName } from './Home'

export default function NewRequest() {
  const { user } = useStudent()
  const blocks = useBlocks()
  const mine = useMyRequests()
  const create = useCreateRequest()
  const navigate = useNavigate()
  const [areas, setAreas] = useState<string[]>(['Full room'])
  const [note, setNote] = useState('')
  const [free, setFree] = useState<FreeTimeValue>(() => defaultFreeTime())
  const [error, setError] = useState('')

  const open = mine.data?.find((r) => isOpen(r.status))

  const toggle = (a: string) => {
    setError('')
    setAreas((cur) => (cur.includes(a) ? cur.filter((x) => x !== a) : [...cur, a]))
  }

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (areas.length === 0) return setError('Pick at least one thing to clean.')
    const ft = toFreeTime(free)
    if ('error' in ft) return setError(ft.error)
    create.mutate(
      { areas, note, freeTime: ft.value },
      {
        onSuccess: (r) => {
          toast.success(`Request #${r.id} sent to your supervisor`, {
            description: r.freeTime ? `Please be in your room: ${formatFreeTime(r.freeTime)}.` : 'The housekeeper may come anytime between 8 AM and 6 PM.',
          })
          navigate('/student')
        },
        onError: (err) => setError(err.message),
      },
    )
  }

  return (
    <Page className="px-5 pt-safe">
      <header className="flex items-center gap-3 pb-6 pt-6">
        <Link to="/student" aria-label="Back" className="grid size-11 place-items-center rounded-full bg-white ring-1 ring-line">
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="text-2xl font-extrabold tracking-tight">Request cleaning</h1>
      </header>

      {open ? (
        <div className="space-y-4">
          <ErrorNote message={`Room ${user.roomNo} already has an open request (#${open.id}). You can raise a new one after it's done.`} />
          <Button size="lg" variant="secondary" onClick={() => navigate(`/student/requests/${open.id}`)}>
            View request #{shortId(open.id)}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-7">
          <div className="flex items-center gap-3 rounded-3xl bg-coral-50 p-4 text-coral-900">
            <DoorOpen className="size-6 text-coral-600" aria-hidden />
            <div className="flex-1">
              <div className="text-xs font-semibold text-coral-700">Room</div>
              <div className="text-lg font-bold">
                {blockName(blocks.data, user.blockId)} · {user.roomNo}
              </div>
            </div>
            <Link to="/student/profile" className="text-sm font-semibold text-coral-700 underline-offset-4 hover:underline">
              Change
            </Link>
          </div>

          <fieldset>
            <legend className="mb-3 text-sm font-semibold">What needs cleaning?</legend>
            <div className="flex flex-wrap gap-2">
              {CLEANING_AREAS.map((a) => (
                <Chip key={a} selected={areas.includes(a)} onClick={() => toggle(a)}>
                  {a}
                </Chip>
              ))}
            </div>
          </fieldset>

          <FreeTimePicker
            value={free}
            onChange={(v) => {
              setError('')
              setFree(v)
            }}
          />

          <div>
            <label htmlFor="note" className="mb-3 block text-sm font-semibold">
              Note for the supervisor <span className="font-normal text-muted">(optional)</span>
            </label>
            <Textarea id="note" maxLength={200} placeholder="I'm in the room after 2 PM" value={note} onChange={(e) => setNote(e.target.value)} />
            <p className="mt-1 text-right text-xs text-muted">{note.length}/200</p>
          </div>

          {error && <ErrorNote message={error} />}
          <Button size="lg" type="submit" className="h-14" loading={create.isPending}>
            Send request
          </Button>
        </form>
      )}
    </Page>
  )
}
