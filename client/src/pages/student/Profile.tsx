import { Download, LogOut, MapPin, RotateCcw } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { toast } from 'sonner'
import { api, type ApiError } from '@/lib/api'
import { resetMockDb } from '@/lib/api/mock'
import { useAuth, useStudent } from '@/lib/auth'
import { useInstallPrompt } from '@/lib/install'
import { t } from '@/lib/i18n'
import { useBlocks } from '@/lib/queries'
import { LanguagePicker } from '@/components/LanguagePicker'
import { Partners } from '@/components/Partners'
import { Button, Card, Chip, ErrorNote, Input, Page } from '@/components/ui'
import { blockName } from './Home'
import TimetableManager from './TimetableManager'

export default function Profile() {
  const { token, user } = useStudent()
  const { setStudent, signOut } = useAuth()
  const blocks = useBlocks()
  const { canInstall, standalone, install } = useInstallPrompt()
  const [activeTab, setActiveTab] = useState<'profile' | 'timetable'>('profile')
  const [editing, setEditing] = useState(false)
  const [blockId, setBlockId] = useState(user.blockId ?? '')
  const [roomNo, setRoomNo] = useState(user.roomNo ?? '')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  const save = async (e: FormEvent) => {
    e.preventDefault()
    setBusy(true)
    setError('')
    try {
      setStudent(await api.updateProfile(token, { blockId, roomNo }))
      setEditing(false)
      toast.success(t('Room updated'))
    } catch (err) {
      // Changing an approved room goes to the hostel office instead of happening now.
      if ((err as ApiError).code === 'ROOM_CHANGE_SENT') {
        setEditing(false)
        toast.success((err as Error).message)
      } else setError((err as Error).message)
    } finally {
      setBusy(false)
    }
  }

  const initials = user.name
    .split(/\s+/)
    .map((p) => p[0])
    .join('')
    .slice(0, 2)
    .toUpperCase()

  return (
    <Page className="px-5 pt-safe">
      <header className="flex items-center gap-4 pb-6 pt-8">
        <div className="grid size-16 place-items-center rounded-full bg-brand-500 text-xl font-bold text-white">{initials}</div>
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-extrabold tracking-tight">{user.name}</h1>
          {user.email && <p className="truncate text-sm text-muted">{user.email}</p>}
        </div>
      </header>

      <div className="mb-4 grid grid-cols-2 gap-2 rounded-2xl bg-stone-100 p-1.5" role="tablist" aria-label={t('Profile sections')}>
        <button
          type="button"
          role="tab"
          id="profile-tab"
          aria-selected={activeTab === 'profile'}
          aria-controls="profile-panel"
          onClick={() => setActiveTab('profile')}
          className={
            'min-h-11 rounded-xl px-3 text-sm font-bold transition ' +
            (activeTab === 'profile'
              ? 'bg-white text-ink shadow-sm'
              : 'text-muted hover:text-ink')
          }
        >
          {t('Profile')}
        </button>
        <button
          type="button"
          role="tab"
          id="my-timetable-tab"
          aria-selected={activeTab === 'timetable'}
          aria-controls="my-timetable-panel"
          onClick={() => setActiveTab('timetable')}
          className={
            'min-h-11 rounded-xl px-3 text-sm font-bold transition ' +
            (activeTab === 'timetable'
              ? 'bg-white text-ink shadow-sm'
              : 'text-muted hover:text-ink')
          }
        >
          {t('My Timetable')}
        </button>
      </div>

      {activeTab === 'profile' ? (
        <div id="profile-panel" role="tabpanel" aria-labelledby="profile-tab">
          <Card>
        {editing ? (
          <form onSubmit={save} className="space-y-4">
            <div className="flex flex-wrap gap-2">
              {blocks.data?.map((b) => (
                <Chip key={b.id} selected={blockId === b.id} onClick={() => setBlockId(b.id)}>
                  {b.name}
                </Chip>
              ))}
            </div>
            <label htmlFor="room" className="block text-sm font-semibold">
              {t('Room number')}
            </label>
            <Input id="room" inputMode="numeric" value={roomNo} maxLength={5} onChange={(e) => setRoomNo(e.target.value)} />
            {error && <ErrorNote message={error} />}
            <div className="flex gap-2">
              <Button type="submit" loading={busy}>
                {t('Save')}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                {t('Cancel')}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex items-center gap-3">
            <MapPin className="size-5 text-brand-500" aria-hidden />
            <div className="flex-1">
              <div className="text-xs font-semibold text-muted">{t('Your room')}</div>
              <div className="font-bold">
                {blockName(blocks.data, user.blockId)} · {user.roomNo}
              </div>
            </div>
            <Button size="sm" variant="soft" onClick={() => setEditing(true)}>
              {t('Change')}
            </Button>
          </div>
        )}
          </Card>

          <Card className="mt-4">
        <div className="mb-3 text-xs font-semibold text-muted">{t('Language')}</div>
        <LanguagePicker />
      </Card>

      <div className="mt-6 space-y-3">
        {canInstall && (
          <Button size="lg" variant="soft" onClick={() => install().then((ok) => ok && toast.success(t('CleanVIT installed')))}>
            <Download className="size-5" aria-hidden />
            {t('Install the app')}
          </Button>
        )}
        {!canInstall && !standalone && (
          <p className="rounded-3xl bg-white p-4 text-sm text-muted ring-1 ring-line">
            {t('Install CleanVIT: on iPhone tap Share, then Add to Home Screen. On Android use the browser menu, then Install app.')}
          </p>
        )}
        <Button size="lg" variant="secondary" onClick={signOut}>
          <LogOut className="size-5" aria-hidden />
          {t('Sign out')}
        </Button>
        {api.mode === 'mock' && (
          <Button
            size="lg"
            variant="ghost"
            onClick={() => {
              resetMockDb()
              toast.success(t('Demo data reset'))
              setTimeout(() => location.reload(), 400)
            }}
          >
            <RotateCcw className="size-4" aria-hidden />
            {t('Reset demo data')}
          </Button>
        )}
          </div>
        </div>
      ) : (
        <div id="my-timetable-panel" role="tabpanel" aria-labelledby="my-timetable-tab">
          <TimetableManager token={token} studentId={user.id} />
        </div>
      )}

      <Partners className="mt-10 pb-4" />
    </Page>
  )
}
