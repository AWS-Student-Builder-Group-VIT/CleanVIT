import { ArrowLeft, ArrowRight, Check, DoorOpen, UserPlus, X } from 'lucide-react'
import { useState } from 'react'
import { Link } from 'react-router-dom'
import { toast } from 'sonner'
import { useStaff } from '@/lib/auth'
import { t } from '@/lib/i18n'
import { useDecideProfile, useDecideRoomChange, usePendingProfiles, useRoomChanges } from '@/lib/queries'
import { formatDay } from '@/lib/utils'
import { Button, Card, ErrorNote, Page, Spinner } from '@/components/ui'

/**
 * Warden controls: approve new students' rooms and room moves.
 * A supervisor sees their own block only; the MH Director sees every block.
 */
export default function Approvals() {
  const { isDirector, base } = useStaff()
  const profiles = usePendingProfiles()
  const rooms = useRoomChanges()
  const decideProfile = useDecideProfile()
  const decideRoom = useDecideRoomChange()
  // Which row is being decided, so only its buttons spin.
  const [busy, setBusy] = useState('')

  const onProfile = (userId: string, name: string, approve: boolean) => {
    setBusy(userId)
    decideProfile.mutate(
      { userId, approve },
      {
        onSuccess: () => toast.success(approve ? t('{name} can now request cleaning', { name }) : t("{name}'s room was rejected", { name })),
        onError: (e) => toast.error(e.message),
        onSettled: () => setBusy(''),
      },
    )
  }
  const onRoom = (id: string, name: string, approve: boolean) => {
    setBusy(id)
    decideRoom.mutate(
      { id, approve },
      {
        onSuccess: () => toast.success(approve ? t("{name}'s room was changed", { name }) : t("{name}'s room change was rejected", { name })),
        onError: (e) => toast.error(e.message),
        onSettled: () => setBusy(''),
      },
    )
  }

  return (
    <Page className="min-w-0 px-5 pb-10 pt-safe md:px-10">
      <header className="flex items-center gap-3 pt-6 md:pt-10">
        {!isDirector && (
          <Link to={base} aria-label={t('Back')} className="grid size-11 place-items-center rounded-full bg-white ring-1 ring-line md:hidden">
            <ArrowLeft className="size-5" />
          </Link>
        )}
        <div>
          <h1 className="text-[26px] font-extrabold tracking-tight md:text-[32px]">{t('Approvals')}</h1>
          <p className="text-sm text-muted">{isDirector ? t('Every hostel block.') : t('Students in your block.')}</p>
        </div>
      </header>

      <section className="mt-8 max-w-3xl">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <UserPlus className="size-5 text-brand-600" aria-hidden />
          {t('New students')}
        </h2>
        <p className="text-sm text-muted">{t('Check the room is right. Once approved, the student can request cleaning.')}</p>
        {profiles.isLoading ? (
          <Spinner />
        ) : profiles.error ? (
          <ErrorNote message={profiles.error.message} />
        ) : profiles.data?.length ? (
          <ul className="mt-4 space-y-2.5">
            {profiles.data.map((p) => (
              <li key={p.userId} className="flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line">
                <div className="grid size-14 shrink-0 place-items-center rounded-2xl bg-brand-50 text-center leading-tight text-brand-800">
                  <span>
                    <span className="block text-[11px] font-bold uppercase opacity-70">{p.blockName.replace('-block', '')}</span>
                    <span className="text-lg font-extrabold">{p.roomNumber}</span>
                  </span>
                </div>
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{p.studentName}</div>
                  <div className="text-sm text-muted">{t('{block}, room {room}', { block: p.blockName, room: p.roomNumber })}</div>
                </div>
                <div className="flex w-full gap-2 sm:w-auto">
                  <Button size="sm" variant="secondary" className="flex-1 sm:flex-none" disabled={!!busy} onClick={() => onProfile(p.userId, p.studentName, false)}>
                    <X className="size-4" aria-hidden />
                    {t('Reject')}
                  </Button>
                  <Button size="sm" variant="success" className="flex-1 sm:flex-none" loading={busy === p.userId} disabled={!!busy} onClick={() => onProfile(p.userId, p.studentName, true)}>
                    <Check className="size-4" aria-hidden />
                    {t('Approve')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Card className="mt-4 text-center text-muted">{t('No new students waiting.')}</Card>
        )}
      </section>

      <section className="mt-10 max-w-3xl">
        <h2 className="flex items-center gap-2 text-lg font-bold">
          <DoorOpen className="size-5 text-brand-600" aria-hidden />
          {t('Room changes')}
        </h2>
        <p className="text-sm text-muted">{t('Students moving into or out of {where}.', { where: isDirector ? t('any block') : t('your block') })}</p>
        {rooms.isLoading ? (
          <Spinner />
        ) : rooms.error ? (
          <ErrorNote message={rooms.error.message} />
        ) : rooms.data?.length ? (
          <ul className="mt-4 space-y-2.5">
            {rooms.data.map((c) => (
              <li key={c.id} className="flex flex-wrap items-center gap-3 rounded-3xl bg-white p-4 ring-1 ring-line">
                <div className="min-w-0 flex-1">
                  <div className="truncate font-bold">{c.studentName}</div>
                  <div className="flex items-center gap-1.5 text-sm text-muted">
                    <ArrowRight className="size-3.5" aria-hidden />
                    {t('{block}, room {room}', { block: c.toBlock, room: c.toRoom })} · {formatDay(c.createdAt)}
                  </div>
                </div>
                <div className="flex w-full gap-2 sm:w-auto">
                  <Button size="sm" variant="secondary" className="flex-1 sm:flex-none" disabled={!!busy} onClick={() => onRoom(c.id, c.studentName, false)}>
                    <X className="size-4" aria-hidden />
                    {t('Reject')}
                  </Button>
                  <Button size="sm" variant="success" className="flex-1 sm:flex-none" loading={busy === c.id} disabled={!!busy} onClick={() => onRoom(c.id, c.studentName, true)}>
                    <Check className="size-4" aria-hidden />
                    {t('Approve')}
                  </Button>
                </div>
              </li>
            ))}
          </ul>
        ) : (
          <Card className="mt-4 text-center text-muted">{t('No room changes waiting.')}</Card>
        )}
      </section>
    </Page>
  )
}
