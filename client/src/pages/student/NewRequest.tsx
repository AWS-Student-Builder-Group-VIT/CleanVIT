import { floorName } from '@/lib/blocks'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, Plus, RotateCcw } from 'lucide-react'
import { Doodles, ServiceArt, type Service } from '@/components/CleaningArt'
import { useRef, useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { DUSTBIN_WINGS, dustbinArea, extractFloor, FULL_ROOM, OLD_WASHROOM_AREA, washroomArea, WINGS, type DustbinWing, type Wing } from '@/lib/api/seed'
import { useAuth, useStudent } from '@/lib/auth'
import { areasLabel, t } from '@/lib/i18n'
import { useBlocks, useCreateRequest, useMyRequests, useNow, useRoomUsage } from '@/lib/queries'
import { RoomUsageBar } from '@/components/RoomUsage'
import { RoomUploadNote } from '@/components/RoomUploadNote'
import { SlotPicker, type PickedSlot } from '@/components/SlotPicker'
import { slotClashes } from '@/lib/roomBusy'
import { Button, ErrorNote, Page, Textarea } from '@/components/ui'
import { cn, formatDay, formatFreeTime, localDate, shortId, tooSoonToBook } from '@/lib/utils'
import { isOpen, type CleaningRequest, type ServiceType } from '@/lib/types'
import { blockName } from './Home'

/** The YYYY-MM-DD day after `date`. */
function nextDay(date: string) {
  return localDate(1, new Date(date + 'T12:00:00'))
}

export default function NewRequest() {
  const { session } = useAuth()
  const { user } = useStudent()
  const blocks = useBlocks()
  const mine = useMyRequests()
  const create = useCreateRequest()
  const navigate = useNavigate()
  // `followUp`: `repeat` was just reported as not cleaned, and the new request is linked to it.
  // `service`: the picture tapped on Home.
  const { repeat, followUp, service } = (useLocation().state as { repeat?: CleaningRequest; followUp?: boolean; service?: Service } | null) ?? {}
  const repeatWing = WINGS.find((w) => repeat?.areas.includes(washroomArea(w)) || repeat?.areas.includes(OLD_WASHROOM_AREA[w])) ?? null
  const repeatDustbin = DUSTBIN_WINGS.find((w) => repeat?.areas.includes(dustbinArea(w))) ?? null

  const [serviceType, setServiceType] = useState<ServiceType>(repeat?.serviceType ?? (service === 'Dustbin' ? 'DUSTBIN_CLEANING' : service === 'Corridor' ? 'CORRIDOR_CLEANING' : 'ROOM_CLEANING'))
  const [washroom, setWashroom] = useState(!!repeatWing || service === 'Washroom')
  const [wing, setWing] = useState<Wing | null>(repeatWing)
  const [dustbinWing, setDustbinWing] = useState<DustbinWing | null>(repeatDustbin)
  const [slotDate, setSlotDate] = useState(localDate())
  const [selectedSlot, setSelectedSlot] = useState<PickedSlot | null>(null)
  // Optional backup slot on the next day: holds a place until today's cleaning is confirmed.
  const [backupSlot, setBackupSlot] = useState<PickedSlot | null>(null)
  const [addingBackup, setAddingBackup] = useState(false)
  const [note, setNote] = useState((followUp ? repeat?.closeReason : repeat?.note) ?? '')
  const [error, setError] = useState('')
  const slotField = useRef<HTMLFieldSetElement>(null)

  const roomFloor = user.roomNo ? (user.floor ?? extractFloor(user.roomNo)) : null

  const { data: availability } = useQuery({
    queryKey: ['slot-availability', user.blockId, roomFloor, slotDate],
    queryFn: () => api.slotAvailability(session?.token ?? '', user.blockId!, roomFloor!, slotDate),
    enabled: !!user.blockId && !!session?.token && roomFloor !== null,
  })

  const backupDate = nextDay(slotDate)
  const { data: backupAvailability } = useQuery({
    queryKey: ['slot-availability', user.blockId, roomFloor, backupDate],
    queryFn: () => api.slotAvailability(session?.token ?? '', user.blockId!, roomFloor!, backupDate),
    enabled: !!user.blockId && !!session?.token && roomFloor !== null && !!selectedSlot,
  })

  // Class times of everyone in the room (same block and room, approved students). No names.
  const roomQuery = useQuery({
    queryKey: ['room-timetable', user.id],
    queryFn: () => api.roomTimetable(session?.token ?? ''),
    enabled: !!session?.token && session.role === 'student',
  })
  const roomBusy = roomQuery.data?.schedules

  // Slots need 2 hours' notice, so hide the ones that are sooner (late at night, tomorrow's too).
  const now = useNow()
  const hasStarted = (slot: { startTime: string }, date = slotDate) => tooSoonToBook(date, slot.startTime, now)

  const { data: roomUsage } = useRoomUsage()
  // About 3 room cleanings a week: once the room has used its 156 for the year, only dustbin and corridor are left.
  const roomLimitReached = serviceType === 'ROOM_CLEANING' && !!roomUsage && roomUsage.used >= roomUsage.limit
  // Slots that can still be booked that day, marked when everyone in the room who uploaded has class.
  const pickable = (slots: NonNullable<typeof availability>['slots'] | undefined, date: string) =>
    (slots ?? []).filter((s) => !hasStarted(s, date)).map((s) => ({ ...s, blocked: slotClashes(roomBusy, date, s) }))
  const mainSlots = pickable(availability?.slots, slotDate)
  const backupSlots = pickable(backupAvailability?.slots, backupDate)

  const conflictsWithClass = (slot: { startTime: string; endTime: string }, date = slotDate) => slotClashes(roomBusy, date, slot)
  const freeSlots = (availability?.slots ?? []).filter((slot) => !slot.isFull && !hasStarted(slot) && !conflictsWithClass(slot)).length
  const noneFreeForRoom = !!roomBusy?.length && !!availability && freeSlots === 0 && availability.slots.some((slot) => !slot.isFull && !hasStarted(slot))

  const areas =
    serviceType === 'CORRIDOR_CLEANING'
      ? [`Corridor Floor ${roomFloor}`]
      : serviceType === 'DUSTBIN_CLEANING'
        ? dustbinWing ? [dustbinArea(dustbinWing)] : []
        : washroom ? (wing ? [washroomArea(wing)] : []) : [FULL_ROOM]

  // The one being repeated is closed, even if the saved list hasn't caught up yet.
  const open = mine.data?.find((r) => isOpen(r.status) && r.id !== repeat?.id)

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (!user.roomNo || roomFloor === null) {
      return setError('Set your block and room number in your profile first.')
    }
    if (serviceType === 'ROOM_CLEANING' && washroom && !wing) return setError(t('Pick which washroom: Wing A or Wing B.'))
    if (serviceType === 'DUSTBIN_CLEANING' && !dustbinWing) return setError(t('Pick which dustbin: Wing A or Wing B.'))
    if (!selectedSlot) {
      slotField.current?.scrollIntoView({ block: 'start', behavior: 'smooth' })
      return setError(t('Pick an available 15-minute time slot.'))
    }
    if (hasStarted(selectedSlot) || (backupSlot && hasStarted(backupSlot, backupDate))) {
      setSelectedSlot(null)
      setBackupSlot(null)
      return setError(t('Slots must be booked at least 2 hours ahead.'))
    }
    if (conflictsWithClass(selectedSlot)) return setError(t('None available in the room at that time. Pick another slot.'))

    create.mutate(
      {
        serviceType,
        floor: roomFloor,
        slotDate,
        slotStart: selectedSlot.startTime,
        slotEnd: selectedSlot.endTime,
        areas,
        note,
        parentRequestId: followUp ? repeat?.id : undefined,
        ...(backupSlot ? { backupSlotDate: backupDate, backupSlotStart: backupSlot.startTime, backupSlotEnd: backupSlot.endTime } : {}),
        freeTimes: [
          { date: slotDate, from: selectedSlot.startTime, to: selectedSlot.endTime },
          ...(backupSlot ? [{ date: backupDate, from: backupSlot.startTime, to: backupSlot.endTime }] : []),
        ],
      },
      {
        onSuccess: (r) => {
          toast.success(t('Request #{id} sent to your supervisor', { id: shortId(r.id) }), {
            description: `${areasLabel(areas)} · ${formatFreeTime({ date: slotDate, from: selectedSlot.startTime, to: selectedSlot.endTime })}`,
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
        <Link to="/student" aria-label={t('Back')} className="glass grid size-12 place-items-center rounded-full">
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
        <form onSubmit={submit} className="space-y-6">
          {repeat && (
            <p className="flex items-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm ring-1 ring-line">
              <RotateCcw className="size-4 shrink-0 text-brand-600" aria-hidden />
              {followUp ? t('Reported. Now pick a time to have it cleaned again.') : t('Filled in from request #{id}. Check the times, then send.', { id: shortId(repeat.id) })}
            </p>
          )}

          {/* Service Selector Cards */}
          <fieldset>
            <legend className="mb-2.5 text-sm font-semibold">{t('What needs cleaning?')}</legend>
            <div className="grid grid-cols-4 gap-2">
              {(
                [
                  ['ROOM_CLEANING', 'Room', false],
                  ['ROOM_CLEANING', 'Washroom', true],
                  ['DUSTBIN_CLEANING', 'Dustbin', false],
                  ['CORRIDOR_CLEANING', 'Corridor', false],
                ] as const
              ).map(([type, label, isWashroom]) => {
                // Washroom is saved as room cleaning with a washroom area.
                const selected = serviceType === type && (type !== 'ROOM_CLEANING' || washroom === isWashroom)
                return (
                <button
                  key={label}
                  type="button"
                  aria-pressed={selected}
                  onClick={() => {
                    setError('')
                    setServiceType(type)
                    if (type === 'ROOM_CLEANING') setWashroom(isWashroom)
                  }}
                  className={cn(
                    'glass flex min-w-0 flex-col items-center gap-1.5 rounded-3xl px-1 pb-3 pt-2 text-xs font-bold leading-tight transition',
                    selected
                      ? '!bg-[linear-gradient(150deg,#fff,#ffd9ae)] text-brand-700 outline-2 outline-brand-500'
                      : 'text-ink',
                  )}
                >
                  <ServiceArt service={label} className="w-[82%]" />
                  <span className="max-w-full break-words">{t(label)}</span>
                </button>
                )
              })}
            </div>
          </fieldset>

          {/* Dynamic Location Card */}
          {serviceType !== 'CORRIDOR_CLEANING' ? (
            <div className="relative isolate flex items-center gap-3 overflow-hidden rounded-3xl bg-[linear-gradient(120deg,#ffe3b3,#ffd2b0_60%,#dfe6ff)] p-5 ring-2 ring-white">
              <Doodles className="-z-10 opacity-[0.12]" />
              <div className="flex-1">
                <div className="text-xs font-semibold text-brand-700">{t('Room')}{roomFloor !== null && ` · ${floorName(roomFloor)}`}</div>
                <div className="text-2xl font-extrabold tracking-tight">
                  {blockName(blocks.data, user.blockId)} · {user.roomNo}
                </div>
              </div>
              <ServiceArt service={serviceType === 'DUSTBIN_CLEANING' ? 'Dustbin' : washroom ? 'Washroom' : 'Room'} className="-my-1 w-28 shrink-0" />
            </div>
          ) : (
            <div className="rounded-3xl bg-white p-4 ring-1 ring-line">
              <label className="block text-xs font-semibold text-muted" htmlFor="corridor-floor">
                {t('Floor')} ({blockName(blocks.data, user.blockId)})
              </label>
              <input
                id="corridor-floor"
                value={roomFloor === null ? '' : floorName(roomFloor)}
                readOnly
                disabled
                className="mt-2 w-full rounded-xl border border-line px-3 py-2 text-sm font-semibold"
              />
              <p className="mt-1.5 text-xs text-muted">{t('Locked to your room’s floor.')}</p>
            </div>
          )}

          {serviceType === 'ROOM_CLEANING' && washroom && (
            <div>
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
                      wing === w ? 'bg-brand-500 text-on-brand' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-300',
                    )}
                  >
                    {t(`Wing ${w}`)}
                  </button>
                ))}
              </div>
            </div>
          )}

          {serviceType === 'DUSTBIN_CLEANING' && (
            <fieldset>
              <legend className="mb-3 text-sm font-semibold">{t('Which dustbin?')}</legend>
              <div className="grid grid-cols-2 gap-2">
                {DUSTBIN_WINGS.map((w) => (
                  <button
                    key={w}
                    type="button"
                    aria-pressed={dustbinWing === w}
                    onClick={() => (setError(''), setDustbinWing(w))}
                    className={cn(
                      'h-12 rounded-2xl text-sm font-bold transition active:scale-95',
                      dustbinWing === w ? 'bg-brand-500 text-on-brand' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-300',
                    )}
                  >
                    {t(`Wing ${w}`)}
                  </button>
                ))}
              </div>
            </fieldset>
          )}

          {/* Floor-Group Capacity Slot Picker */}
          <fieldset ref={slotField} className="scroll-mt-16 space-y-3">
            <div className="flex items-center justify-between">
              <legend className="text-sm font-semibold">{t('Time slot')}</legend>
              <div className="flex gap-1.5">
                {[0, 1].map((offset) => {
                  const d = localDate(offset)
                  return (
                    <button
                      key={d}
                      type="button"
                      onClick={() => {
                        setSlotDate(d)
                        setSelectedSlot(null)
                        setBackupSlot(null)
                        setAddingBackup(false)
                      }}
                      className={cn(
                        'min-h-10 rounded-full px-4 text-xs font-semibold',
                        slotDate === d ? 'bg-brand-500 text-on-brand' : 'bg-white text-muted ring-1 ring-line',
                      )}
                    >
                      {offset === 0 ? t('Today') : t('Tomorrow')}
                    </button>
                  )
                })}
              </div>
            </div>

            {roomQuery.isLoading ? (
              <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted ring-1 ring-line">{t('Checking your room’s timetables…')}</p>
            ) : roomQuery.error ? (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
                {t('Your room’s timetables could not be loaded. All available slots remain selectable.')}
              </p>
            ) : (
              <div className="space-y-2">
                <RoomUploadNote room={roomQuery.data} />
                {noneFreeForRoom ? (
                  <p role="alert" className="rounded-xl bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 ring-1 ring-amber-200">
                    {t('None available in the room on this day. Try another day.')}
                  </p>
                ) : roomQuery.data && roomQuery.data.uploaded > 0 ? (
                  <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted ring-1 ring-line">
                    <span className="font-bold text-ink">{freeSlots === 1 ? t('1 free slot.') : t('{n} free slots.', { n: freeSlots })}</span> {t('Slots where everyone in your room who uploaded has class (with a 10-minute buffer) are greyed out below.')}
                  </p>
                ) : (
                  <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted ring-1 ring-line">
                    <Link to="/student/profile" className="font-semibold text-brand-700 underline">{t('Upload your VTOP timetable')}</Link> {t('so busy times in your room are left out.')}
                  </p>
                )}
              </div>
            )}

            {availability && mainSlots.length === 0 && <p className="text-xs text-muted">{t('No slots left for this day. Slots must be booked at least 2 hours ahead.')}</p>}
            <SlotPicker
              key={slotDate}
              slots={mainSlots}
              value={selectedSlot}
              onPick={(s) => {
                setError('')
                setSelectedSlot(s)
              }}
            />
          </fieldset>

          {selectedSlot && !addingBackup && (
            <button
              type="button"
              onClick={() => setAddingBackup(true)}
              className="glass flex min-h-14 w-full items-center gap-3 rounded-3xl px-4 py-3 text-left"
            >
              <span className="grid size-8 shrink-0 place-items-center rounded-full bg-brand-50 text-brand-700">
                <Plus className="size-4" aria-hidden />
              </span>
              <span className="text-sm">
                <span className="block font-bold">{t('Add a backup slot (optional)')}</span>
                <span className="block text-xs text-muted">{t("Used only if the first slot doesn't work out.")}</span>
              </span>
            </button>
          )}

          {selectedSlot && addingBackup && (
            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold">
                {t('Backup slot (optional)')} · {formatDay(backupDate + 'T12:00:00')}
              </legend>
              <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted ring-1 ring-line">
                {t("If the first slot doesn't work out, the housekeeper comes at this time instead. Your place is kept for you and let go as soon as your room is clean.")}
              </p>
              {backupAvailability && backupSlots.length === 0 && <p className="text-xs text-muted">{t('No slots left for this day. Slots must be booked at least 2 hours ahead.')}</p>}
              <SlotPicker key={backupDate} slots={backupSlots} value={backupSlot} onPick={setBackupSlot} />
              <button
                type="button"
                className="min-h-11 text-xs font-semibold text-muted underline"
                onClick={() => {
                  setBackupSlot(null)
                  setAddingBackup(false)
                }}
              >
                {t('No backup slot')}
              </button>
            </fieldset>
          )}

          <div>
            <label className="mb-2 block text-sm font-semibold" htmlFor="note">
              {t('Note (optional)')}
            </label>
            <Textarea id="note" rows={3} placeholder={t('e.g. Key is with warden, or tap is leaking')} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          {serviceType === 'ROOM_CLEANING' && roomUsage && <RoomUsageBar usage={roomUsage} className="rounded-2xl bg-white p-3 ring-1 ring-line" />}

          {/* Always in reach: what is being booked, and the button to send it. */}
          <div className="sticky bottom-0 z-30 -mx-5 rounded-t-3xl bg-white/95 px-5 pb-safe pt-3 shadow-[0_-8px_28px_rgba(110,60,20,.14)] backdrop-blur">
            <div className="space-y-2 pb-3">
              {error && (
                <div role="alert">
                  <ErrorNote message={error} />
                </div>
              )}
              <p className="text-sm font-bold" aria-live="polite">
                {areasLabel(areas) || t(serviceType === 'DUSTBIN_CLEANING' ? 'Dustbin' : 'Washroom')}
                {' · '}
                {selectedSlot ? formatFreeTime({ date: slotDate, from: selectedSlot.startTime, to: selectedSlot.endTime }) : <span className="font-semibold text-muted">{t('Pick a time')}</span>}
              </p>
              {backupSlot && (
                <p className="text-xs text-muted">{t('Backup: {time}', { time: formatFreeTime({ date: backupDate, from: backupSlot.startTime, to: backupSlot.endTime }) })}</p>
              )}
              <Button type="submit" size="lg" disabled={create.isPending || roomLimitReached}>
                {create.isPending ? t('Sending…') : t('Send request')}
              </Button>
            </div>
          </div>
        </form>
      )}
    </Page>
  )
}

