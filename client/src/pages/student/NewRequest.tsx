import { floorName } from '@/lib/blocks'
import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, RotateCcw } from 'lucide-react'
import { Doodles, ServiceArt, type Service } from '@/components/CleaningArt'
import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { DUSTBIN_WINGS, dustbinArea, extractFloor, FULL_ROOM, OLD_WASHROOM_AREA, washroomArea, WINGS, type DustbinWing, type Wing } from '@/lib/api/seed'
import { useAuth, useStudent } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useBlocks, useCreateRequest, useMyRequests, useNow, useRoomUsage } from '@/lib/queries'
import { RoomUsageBar } from '@/components/RoomUsage'
import { RoomUploadNote } from '@/components/RoomUploadNote'
import { slotClashes } from '@/lib/roomBusy'
import { Button, ErrorNote, Page, Textarea } from '@/components/ui'
import { cn, formatDay, localDate, shortId, tooSoonToBook } from '@/lib/utils'
import { isOpen, SERVICE_TYPE_LABEL, type CleaningRequest, type ServiceType } from '@/lib/types'
import { blockName } from './Home'

/** Slots run all day, so they are shown one part of the day at a time. Minutes from midnight. */
const DAY_PARTS = [
  { key: 'night', label: 'Night', hours: '12–6 AM', from: 0, to: 360 },
  { key: 'morning', label: 'Morning', hours: '6 AM–12', from: 360, to: 720 },
  { key: 'afternoon', label: 'Afternoon', hours: '12–5 PM', from: 720, to: 1020 },
  { key: 'evening', label: 'Evening', hours: '5 PM–12 AM', from: 1020, to: 1440 },
] as const
type DayPart = (typeof DAY_PARTS)[number]['key']
const minutesOf = (hhmm: string) => Number(hhmm.slice(0, 2)) * 60 + Number(hhmm.slice(3, 5))
const partOf = (hhmm: string): DayPart => DAY_PARTS.find((p) => minutesOf(hhmm) >= p.from && minutesOf(hhmm) < p.to)?.key ?? 'evening'

/**
 * Tabs for the parts of the day that have slots, each with how many are still free. With
 * nothing picked yet, the first daytime part with a free slot is shown (night last).
 */
function useDayParts<S extends { startTime: string; isFull: boolean; blocked?: boolean }>(slots: S[], picked: DayPart | null, selectedStart?: string) {
  const parts = DAY_PARTS.map((p) => {
    const inPart = slots.filter((s) => partOf(s.startTime) === p.key)
    return { ...p, count: inPart.length, free: inPart.filter((s) => !s.isFull && !s.blocked).length }
  }).filter((p) => p.count > 0)
  const active: DayPart | undefined =
    (picked && parts.some((p) => p.key === picked) ? picked : undefined) ??
    (selectedStart ? partOf(selectedStart) : undefined) ??
    // Daytime first; the night slots are offered last.
    [...parts.filter((p) => p.key !== 'night'), ...parts.filter((p) => p.key === 'night')].find((p) => p.free > 0)?.key ??
    parts[0]?.key
  // Slots anyone can take come first; full ones and ones that clash with a class go below them.
  const shown = slots.filter((s) => partOf(s.startTime) === active)
  return { parts, active, shown: [...shown.filter((s) => !s.isFull && !s.blocked), ...shown.filter((s) => s.isFull || s.blocked)] }
}

