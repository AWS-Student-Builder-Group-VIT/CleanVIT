import { ArrowLeft, DoorOpen, RotateCcw } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { FULL_ROOM, washroomArea, WINGS, type Wing } from '@/lib/api/seed'
import { useStudent } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useBlocks, useCreateRequest, useMyRequests } from '@/lib/queries'
import { defaultFreeTime, FreeTimePicker, repeatFreeTime, toFreeTimes, type FreeTimeValue } from '@/components/FreeTimePicker'
import { Button, Chip, ErrorNote, Page, Textarea } from '@/components/ui'
import { cn, formatFreeTimes, shortId } from '@/lib/utils'
import { isOpen, type CleaningRequest } from '@/lib/types'
import { blockName } from './Home'

export default function NewRequest() {
  const { user } = useStudent()
  const blocks = useBlocks()
  const mine = useMyRequests()
  const create = useCreateRequest()
  const navigate = useNavigate()
  // "Repeat last request" on Home opens this form filled in from that request.
  const repeat = (useLocation().state as { repeat?: CleaningRequest } | null)?.repeat
  const repeatWing = WINGS.find((w) => repeat?.areas.includes(washroomArea(w))) ?? null
  const [fullRoom, setFullRoom] = useState(repeat ? repeat.areas.includes(FULL_ROOM) : true)
  const [washroom, setWashroom] = useState(!!repeatWing)
  const [wing, setWing] = useState<Wing | null>(repeatWing)
  const areas = [...(fullRoom ? [FULL_ROOM] : []), ...(washroom && wing ? [washroomArea(wing)] : [])]
  const [note, setNote] = useState(repeat?.note ?? '')
  const [free, setFree] = useState<FreeTimeValue>(() => (repeat ? repeatFreeTime(repeat.freeTimes) : defaultFreeTime()))
  const [error, setError] = useState('')

  const open = mine.data?.find((r) => isOpen(r.status))


  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (washroom && !wing) return setError(t('Pick which washroom: left wing or right wing.'))
    if (areas.length === 0) return setError(t('Pick at least one thing to clean.'))
    const ft = toFreeTimes(free)
    if ('error' in ft) return setError(ft.error)
    create.mutate(
      { areas, note, freeTimes: ft.value },
      {
        onSuccess: (r) => {
          toast.success(t('Request #{id} sent to your supervisor', { id: shortId(r.id) }), {
            description: r.freeTimes.length ? t('Please be in your room: {time}.', { time: formatFreeTimes(r.freeTimes) }) : t('The housekeeper may come anytime between 8 AM and 6 PM.'),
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
        <Link to="/student" aria-label={t('Back')} className="grid size-11 place-items-center rounded-full bg-white ring-1 ring-line">
          <ArrowLeft className="size-5" />
        </Link>
        <h1 className="text-2xl font-extrabold tracking-tight">{t('Request cleaning')}</h1>
      </header>

      {open ? (
        <div className="space-y-4">
          <ErrorNote message={t("Room {room} already has an open request (#{id}). You can raise a new one after it's done.", { room: user.roomNo ?? '', id: shortId(open.id) })} />
          <Button size="lg" variant="secondary" onClick={() => navigate(`/student/requests/${open.id}`)}>
            {t('View request #{id}', { id: shortId(open.id) })}
          </Button>
        </div>
      ) : (
        <form onSubmit={submit} className="space-y-7">
          {repeat && (
            <p className="flex items-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm ring-1 ring-line">
              <RotateCcw className="size-4 shrink-0 text-coral-600" aria-hidden />
              {t('Filled in from request #{id}. Check the times, then send.', { id: shortId(repeat.id) })}
            </p>
          )}
          <div className="flex items-center gap-3 rounded-3xl bg-coral-50 p-4 text-coral-900">
            <DoorOpen className="size-6 text-coral-600" aria-hidden />
            <div className="flex-1">
              <div className="text-xs font-semibold text-coral-700">{t('Room')}</div>
              <div className="text-lg font-bold">
                {blockName(blocks.data, user.blockId)} · {user.roomNo}
              </div>
            </div>
            <Link to="/student/profile" className="text-sm font-semibold text-coral-700 underline-offset-4 hover:underline">
              {t('Change')}
            </Link>
          </div>

          <fieldset>
            <legend className="mb-3 text-sm font-semibold">{t('What needs cleaning?')}</legend>
            <div className="flex flex-wrap gap-2">
              <Chip selected={fullRoom} onClick={() => (setError(''), setFullRoom(!fullRoom))}>
                {t(FULL_ROOM)}
              </Chip>
              <Chip selected={washroom} onClick={() => (setError(''), setWashroom(!washroom))}>
                {t('Washroom')}
              </Chip>
            </div>
            {washroom && (
              <div className="mt-4">
                <p id="wing-label" className="mb-2 text-sm font-semibold">
                  {t('Which washroom on your floor?')}
                </p>
                <div role="group" aria-labelledby="wing-label" className="grid grid-cols-2 gap-2">
                  {WINGS.map((w) => (
                    <button
                      key={w}
                      type="button"
                      aria-pressed={wing === w}
                      onClick={() => (setError(''), setWing(w))}
                      className={cn(
                        'h-12 rounded-2xl text-sm font-bold transition active:scale-95',
                        wing === w ? 'bg-coral-500 text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-coral-300',
                      )}
                    >
                      {t(w === 'Left' ? 'Left wing' : 'Right wing')}
                    </button>
                  ))}
                </div>
              </div>
            )}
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
              {t('Note for the supervisor')} <span className="font-normal text-muted">{t('(optional)')}</span>
            </label>
            <Textarea id="note" maxLength={200} placeholder={t("I'm in the room after 2 PM")} value={note} onChange={(e) => setNote(e.target.value)} />
            <p className="mt-1 text-right text-xs text-muted">{note.length}/200</p>
          </div>

          {error && <ErrorNote message={error} />}
          <Button size="lg" type="submit" className="h-14" loading={create.isPending}>
            {t('Send request')}
          </Button>
        </form>
      )}
    </Page>
  )
}
