import { Download, Globe, LogOut, MapPin, RotateCcw } from 'lucide-react'
import { useState, type FormEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { toast } from 'sonner'
import { api, type ApiError } from '@/lib/api'
import { resetMockDb } from '@/lib/api/mock'
import { useAuth, useStudent } from '@/lib/auth'
import { useInstallPrompt } from '@/lib/install'
import { useBlocks } from '@/lib/queries'
import { LanguageSwitcher } from '@/components/LanguageSwitcher'
import { Partners } from '@/components/Partners'
import { Button, Card, Chip, ErrorNote, Input, Page } from '@/components/ui'
import { blockName } from './Home'

export default function Profile() {
  const { t } = useTranslation()
  const { token, user } = useStudent()
  const { setStudent, signOut } = useAuth()
  const blocks = useBlocks()
  const { canInstall, standalone, install } = useInstallPrompt()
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
      toast.success('Room updated')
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
        <div className="grid size-16 place-items-center rounded-full bg-coral-500 text-xl font-bold text-white">{initials}</div>
        <div className="min-w-0">
          <h1 className="truncate text-2xl font-extrabold tracking-tight">{user.name}</h1>
          {user.email && <p className="truncate text-sm text-muted">{user.email}</p>}
        </div>
      </header>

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
              Room number
            </label>
            <Input id="room" inputMode="numeric" value={roomNo} maxLength={5} onChange={(e) => setRoomNo(e.target.value)} />
            {error && <ErrorNote message={error} />}
            <div className="flex gap-2">
              <Button type="submit" loading={busy}>
                {t('common.save')}
              </Button>
              <Button type="button" variant="ghost" onClick={() => setEditing(false)}>
                {t('common.cancel')}
              </Button>
            </div>
          </form>
        ) : (
          <div className="flex items-center gap-3">
            <MapPin className="size-5 text-coral-500" aria-hidden />
            <div className="flex-1">
              <div className="text-xs font-semibold text-muted">Your room</div>
              <div className="font-bold">
                {blockName(blocks.data, user.blockId)} · {user.roomNo}
              </div>
            </div>
            <Button size="sm" variant="soft" onClick={() => setEditing(true)}>
              Change
            </Button>
          </div>
        )}
      </Card>

      <Card className="mt-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-sm font-semibold">
            <Globe className="size-4 text-coral-500" aria-hidden />
            {t('student.language')}
          </div>
          <LanguageSwitcher />
        </div>
      </Card>

      <div className="mt-6 space-y-3">
        {canInstall && (
          <Button size="lg" variant="soft" onClick={() => install().then((ok) => ok && toast.success('CleanVIT installed'))}>
            <Download className="size-5" aria-hidden />
            Install the app
          </Button>
        )}
        {!canInstall && !standalone && (
          <p className="rounded-3xl bg-white p-4 text-sm text-muted ring-1 ring-line">
            Install CleanVIT: on iPhone tap Share, then Add to Home Screen. On Android use the browser menu, then Install app.
          </p>
        )}
        <Button size="lg" variant="secondary" onClick={signOut}>
          <LogOut className="size-5" aria-hidden />
          {t('common.signOut')}
        </Button>
        {api.mode === 'mock' && (
          <Button
            size="lg"
            variant="ghost"
            onClick={() => {
              resetMockDb()
              toast.success('Demo data reset')
              setTimeout(() => location.reload(), 400)
            }}
          >
            <RotateCcw className="size-4" aria-hidden />
            Reset demo data
          </Button>
        )}
      </div>
      <Partners className="mt-10 pb-4" />
    </Page>
  )
}
