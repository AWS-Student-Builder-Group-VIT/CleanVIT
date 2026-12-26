import { useMemo, useState, type ClipboardEvent, type FormEvent } from 'react'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { CalendarDays, ChevronDown, RefreshCw, Trash2, UploadCloud } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import type { StudentTimetable, TimetableEntry, TimetableEntryInput } from '@/lib/types'
import { Button, Card, ErrorNote, Spinner } from '@/components/ui'
import { VtopTutorial } from '@/components/VtopTutorial'
import { t } from '@/lib/i18n'
import { RoomUploadNote } from '@/components/RoomUploadNote'

const MAX_IMPORT_BYTES = 80 * 1024
const VTOP_FORMAT_EXAMPLE = [
  '| Sl.No | Class Group | Course | L T P J C | Category | Course Option | Class Id | Slot/ Venue | Faculty Details | Registered / Updated Date & Time | Attendance Date/ Type | Status & Ref. No. |',
  '| :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |',
  '| 1 | General (Semester) | BACSE201 - Models of Computation<br>( Theory Only ) | 3 1 0 0 4.0 | Programme Core Courses | Regular | VL2026270500985 | C2+TC2+TCC2 -<br><br>PRP333 | ISLABUDEEN M -<br><br>SCOPE | 01-Nov-2026 14:05 | 02-Nov-2026<br>**- Biometric** | Registered and Approved<br> |',
].join('\n')

const DAYS = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday']

function clock(minutes: number) {
  const hour = Math.floor(minutes / 60)
  const min = minutes % 60
  const suffix = hour >= 12 ? 'PM' : 'AM'
  const hour12 = hour % 12 || 12
  return String(hour12) + ':' + String(min).padStart(2, '0') + ' ' + suffix
}

function timeToMinutes(value: string) {
  const [hour, minute] = value.split(':').map(Number)
  return hour * 60 + minute
}

function dayEntries(timetable: StudentTimetable) {
  return DAYS.map((day, index) => ({
    day,
    entries: timetable.entries.filter((entry) => entry.dayOfWeek === index + 1),
  }))
}

function ClassItem({
  entry,
  editing,
  saving,
  onRemove,
}: {
  entry: TimetableEntry
  editing: boolean
  saving: boolean
  onRemove: (id: string) => void
}) {
  return (
    <div className="rounded-2xl bg-stone-50 p-3 ring-1 ring-line">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm font-bold">{entry.courseCode}</span>
        <div className="flex items-center gap-2">
          <span className="rounded-full bg-white px-2.5 py-1 text-[11px] font-semibold text-muted ring-1 ring-line">
            {entry.slotCode}
          </span>
          {editing && (
            <button
              type="button"
              disabled={saving}
              onClick={() => onRemove(entry.id)}
              className="rounded-full px-2.5 py-1 text-xs font-semibold text-red-700 hover:bg-red-50 disabled:opacity-50"
              aria-label={t('Remove {course} class slot', { course: entry.courseCode })}
            >
              {t('Remove')}
            </button>
          )}
        </div>
      </div>
      <p className="mt-1 text-sm font-semibold">{entry.courseTitle}</p>
      <p className="mt-1 text-xs text-muted">
        {clock(entry.startMinute)} - {clock(entry.endMinute)}
        {entry.classType ? ' | ' + entry.classType : ''}
      </p>
      {entry.venue && <p className="mt-1 text-xs text-muted">{entry.venue}</p>}
    </div>
  )
}

