import { Users } from 'lucide-react'
import { t } from '@/lib/i18n'
import type { RoomTimetable } from '@/lib/types'

/** Tells the student how many people in their room have uploaded a timetable. Counts only, never names. */
export function RoomUploadNote({ room }: { room: RoomTimetable | undefined }) {
  if (!room || room.roommates < 2) return null
  const { roommates, uploaded, selfUploaded } = room
  const othersLeft = roommates - uploaded
  let text: string
  if (uploaded === 0) text = t('Nobody in your room has uploaded a timetable yet. Be the first one.')
  else if (!selfUploaded && othersLeft === 0) text = t("You're the only one left to upload your timetable.")
  else if (othersLeft === 0) text = t('Everyone in your room has uploaded a timetable.')
  else text = t('{u} of {n} people in your room have uploaded a timetable.', { u: uploaded, n: roommates })
  return (
    <p className="flex items-start gap-2 rounded-xl bg-brand-50 px-3 py-2 text-xs text-brand-900 ring-1 ring-brand-100">
      <Users className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>{text}</span>
    </p>
  )
}