function DayPartTabs({ parts, active, onPick }: { parts: { key: DayPart; label: string; hours: string; free: number }[]; active?: DayPart; onPick: (p: DayPart) => void }) {
  if (parts.length < 2) return null
  return (
    <div role="tablist" aria-label={t('Time of day')} className="grid grid-cols-4 gap-1.5">
      {parts.map((p) => (
        <button
          key={p.key}
          type="button"
          role="tab"
          aria-selected={active === p.key}
          onClick={() => onPick(p.key)}
          className={cn(
            'rounded-xl px-1 py-2 text-center transition',
            active === p.key ? 'bg-brand-500 text-on-brand' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-300',
          )}
        >
          <span className="block text-xs font-bold">{t(p.label)}</span>
          <span className={cn('block text-[10px]', active === p.key ? 'text-on-brand/80' : 'text-muted')}>{t('{n} free', { n: p.free })}</span>
        </button>
      ))}
    </div>
  )
}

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
  const [selectedSlot, setSelectedSlot] = useState<{ startTime: string; endTime: string } | null>(null)
  // Optional backup slot on the next day: holds a place until today's cleaning is confirmed.
  const [backupSlot, setBackupSlot] = useState<{ startTime: string; endTime: string } | null>(null)
  const [note, setNote] = useState((followUp ? repeat?.closeReason : repeat?.note) ?? '')
  const [error, setError] = useState('')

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
  const [dayPart, setDayPart] = useState<DayPart | null>(null)
  const [backupDayPart, setBackupDayPart] = useState<DayPart | null>(null)
  const mainParts = useDayParts((availability?.slots ?? []).filter((s) => !hasStarted(s)).map((s) => ({ ...s, blocked: slotClashes(roomBusy, slotDate, s) })), dayPart, selectedSlot?.startTime)
  const backupParts = useDayParts((backupAvailability?.slots ?? []).filter((s) => !hasStarted(s, backupDate)).map((s) => ({ ...s, blocked: slotClashes(roomBusy, backupDate, s) })), backupDayPart, backupSlot?.startTime)

  // Slots when everyone in the room who uploaded has class are greyed out and listed below the free ones.
  const conflictsWithClass = (slot: { startTime: string; endTime: string }, date = slotDate) => slotClashes(roomBusy, date, slot)
  const freeSlots = (availability?.slots ?? []).filter((slot) => !slot.isFull && !hasStarted(slot) && !conflictsWithClass(slot)).length
  const recommendedCount = freeSlots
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
    if (!selectedSlot) return setError(t('Pick an available 15-minute time slot.'))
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
            description: `${SERVICE_TYPE_LABEL[serviceType]} · ${slotDate} ${selectedSlot.startTime}-${selectedSlot.endTime}`,
          })
          navigate('/student')
        },
        onError: (err) => setError(err.message),
      },
    )
  }

  return (
    <Page className="px-5 pt-safe pb-16">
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
                  {t(label)}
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
                Select Floor ({blockName(blocks.data, user.blockId)})
              </label>
              <input
                id="corridor-floor"
                value={roomFloor === null ? '' : floorName(roomFloor)}
                readOnly
                disabled
                className="mt-2 w-full rounded-xl border border-line px-3 py-2 text-sm font-semibold"
              />
              <p className="mt-1.5 text-xs text-muted">Locked to your room’s floor.</p>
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
          <fieldset className="space-y-3">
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
                        setDayPart(null)
                        setBackupDayPart(null)
                      }}
                      className={cn(
                        'rounded-full px-3 py-1 text-xs font-semibold',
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
                    <span className="font-bold text-ink">{recommendedCount === 1 ? t('1 free slot.') : t('{n} free slots.', { n: recommendedCount })}</span> {t('Slots where everyone in your room who uploaded has class (with a 10-minute buffer) are greyed out below.')}
                  </p>
                ) : (
                  <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted ring-1 ring-line">
                    <Link to="/student/profile" className="font-semibold text-brand-700 underline">{t('Upload your VTOP timetable')}</Link> {t('so busy times in your room are left out.')}
                  </p>
                )}
              </div>
            )}

            {availability && mainParts.parts.length === 0 && <p className="text-xs text-muted">{t('No slots left for this day. Slots must be booked at least 2 hours ahead.')}</p>}
            <DayPartTabs parts={mainParts.parts} active={mainParts.active} onPick={setDayPart} />
            {mainParts.parts.length > 0 && (
              <p className="text-xs text-muted">{t(DAY_PARTS.find((p) => p.key === mainParts.active)?.hours ?? '')}</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {mainParts.shown.map((s) => {
                const classConflict = conflictsWithClass(s)
                const recommended = !!roomQuery.data?.uploaded && !s.isFull && !classConflict
                const isSelected = selectedSlot?.startTime === s.startTime
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={s.isFull || classConflict}
                    onClick={() => {
                      setError('')
                      setSelectedSlot({ startTime: s.startTime, endTime: s.endTime })
                    }}
                    className={cn(
                      'flex flex-col rounded-2xl border p-3 text-left transition',
                      s.isFull || classConflict
                        ? 'cursor-not-allowed border-stone-200 bg-stone-100 text-stone-400'
                        : isSelected
                          ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500'
                          : recommended
                            ? 'border-emerald-300 bg-emerald-50 ring-1 ring-emerald-200 hover:border-emerald-400 hover:bg-emerald-100'
                            : 'border-line bg-white hover:border-brand-300',
                    )}
                  >
                    <span className="text-xs font-bold">{s.label}</span>
                    {recommended && <span className="mt-1 w-fit rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-emerald-800">{t('Recommended')}</span>}
                    {classConflict && <span className="mt-1 w-fit rounded-full bg-stone-200 px-2 py-0.5 text-[10px] font-bold text-stone-600">{t('None available in the room')}</span>}
                    <span className={cn('mt-1 text-[11px] font-semibold', s.isFull ? 'text-red-600' : 'text-emerald-700')}>
                      {s.isFull ? t('Full') : t('Free')}
                    </span>
                  </button>
                )
              })}
            </div>
          </fieldset>

          {selectedSlot && (
            <fieldset className="space-y-3">
              <legend className="text-sm font-semibold">
                {t('Backup slot (optional)')} · {formatDay(backupDate + 'T12:00:00')}
              </legend>
              <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted ring-1 ring-line">
                {t("If the first slot doesn't work out, the housekeeper comes at this time instead. Your place is kept for you and let go as soon as your room is clean.")}
              </p>
              <DayPartTabs parts={backupParts.parts} active={backupParts.active} onPick={setBackupDayPart} />
              <div className="grid grid-cols-3 gap-2">
                {backupParts.shown.map((s) => {
                  const isSelected = backupSlot?.startTime === s.startTime
                  const blocked = conflictsWithClass(s, backupDate)
                  const recommended = !!roomQuery.data?.uploaded && !s.isFull && !blocked
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={s.isFull || blocked}
                      aria-pressed={isSelected}
                      onClick={() => setBackupSlot(isSelected ? null : { startTime: s.startTime, endTime: s.endTime })}
                      className={cn(
                        'rounded-xl border px-2 py-2 text-center text-[11px] font-bold transition',
                        s.isFull || blocked
                          ? 'cursor-not-allowed border-stone-200 bg-stone-100 text-stone-400 line-through'
                          : isSelected
                            ? 'border-brand-500 bg-brand-50 ring-1 ring-brand-500'
                            : recommended
                              ? 'border-emerald-300 bg-emerald-50'
                              : 'border-line bg-white hover:border-brand-300',
                      )}
                    >
                      {s.startTime}–{s.endTime}
                    </button>
                  )
                })}
              </div>
              {backupSlot && (
                <button type="button" className="text-xs font-semibold text-muted underline" onClick={() => setBackupSlot(null)}>
                  {t('No backup slot')}
                </button>
              )}
            </fieldset>
          )}

          <div>
            <label className="mb-2 block text-sm font-semibold" htmlFor="note">
              {t('Note (optional)')}
            </label>
            <Textarea id="note" rows={3} placeholder={t('e.g. Key is with warden, or tap is leaking')} value={note} onChange={(e) => setNote(e.target.value)} />
          </div>

          {serviceType === 'ROOM_CLEANING' && roomUsage && <RoomUsageBar usage={roomUsage} className="rounded-2xl bg-white p-3 ring-1 ring-line" />}
          {error && <ErrorNote message={error} />}

          <Button type="submit" size="lg" disabled={create.isPending || roomLimitReached}>
            {create.isPending ? t('Sending…') : t('Send request')}
          </Button>
        </form>
      )}
    </Page>
  )
}

