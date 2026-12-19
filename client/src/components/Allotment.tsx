import { useEffect, useRef, useState } from 'react'
import { Camera, CheckCircle2, ImageUp, QrCode, ScanLine, X } from 'lucide-react'
import { toast } from 'sonner'
import { api } from '@/lib/api'
import { demoAllotmentCode, extractAllotmentCode, readQr } from '@/lib/allotment'
import { useAuth, useStudent } from '@/lib/auth'
import { t } from '@/lib/i18n'
import type { AllotmentPreview } from '@/lib/types'
import { Button, ErrorNote, Spinner } from '@/components/ui'

const DEMO = !import.meta.env.VITE_API_URL

/** Full-screen camera that reads the hostel allotment QR. Falls back to picking a photo of it. */
export function AllotmentScanner({ onCode, onClose }: { onCode: (code: string) => void; onClose: () => void }) {
  const video = useRef<HTMLVideoElement>(null)
  const canvas = useRef<HTMLCanvasElement>(null)
  const [error, setError] = useState('')
  const [wrong, setWrong] = useState(false)
  const done = useRef(false)

  const handle = (text: string | null) => {
    if (!text || done.current) return false
    const code = extractAllotmentCode(text)
    if (!code) {
      setWrong(true)
      return false
    }
    done.current = true
    navigator.vibrate?.(60)
    onCode(code)
    return true
  }
  const handleRef = useRef(handle)
  useEffect(() => {
    handleRef.current = handle
  })

  useEffect(() => {
    let stream: MediaStream | null = null
    let timer = 0
    let stopped = false
    const tick = async () => {
      if (stopped || done.current) return
      const v = video.current
      if (v && v.readyState >= 2 && canvas.current) handleRef.current(await readQr(v, canvas.current).catch(() => null))
      timer = window.setTimeout(tick, 250)
    }
    ;(async () => {
      if (!navigator.mediaDevices?.getUserMedia) {
        setError(t("This browser can't open the camera. Pick a photo of the QR instead."))
        return
      }
      try {
        stream = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false })
        if (stopped) return stream.getTracks().forEach((tr) => tr.stop())
        if (video.current) {
          video.current.srcObject = stream
          await video.current.play().catch(() => undefined)
        }
        void tick()
      } catch {
        setError(t('Camera blocked. Allow the camera for CleanVIT, or pick a photo of the QR instead.'))
      }
    })()
    return () => {
      stopped = true
      clearTimeout(timer)
      stream?.getTracks().forEach((tr) => tr.stop())
    }
  }, [])

  const fromPhoto = async (file: File | undefined) => {
    if (!file || !canvas.current) return
    setError('')
    setWrong(false)
    try {
      const bmp = await createImageBitmap(file)
      const text = await readQr(bmp, canvas.current)
      if (!text) setError(t("Couldn't find a QR code in that photo. Try a sharper photo, closer to the QR."))
      else handle(text)
    } catch {
      setError(t("Couldn't open that photo."))
    }
  }

  return (
    <div className="fixed inset-0 z-[60] flex flex-col bg-black text-white" role="dialog" aria-modal="true" aria-label={t('Scan allotment QR')}>
      <div className="flex items-center justify-between px-5 pb-3 pt-[max(env(safe-area-inset-top),16px)]">
        <h2 className="text-lg font-bold">{t('Scan allotment QR')}</h2>
        <button onClick={onClose} aria-label={t('Close')} className="grid size-10 place-items-center rounded-full bg-white/15">
          <X className="size-5" />
        </button>
      </div>
      <div className="relative flex-1 overflow-hidden">
        <video ref={video} playsInline muted className="absolute inset-0 size-full object-cover" />
        <div className="pointer-events-none absolute inset-0 grid place-items-center">
          <div className="relative size-64 rounded-[28px] shadow-[0_0_0_9999px_rgba(0,0,0,0.55)] ring-2 ring-white/90">
            <ScanLine className="absolute left-1/2 top-1/2 size-10 -translate-x-1/2 -translate-y-1/2 text-white/70" aria-hidden />
          </div>
        </div>
        {error && !wrong && (
          <div className="absolute inset-x-5 top-5">
            <ErrorNote message={error} />
          </div>
        )}
        {wrong && (
          <p className="absolute inset-x-5 top-5 rounded-2xl bg-amber-50 px-4 py-3 text-sm font-medium text-amber-900">
            {t("That's not a CleanVIT allotment QR. Scan the QR the hostel office gave you.")}
          </p>
        )}
      </div>
      <canvas ref={canvas} hidden />
      <div className="space-y-3 px-5 pb-[max(env(safe-area-inset-bottom),20px)] pt-4">
        <p className="text-center text-sm text-white/80">{t('Point the camera at the QR on your allotment slip.')}</p>
        <label className="flex h-12 cursor-pointer items-center justify-center gap-2 rounded-full bg-white/15 font-semibold">
          <ImageUp className="size-5" aria-hidden />
          {t('Pick a photo of the QR')}
          <input
            type="file"
            accept="image/*"
            className="sr-only"
            onChange={(e) => {
              void fromPhoto(e.target.files?.[0])
              e.target.value = ''
            }}
          />
        </label>
        {DEMO && <DemoQrButton onCode={(c) => handle(c)} />}
      </div>
    </div>
  )
}

