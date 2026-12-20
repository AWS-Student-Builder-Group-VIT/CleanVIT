import { useQuery } from '@tanstack/react-query'
import { ArrowLeft, DoorOpen, Layers, RotateCcw, Sparkles, Trash2 } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { Link, useLocation, useNavigate } from 'react-router-dom'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { DUSTBIN_WINGS, dustbinArea, extractFloor, FULL_ROOM, OLD_WASHROOM_AREA, washroomArea, WINGS, type DustbinWing, type Wing } from '@/lib/api/seed'
import { useAuth, useStudent } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useBlocks, useCreateRequest, useMyRequests, useNow, useRoomUsage } from '@/lib/queries'
import { RoomUsageBar } from '@/components/RoomUsage'
import { Button, Chip, ErrorNote, Page, Textarea } from '@/components/ui'
import { cn, formatDay, localDate, shortId } from '@/lib/utils'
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
function useDayParts<S extends { startTime: string; isFull: boolean }>(slots: S[], picked: DayPart | null, selectedStart?: string) {
  const parts = DAY_PARTS.map((p) => {
    const inPart = slots.filter((s) => partOf(s.startTime) === p.key)
    return { ...p, count: inPart.length, free: inPart.filter((s) => !s.isFull).length }
  }).filter((p) => p.count > 0)
  const active: DayPart | undefined =
    (picked && parts.some((p) => p.key === picked) ? picked : undefined) ??
    (selectedStart ? partOf(selectedStart) : undefined) ??
    // Daytime first; the night slots are offered last.
    [...parts.filter((p) => p.key !== 'night'), ...parts.filter((p) => p.key === 'night')].find((p) => p.free > 0)?.key ??
    parts[0]?.key
  return { parts, active, shown: slots.filter((s) => partOf(s.startTime) === active) }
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
            active === p.key ? 'bg-brand-500 text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-300',
          )}
        >
          <span className="block text-xs font-bold">{t(p.label)}</span>
          <span className={cn('block text-[10px]', active === p.key ? 'text-ink/80' : 'text-muted')}>{t('{n} free', { n: p.free })}</span>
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
  const repeat = (useLocation().state as { repeat?: CleaningRequest } | null)?.repeat
  const repeatWing = WINGS.find((w) => repeat?.areas.includes(washroomArea(w)) || repeat?.areas.includes(OLD_WASHROOM_AREA[w])) ?? null
  const repeatDustbin = DUSTBIN_WINGS.find((w) => repeat?.areas.includes(dustbinArea(w))) ?? null

  const [serviceType, setServiceType] = useState<ServiceType>(repeat?.serviceType ?? 'ROOM_CLEANING')
  const [corridorFloor, setCorridorFloor] = useState<number>(() => (user.roomNo ? extractFloor(user.roomNo) : 1))
  const [fullRoom, setFullRoom] = useState(repeat ? !repeatWing && repeat.areas.includes(FULL_ROOM) : true)
  const [washroom, setWashroom] = useState(!!repeatWing)
  const [wing, setWing] = useState<Wing | null>(repeatWing)
  const [dustbinWing, setDustbinWing] = useState<DustbinWing | null>(repeatDustbin)
  const [slotDate, setSlotDate] = useState(localDate())
  const [selectedSlot, setSelectedSlot] = useState<{ startTime: string; endTime: string } | null>(null)
  // Optional backup slot on the next day: holds a place until today's cleaning is confirmed.
  const [backupSlot, setBackupSlot] = useState<{ startTime: string; endTime: string } | null>(null)
  const [note, setNote] = useState(repeat?.note ?? '')
  const [error, setError] = useState('')

  const roomFloor = user.roomNo ? extractFloor(user.roomNo) : null
  const activeFloor = serviceType === 'CORRIDOR_CLEANING' ? corridorFloor : roomFloor

  const { data: availability } = useQuery({
    queryKey: ['slot-availability', user.blockId, activeFloor, slotDate],
    queryFn: () => api.slotAvailability(session?.token ?? '', user.blockId!, activeFloor!, slotDate),
    enabled: !!user.blockId && !!session?.token && activeFloor !== null,
  })

  const backupDate = nextDay(slotDate)
  const { data: backupAvailability } = useQuery({
    queryKey: ['slot-availability', user.blockId, activeFloor, backupDate],
    queryFn: () => api.slotAvailability(session?.token ?? '', user.blockId!, activeFloor!, backupDate),
    enabled: !!user.blockId && !!session?.token && activeFloor !== null && !!selectedSlot,
  })

  const timetableQuery = useQuery({
    queryKey: ['student-timetable', user.id],
    queryFn: () => api.getTimetable(session?.token ?? ''),
    enabled: !!session?.token && session.role === 'student',
  })

  // Slots run all day, so hide today's slots that have already started.
  const now = useNow()
  const hasStarted = (slot: { startTime: string }) => {
    if (slotDate !== localDate()) return false
    const d = new Date(now)
    return Number(slot.startTime.slice(0, 2)) * 60 + Number(slot.startTime.slice(3, 5)) <= d.getHours() * 60 + d.getMinutes()
  }

  const { data: roomUsage } = useRoomUsage()
  // About 3 room cleanings a week: once the room has used its 156 for the year, only dustbin and corridor are left.
  const roomLimitReached = serviceType === 'ROOM_CLEANING' && !!roomUsage && roomUsage.used >= roomUsage.limit
  const [dayPart, setDayPart] = useState<DayPart | null>(null)
  const [backupDayPart, setBackupDayPart] = useState<DayPart | null>(null)
  const mainParts = useDayParts((availability?.slots ?? []).filter((s) => !hasStarted(s)), dayPart, selectedSlot?.startTime)
  const backupParts = useDayParts(backupAvailability?.slots ?? [], backupDayPart, backupSlot?.startTime)

  const conflictsWithClass = (slot: { startTime: string; endTime: string }, date = slotDate) => {
    const timetable = timetableQuery.data
    const jsDay = new Date(date + 'T12:00:00').getDay()
    const weekday = jsDay === 0 ? 7 : jsDay
    if (!timetable || weekday > 5) return false
    const start = Number(slot.startTime.slice(0, 2)) * 60 + Number(slot.startTime.slice(3, 5))
    const end = Number(slot.endTime.slice(0, 2)) * 60 + Number(slot.endTime.slice(3, 5))
    const bufferMinutes = 10
    return timetable.entries.some((entry) =>
      entry.dayOfWeek === weekday &&
      start < entry.endMinute + bufferMinutes &&
      end > entry.startMinute - bufferMinutes,
    )
  }

  // VTOP availability is based on the student's class schedule, not the cleaning type.
  // Apply the same class-free recommendations to room, dustbin and corridor requests.
  const recommendedCount = availability?.slots.filter((slot) => !slot.isFull && !hasStarted(slot) && !conflictsWithClass(slot)).length ?? 0

  const areas =
    serviceType === 'CORRIDOR_CLEANING'
      ? [`Corridor Floor ${corridorFloor}`]
      : serviceType === 'DUSTBIN_CLEANING'
        ? dustbinWing ? [dustbinArea(dustbinWing)] : []
        : [...(fullRoom ? [FULL_ROOM] : []), ...(washroom && wing ? [washroomArea(wing)] : [])]

  const open = mine.data?.find((r) => isOpen(r.status))

  const submit = (e: FormEvent) => {
    e.preventDefault()
    if (serviceType !== 'CORRIDOR_CLEANING' && (!user.roomNo || activeFloor === null)) {
      return setError('Set your block and room number in your profile first.')
    }
    if (serviceType === 'ROOM_CLEANING') {
      if (washroom && !wing) return setError(t('Pick which washroom: Wing A or Wing B.'))
      if (areas.length === 0) return setError(t('Pick at least one thing to clean.'))
    }
    if (serviceType === 'DUSTBIN_CLEANING' && !dustbinWing) return setError(t('Pick which dustbin: Wing A or Wing B.'))
    if (!selectedSlot) return setError(t('Pick an available 15-minute time slot.'))

    create.mutate(
      {
        serviceType,
        floor: activeFloor ?? corridorFloor,
        slotDate,
        slotStart: selectedSlot.startTime,
        slotEnd: selectedSlot.endTime,
        areas,
        note,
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
    <Page className="px-5 pt-safe pb-12">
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
        <form onSubmit={submit} className="space-y-6">
          {repeat && (
            <p className="flex items-center gap-2 rounded-2xl bg-white px-4 py-3 text-sm ring-1 ring-line">
              <RotateCcw className="size-4 shrink-0 text-brand-600" aria-hidden />
              {t('Filled in from request #{id}. Check the times, then send.', { id: shortId(repeat.id) })}
            </p>
          )}

          {/* Service Selector Cards */}
          <fieldset>
            <legend className="mb-2.5 text-sm font-semibold">Select cleaning service</legend>
            <div className="grid grid-cols-3 gap-2">
              {(
                [
                  ['ROOM_CLEANING', 'Room', Sparkles],
                  ['DUSTBIN_CLEANING', 'Dustbin', Trash2],
                  ['CORRIDOR_CLEANING', 'Corridor', Layers],
                ] as const
              ).map(([type, label, Icon]) => (
                <button
                  key={type}
                  type="button"
                  onClick={() => {
                    setError('')
                    setServiceType(type)
                  }}
                  className={cn(
                    'flex flex-col items-center gap-1.5 rounded-2xl border p-3 text-xs font-bold transition',
                    serviceType === type
                      ? 'border-brand-500 bg-brand-50 text-brand-700 ring-1 ring-brand-500'
                      : 'border-line bg-white text-ink hover:border-brand-300',
                  )}
                >
                  <Icon className="size-5" />
                  {label}
                </button>
              ))}
            </div>
          </fieldset>

          {/* Dynamic Location Card */}
          {serviceType !== 'CORRIDOR_CLEANING' ? (
            <div className="flex items-center gap-3 rounded-3xl bg-brand-50 p-4 text-brand-900">
              <DoorOpen className="size-6 text-brand-600" aria-hidden />
              <div className="flex-1">
                <div className="text-xs font-semibold text-brand-700">{t('Room')} · Floor {activeFloor}</div>
                <div className="text-lg font-bold">
                  {blockName(blocks.data, user.blockId)} · {user.roomNo}
                </div>
              </div>
              <Link to="/student/profile" className="text-sm font-semibold text-brand-700 underline-offset-4 hover:underline">
                {t('Change')}
              </Link>
            </div>
          ) : (
            <div className="rounded-3xl bg-white p-4 ring-1 ring-line">
              <label className="block text-xs font-semibold uppercase tracking-wider text-muted" htmlFor="corridor-floor">
                Select Floor ({blockName(blocks.data, user.blockId)})
              </label>
              <input
                id="corridor-floor"
                type="number"
                min={0}
                max={20}
                value={corridorFloor}
                onChange={(e) => setCorridorFloor(Number(e.target.value))}
                className="mt-2 w-full rounded-xl border border-line px-3 py-2 text-sm font-semibold"
              />
              <p className="mt-1.5 text-xs text-muted">Corridor cleaning does not require a room number.</p>
            </div>
          )}

          {serviceType === 'ROOM_CLEANING' && (
            <fieldset>
              <legend className="mb-3 text-sm font-semibold">{t('What needs cleaning?')}</legend>
              <div className="flex flex-wrap gap-2">
                <Chip selected={fullRoom} onClick={() => { setError(''); setFullRoom(true); setWashroom(false) }}>
                  {t(FULL_ROOM)}
                </Chip>
                <Chip selected={washroom} onClick={() => { setError(''); setWashroom(true); setFullRoom(false) }}>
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
                          wing === w ? 'bg-brand-500 text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-300',
                        )}
                      >
                        {t(`Wing ${w}`)}
                      </button>
                    ))}
                  </div>
                </div>
              )}
            </fieldset>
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
                      dustbinWing === w ? 'bg-brand-500 text-white' : 'bg-white text-ink ring-1 ring-line hover:ring-brand-300',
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
              <legend className="text-sm font-semibold">
                Time slot · {availability?.floorGroupName ?? `Floor ${activeFloor}`}
              </legend>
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
                        slotDate === d ? 'bg-brand-500 text-white' : 'bg-white text-muted ring-1 ring-line',
                      )}
                    >
                      {offset === 0 ? t('Today') : t('Tomorrow')}
                    </button>
                  )
                })}
              </div>
            </div>

            {timetableQuery.isLoading ? (
              <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted ring-1 ring-line">{t('Checking your saved timetable…')}</p>
            ) : timetableQuery.error ? (
              <p className="rounded-xl bg-amber-50 px-3 py-2 text-xs text-amber-900 ring-1 ring-amber-200">
                {t('Your timetable could not be loaded. All available slots remain selectable without timetable recommendations.')}
              </p>
            ) : timetableQuery.data ? (
              <p className="rounded-xl bg-emerald-50 px-3 py-2 text-xs text-emerald-900 ring-1 ring-emerald-200">
                <span className="font-bold">{recommendedCount === 1 ? t('1 recommended slot.') : t('{n} recommended slots.', { n: recommendedCount })}</span> {t('Green-highlighted times have no class overlap (including a 10-minute buffer). You can still choose any available slot.')}
              </p>
            ) : (
              <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted ring-1 ring-line">
                <Link to="/student/profile" className="font-semibold text-brand-700 underline">{t('Upload your VTOP timetable')}</Link> {t('to get class-free slot recommendations.')}
              </p>
            )}

            <DayPartTabs parts={mainParts.parts} active={mainParts.active} onPick={setDayPart} />
            {mainParts.parts.length > 0 && (
              <p className="text-xs text-muted">{t(DAY_PARTS.find((p) => p.key === mainParts.active)?.hours ?? '')}</p>
            )}
            <div className="grid grid-cols-2 gap-2">
              {mainParts.shown.map((s) => {
                const classConflict = conflictsWithClass(s)
                const recommended = !!timetableQuery.data && !s.isFull && !classConflict
                const isSelected = selectedSlot?.startTime === s.startTime
                return (
                  <button
                    key={s.id}
                    type="button"
                    disabled={s.isFull}
                    onClick={() => {
                      setError('')
                      setSelectedSlot({ startTime: s.startTime, endTime: s.endTime })
                    }}
                    className={cn(
                      'flex flex-col rounded-2xl border p-3 text-left transition',
                      s.isFull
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
                    {classConflict && <span className="mt-1 w-fit rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">{t('Class overlap')}</span>}
                    <span className={cn('mt-1 text-[11px] font-semibold', s.isFull ? 'text-red-600' : 'text-emerald-700')}>
                      {s.isFull ? 'FULL (5/5)' : `${s.occupied}/${s.maxCapacity} occupied`}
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
                  const recommended = serviceType === 'ROOM_CLEANING' && !!timetableQuery.data && !s.isFull && !conflictsWithClass(s, backupDate)
                  return (
                    <button
                      key={s.id}
                      type="button"
                      disabled={s.isFull}
                      aria-pressed={isSelected}
                      onClick={() => setBackupSlot(isSelected ? null : { startTime: s.startTime, endTime: s.endTime })}
                      className={cn(
                        'rounded-xl border px-2 py-2 text-center text-[11px] font-bold transition',
                        s.isFull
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