export default function TimetableManager({ token, studentId }: { token: string; studentId: string }) {
  const queryClient = useQueryClient()
  const [sourceText, setSourceText] = useState('')
  const [semester, setSemester] = useState('')
  const [editingSlots, setEditingSlots] = useState(false)
  const [manualClass, setManualClass] = useState({
    courseCode: '',
    courseTitle: '',
    classType: '',
    slotCode: 'MANUAL',
    dayOfWeek: '1',
    startTime: '09:00',
    endTime: '09:50',
    venue: '',
  })

  const timetable = useQuery({
    queryKey: ['student-timetable', studentId],
    queryFn: () => api.getTimetable(token),
    enabled: !!token,
  })

  const roomTimetable = useQuery({
    queryKey: ['room-timetable', studentId],
    queryFn: () => api.roomTimetable(token),
    enabled: !!token,
  })
  const refreshRoom = () => queryClient.invalidateQueries({ queryKey: ['room-timetable'] })

  const importMutation = useMutation({
    mutationFn: (input: { sourceText: string; semester?: string }) => api.importTimetable(token, input),
    onSuccess: async (saved) => {
      await queryClient.setQueryData(['student-timetable', studentId], saved)
      void refreshRoom()
      setSourceText('')
      toast.success(t('Your VTOP timetable has been imported.'))
    },
  })

  const editEntriesMutation = useMutation({
    mutationFn: (entries: TimetableEntryInput[]) => api.saveTimetableEntries(token, entries),
    onSuccess: async (saved) => {
      await queryClient.setQueryData(['student-timetable', studentId], saved)
      void refreshRoom()
      toast.success(t('Your class slots have been updated.'))
    },
  })

  const deleteMutation = useMutation({
    mutationFn: () => api.deleteTimetable(token),
    onSuccess: async () => {
      await queryClient.setQueryData(['student-timetable', studentId], null)
      void refreshRoom()
      toast.success(t('Timetable removed.'))
    },
  })

  const byDay = useMemo(
    () => (timetable.data ? dayEntries(timetable.data) : []),
    [timetable.data],
  )

  const importTable = (event: FormEvent) => {
    event.preventDefault()
    if (!sourceText.trim()) return
    if (new Blob([sourceText]).size > MAX_IMPORT_BYTES) {
      toast.error(t('The pasted timetable must be 80 KB or smaller.'))
      return
    }
    importMutation.mutate({
      sourceText,
      ...(semester.trim() ? { semester: semester.trim() } : {}),
    })
  }

  const handleTablePaste = (event: ClipboardEvent<HTMLTextAreaElement>) => {
    const html = event.clipboardData.getData('text/html')
    if (!html || !/<table\b/i.test(html)) return

    const doc = new DOMParser().parseFromString(html, 'text/html')
    const table = [...doc.querySelectorAll('table')].find((candidate) => {
      const cells = [...candidate.querySelectorAll('tr')].flatMap((row) =>
        [...row.querySelectorAll(':scope > th, :scope > td')].map((cell) =>
          (cell.textContent ?? '').replace(/\s+/g, ' ').trim(),
        ),
      )
      return cells.some((cell) => /^course$/i.test(cell)) &&
        cells.some((cell) => /slot\s*\/\s*venue/i.test(cell))
    })
    if (!table) return

    const rows = [...table.querySelectorAll('tr')]
      .map((row) => [...row.querySelectorAll(':scope > th, :scope > td')].map((cell) =>
        (cell.innerHTML.replace(/<br\s*\/?\s*>/gi, ' ').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim(),
      ))
      .filter((row) => row.length > 0)
    const headerIndex = rows.findIndex((row) =>
      row.some((cell) => /^course$/i.test(cell)) &&
      row.some((cell) => /slot\s*\/\s*venue/i.test(cell)),
    )
    if (headerIndex < 0) return

    const markdown = rows.slice(headerIndex).map((row) =>
      '| ' + row.map((cell) => cell.replace(/\|/g, '/')).join(' | ') + ' |',
    ).join('\n')

    event.preventDefault()
    setSourceText(markdown)
    toast.success(t('VTOP table pasted. Review it, then import.'))
  }

  const toEditableEntries = (entries: TimetableEntry[]): TimetableEntryInput[] =>
    entries.map(({ id: _id, dayLabel: _dayLabel, ...entry }) => entry)

  const removeClassSlot = (id: string) => {
    if (!timetable.data) return
    const remaining = timetable.data.entries.filter((entry) => entry.id !== id)
    editEntriesMutation.mutate(toEditableEntries(remaining))
  }

  const addManualClass = (event: FormEvent) => {
    event.preventDefault()
    if (!timetable.data) return

    const courseCode = manualClass.courseCode.trim().toUpperCase()
    const courseTitle = manualClass.courseTitle.trim()
    const startMinute = timeToMinutes(manualClass.startTime)
    const endMinute = timeToMinutes(manualClass.endTime)
    const dayOfWeek = Number(manualClass.dayOfWeek)

    if (!courseCode || !courseTitle) {
      toast.error(t('Enter a course code and course name.'))
      return
    }
    if (!Number.isFinite(startMinute) || !Number.isFinite(endMinute) || endMinute <= startMinute) {
      toast.error(t('Enter valid start and end times. The end time must be later.'))
      return
    }

    const entry: TimetableEntryInput = {
      courseCode,
      courseTitle,
      classType: manualClass.classType.trim() || null,
      slotCode: manualClass.slotCode.trim().toUpperCase() || 'MANUAL',
      dayOfWeek,
      startMinute,
      endMinute,
      venue: manualClass.venue.trim() || null,
    }
    editEntriesMutation.mutate([...toEditableEntries(timetable.data.entries), entry], {
      onSuccess: () => setManualClass((current) => ({
        ...current,
        courseCode: '',
        courseTitle: '',
        classType: '',
        slotCode: 'MANUAL',
        venue: '',
      })),
    })
  }

  const removeTimetable = () => {
    if (window.confirm(t('Remove your saved timetable? Cleaning requests will still work, but timetable recommendations will stop.'))) {
      deleteMutation.mutate()
    }
  }

  return (
    <Card className="mt-4">
      <div className="flex items-start gap-3">
        <span className="grid size-11 shrink-0 place-items-center rounded-2xl bg-brand-50 text-brand-700">
          <CalendarDays className="size-5" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <h2 className="text-lg font-extrabold">{t('My class timetable')}</h2>
          <p className="mt-1 text-sm text-muted">
            {t("Import your VTOP registered-course table. CleanVIT uses the weekly classes of everyone in your room to show only the cleaning slots when nobody has class.")}
          </p>
          <div className="mt-2"><RoomUploadNote room={roomTimetable.data} /></div>
        </div>
      </div>

      <VtopTutorial />

      {timetable.isLoading ? (
        <div className="mt-4"><Spinner /></div>
      ) : timetable.error ? (
        <div className="mt-4"><ErrorNote message={(timetable.error as Error).message} /></div>
      ) : (
        <>
          {timetable.data ? (
            <div className="mt-4 space-y-4">
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-emerald-50 p-3 ring-1 ring-emerald-200">
                <div>
                  <p className="text-sm font-bold text-emerald-900">
                    {timetable.data.semester || t('Saved timetable')}
                  </p>
                  <p className="text-xs text-emerald-800">
                    {t('{courses} courses · {periods} weekly class periods', { courses: timetable.data.courseCount, periods: timetable.data.sessionCount })}
                  </p>
                  <p className="mt-1 text-[11px] text-emerald-800">
                    {t('Updated {time}', { time: new Date(timetable.data.importedAt).toLocaleString() })}
                  </p>
                </div>
                <Button size="sm" variant="ghost" className="w-auto text-red-700" onClick={removeTimetable} loading={deleteMutation.isPending}>
                  <Trash2 className="size-4" aria-hidden />
                  {t('Remove')}
                </Button>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 border-t border-line pt-4">
                <div>
                  <h3 className="text-sm font-bold">{t('Your weekly class slots')}</h3>
                  <p className="mt-0.5 text-xs text-muted">
                    {t('You can change this list any time. Imported slots are not locked.')}
                  </p>
                </div>
                <Button
                  type="button"
                  size="sm"
                  variant="ghost"
                  className="w-auto"
                  disabled={editEntriesMutation.isPending}
                  onClick={() => setEditingSlots((value) => !value)}
                >
                  {editingSlots ? t('Done editing') : t('Edit class slots')}
                </Button>
              </div>

              {editingSlots && (
                <div className="space-y-3 rounded-2xl bg-stone-50 p-3 ring-1 ring-line">
                  <div>
                    <p className="text-sm font-bold">{t('Add a class slot manually')}</p>
                    <p className="mt-1 text-xs text-muted">
                      {t('Add a missing class, a changed class time, or any slot that was not in your VTOP copy.')}
                    </p>
                  </div>
                  <form onSubmit={addManualClass} className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block text-xs font-semibold">
                      {t('Course code')}
                      <input
                        value={manualClass.courseCode}
                        required
                        onChange={(event) => setManualClass((current) => ({ ...current, courseCode: event.target.value }))}
                        maxLength={30}
                        placeholder={t('e.g. {example}', { example: 'BACSE201' })}
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-normal outline-none focus:border-brand-400"
                      />
                    </label>
                    <label className="block text-xs font-semibold">
                      {t('Slot label')}
                      <input
                        value={manualClass.slotCode}
                        onChange={(event) => setManualClass((current) => ({ ...current, slotCode: event.target.value }))}
                        maxLength={20}
                        placeholder={t('e.g. {example}', { example: 'MANUAL' })}
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-normal outline-none focus:border-brand-400"
                      />
                    </label>
                    <label className="block text-xs font-semibold sm:col-span-2">
                      {t('Course name')}
                      <input
                        value={manualClass.courseTitle}
                        required
                        onChange={(event) => setManualClass((current) => ({ ...current, courseTitle: event.target.value }))}
                        maxLength={160}
                        placeholder={t('e.g. {example}', { example: 'Models of Computation' })}
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-normal outline-none focus:border-brand-400"
                      />
                    </label>
                    <label className="block text-xs font-semibold">
                      {t('Class type (optional)')}
                      <input
                        value={manualClass.classType}
                        onChange={(event) => setManualClass((current) => ({ ...current, classType: event.target.value }))}
                        maxLength={80}
                        placeholder={t('Theory / Lab / Tutorial')}
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-normal outline-none focus:border-brand-400"
                      />
                    </label>
                    <label className="block text-xs font-semibold">
                      {t('Day')}
                      <select
                        value={manualClass.dayOfWeek}
                        onChange={(event) => setManualClass((current) => ({ ...current, dayOfWeek: event.target.value }))}
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-normal outline-none focus:border-brand-400"
                      >
                        {DAYS.map((day, index) => <option key={day} value={index + 1}>{t(day)}</option>)}
                      </select>
                    </label>
                    <label className="block text-xs font-semibold">
                      {t('Starts')}
                      <input
                        type="time"
                        required
                        value={manualClass.startTime}
                        onChange={(event) => setManualClass((current) => ({ ...current, startTime: event.target.value }))}
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-normal outline-none focus:border-brand-400"
                      />
                    </label>
                    <label className="block text-xs font-semibold">
                      {t('Ends')}
                      <input
                        type="time"
                        required
                        value={manualClass.endTime}
                        onChange={(event) => setManualClass((current) => ({ ...current, endTime: event.target.value }))}
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-normal outline-none focus:border-brand-400"
                      />
                    </label>
                    <label className="block text-xs font-semibold sm:col-span-2">
                      {t('Venue (optional)')}
                      <input
                        value={manualClass.venue}
                        onChange={(event) => setManualClass((current) => ({ ...current, venue: event.target.value }))}
                        maxLength={80}
                        placeholder={t('e.g. {example}', { example: 'PRP333' })}
                        className="mt-1 h-10 w-full rounded-xl border border-line bg-white px-3 text-sm font-normal outline-none focus:border-brand-400"
                      />
                    </label>
                    <div className="sm:col-span-2">
                      <Button type="submit" size="md" disabled={editEntriesMutation.isPending}>
                        {editEntriesMutation.isPending ? t('Saving…') : t('Add class slot')}
                      </Button>
                    </div>
                  </form>
                  <p className="text-xs text-muted">
                    {t('To remove an imported or manually added class, use Remove on its card below.')}
                  </p>
                </div>
              )}

              <div className="space-y-2">
                {byDay.map(({ day, entries }) => (
                  <details
                    key={day}
                    className="group overflow-hidden rounded-2xl bg-stone-50 ring-1 ring-line"
                  >
                    <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-3 px-4 py-3 [&::-webkit-details-marker]:hidden">
                      <span className="min-w-0">
                        <span className="block text-sm font-bold">{t(day)}</span>
                        <span className="mt-0.5 block text-xs text-muted">
                          {entries.length === 1 ? t('1 class') : t('{n} classes', { n: entries.length })}
                        </span>
                      </span>
                      <ChevronDown
                        className="size-4 shrink-0 text-muted transition-transform duration-200 group-open:rotate-180"
                        aria-hidden
                      />
                    </summary>
                    <div className="space-y-2 border-t border-line/70 px-3 pb-3 pt-3">
                      {entries.length ? (
                        entries.map((entry) => (
                          <ClassItem
                            key={entry.id}
                            entry={entry}
                            editing={editingSlots}
                            saving={editEntriesMutation.isPending}
                            onRemove={removeClassSlot}
                          />
                        ))
                      ) : (
                        <p className="rounded-xl bg-white px-3 py-2 text-xs text-muted">
                          {editingSlots ? t('No classes. Add a slot above.') : t('No registered classes')}
                        </p>
                      )}
                    </div>
                  </details>
                ))}
              </div>

              {editEntriesMutation.error && (
                <ErrorNote message={(editEntriesMutation.error as Error).message} />
              )}

              <div className="border-t border-line pt-4">
                <p className="text-sm font-semibold">{t('Replace timetable with a fresh VTOP copy')}</p>
              </div>
            </div>
          ) : (
            <div className="mt-4 rounded-2xl bg-stone-50 p-3 text-sm text-muted">
              {t('No timetable imported yet. Add it once and CleanVIT can suggest class-free cleaning slots.')}
            </div>
          )}

          <form onSubmit={importTable} className="mt-4 space-y-3">
            <label htmlFor="timetable-semester" className="block text-sm font-semibold">{t('Semester (optional)')}</label>
            <input
              id="timetable-semester"
              value={semester}
              onChange={(event) => setSemester(event.target.value)}
              maxLength={60}
              placeholder={t('e.g. {example}', { example: 'Winter Semester 2026–27' })}
              className="h-11 w-full rounded-2xl border border-line bg-white px-3 text-sm outline-none focus:border-brand-400"
            />

            <div className="space-y-2">
              <label className="block text-sm font-semibold" htmlFor="vtop-timetable">
                {t('Paste the VTOP registered-course table')}
              </label>
              <p className="text-xs leading-relaxed text-muted">
                {t('Copy the complete registered-course table directly from VTOP, including its column headings, then paste it here. CleanVIT accepts the Markdown table or tab-separated text copied from the browser. Include every registered course row.')}
              </p>
              <details className="rounded-2xl bg-stone-50 ring-1 ring-line">
                <summary className="cursor-pointer px-3 py-2 text-sm font-semibold">
                  {t('Show the required table format')}
                </summary>
                <pre className="max-h-64 overflow-auto whitespace-pre px-3 pb-3 text-[11px] leading-relaxed text-muted">{VTOP_FORMAT_EXAMPLE}</pre>
              </details>
            </div>
            <textarea
              id="vtop-timetable"
              rows={8}
              value={sourceText}
              onChange={(event) => setSourceText(event.target.value)}
              onPaste={handleTablePaste}
              placeholder={t('Copy the complete registered-course table from VTOP and paste it here. Keep all columns and registered course rows.')}
              className="w-full rounded-2xl border border-line bg-white p-3 text-sm leading-relaxed outline-none focus:border-brand-400"
            />

            {importMutation.error && (
              <ErrorNote message={(importMutation.error as Error).message} />
            )}

            <Button type="submit" size="lg" disabled={!sourceText.trim() || importMutation.isPending}>
              {importMutation.isPending ? (
                <><RefreshCw className="size-4 animate-spin" aria-hidden /> {t('Importing timetable…')}</>
              ) : (
                <><UploadCloud className="size-4" aria-hidden /> {t('Import VTOP timetable')}</>
              )}
            </Button>
            <p className="text-xs leading-relaxed text-muted">
              {t('CleanVIT stores parsed course slots only. Do not enter your VTOP password here. Unknown slot codes are rejected instead of being treated as free time.')}
            </p>
          </form>
        </>
      )}
    </Card>
  )
}