function DemoQrButton({ onCode }: { onCode: (code: string) => void }) {
  const { user } = useStudent()
  return (
    <button
      onClick={() => onCode(demoAllotmentCode({ regNo: '23BCE0042', email: user.email ?? '', name: user.name, block: 'C-block', room: '903' }))}
      className="h-12 w-full rounded-full bg-coral-500 font-semibold"
    >
      {t('Demo: use a sample QR')}
    </button>
  )
}

/** Shows what the QR says and sets the room when the student confirms. */
export function AllotmentConfirm({ code, onDone, onCancel }: { code: string; onDone: () => void; onCancel: () => void }) {
  const { token } = useStudent()
  const { setStudent } = useAuth()
  const [preview, setPreview] = useState<AllotmentPreview | null>(null)
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)

  useEffect(() => {
    let live = true
    api.allotmentPreview(token, code).then(
      (p) => live && setPreview(p),
      (e: Error) => live && setError(e.message),
    )
    return () => {
      live = false
    }
  }, [token, code])

  const confirm = async () => {
    setBusy(true)
    setError('')
    try {
      setStudent(await api.claimAllotment(token, code))
      toast.success(t('Room set: {block}, room {room}', { block: preview!.blockName, room: preview!.roomNumber }))
      onDone()
    } catch (e) {
      setError((e as Error).message)
      setBusy(false)
    }
  }

  if (!preview && !error) return <Spinner />
  const problem = preview && !preview.isYours
    ? t('This allotment QR is for a different VIT email. Sign in with the email printed under the QR.')
    : preview && !preview.roomExists
      ? t("The room on this QR isn't set up in CleanVIT yet. Contact the hostel office.")
      : ''

  return (
    <div>
      <div className="flex items-center gap-3">
        <span className="grid size-11 place-items-center rounded-2xl bg-coral-50 text-coral-600">
          <QrCode className="size-6" aria-hidden />
        </span>
        <div>
          <h2 className="text-xl font-extrabold">{t('Your hostel allotment')}</h2>
          <p className="text-sm text-muted">{t('Check these are your details.')}</p>
        </div>
      </div>
      {preview && (
        <dl className="mt-5 divide-y divide-line rounded-3xl bg-sand px-4 ring-1 ring-line">
          {preview.name && <Row label={t('Name')} value={preview.name} />}
          {preview.regNo && <Row label={t('Reg no')} value={preview.regNo} />}
          <Row label={t('Block')} value={preview.blockName} />
          <Row label={t('Room number')} value={preview.roomNumber} big />
        </dl>
      )}
      <div className="mt-5 space-y-3">
        {(error || problem) && <ErrorNote message={error || problem} />}
        {preview && !problem && (
          <Button size="lg" loading={busy} onClick={() => void confirm()}>
            <CheckCircle2 className="size-5" aria-hidden />
            {t('Yes, this is my room')}
          </Button>
        )}
        <Button size="lg" variant="ghost" onClick={onCancel}>
          {preview && !problem ? t('Not me') : t('Close')}
        </Button>
      </div>
    </div>
  )
}

function Row({ label, value, big }: { label: string; value: string; big?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-3 py-3">
      <dt className="text-sm text-muted">{label}</dt>
      <dd className={big ? 'text-2xl font-extrabold' : 'font-bold'}>{value}</dd>
    </div>
  )
}

/** "Scan allotment QR" button: camera, then the confirm sheet. */
export function ScanAllotmentButton({ variant = 'soft', onDone }: { variant?: 'soft' | 'secondary' | 'primary'; onDone?: () => void }) {
  const [scanning, setScanning] = useState(false)
  const [code, setCode] = useState<string | null>(null)
  return (
    <>
      <Button size="lg" variant={variant} type="button" onClick={() => setScanning(true)}>
        <Camera className="size-5" aria-hidden />
        {t('Scan allotment QR')}
      </Button>
      {scanning && (
        <AllotmentScanner
          onClose={() => setScanning(false)}
          onCode={(c) => {
            setScanning(false)
            setCode(c)
          }}
        />
      )}
      {code && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-ink/40 sm:items-center">
          <div className="w-full max-w-md rounded-t-[32px] bg-white p-6 pb-[max(env(safe-area-inset-bottom),24px)] sm:rounded-[32px]">
            <AllotmentConfirm
              code={code}
              onCancel={() => setCode(null)}
              onDone={() => {
                setCode(null)
                onDone?.()
              }}
            />
          </div>
        </div>
      )}
    </>
  )
}
