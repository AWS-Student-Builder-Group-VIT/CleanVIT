import { useSyncExternalStore } from 'react'

/**
 * Hostel allotment QR codes. The QR maker site seals a student's allotment into a code
 * ("A1.…") and puts it in a link to /claim#c=…, so it works from the CleanVIT scanner
 * and from the phone's own camera. Demo mode uses readable "D1.…" codes instead.
 */
const CODE = /^(A1|D1)\.[A-Za-z0-9_-]{10,1000}$/

/** Pulls the code out of whatever a QR holds: the link, or the bare code. */
export function extractAllotmentCode(text: string): string | null {
  const raw = text.trim()
  const fromLink = raw.match(/[#?&]c=([A-Za-z0-9._-]+)/)?.[1]
  const code = fromLink ?? raw
  return CODE.test(code) ? code : null
}

/** A readable demo code (demo mode only). */
export function demoAllotmentCode(a: { regNo: string; email: string; name: string; block: string; room: string }) {
  const json = JSON.stringify({ r: a.regNo, e: a.email, n: a.name, b: a.block, m: a.room, t: Math.floor(Date.now() / 1000) })
  return 'D1.' + btoa(unescape(encodeURIComponent(json))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '')
}

export function readDemoAllotmentCode(code: string): { regNo: string; email: string; name: string; block: string; room: string; issuedAt: string } | null {
  if (!code.startsWith('D1.')) return null
  try {
    const b64 = code.slice(3).replace(/-/g, '+').replace(/_/g, '/')
    const p = JSON.parse(decodeURIComponent(escape(atob(b64))))
    return { regNo: p.r, email: p.e, name: p.n, block: p.b, room: p.m, issuedAt: new Date(p.t * 1000).toISOString() }
  } catch {
    return null
  }
}

// A code from a /claim link waits here (across the sign-in) until the student confirms it.
const KEY = 'cleanvit-allotment'
const listeners = new Set<() => void>()
const emit = () => listeners.forEach((l) => l())

export function setPendingAllotment(code: string | null) {
  try {
    if (code) sessionStorage.setItem(KEY, code)
    else sessionStorage.removeItem(KEY)
  } catch {
    /* private mode: the code just isn't kept */
  }
  emit()
}

function readPending(): string | null {
  try {
    return sessionStorage.getItem(KEY)
  } catch {
    return null
  }
}

export function usePendingAllotment(): string | null {
  return useSyncExternalStore(
    (l) => {
      listeners.add(l)
      return () => listeners.delete(l)
    },
    readPending,
    () => null,
  )
}

/** Reads a QR code from a camera frame or a photo. Uses the phone's built-in reader when there is one. */
type Detector = { detect: (src: CanvasImageSource) => Promise<{ rawValue: string }[]> }
let detector: Detector | null | undefined

export async function readQr(source: HTMLVideoElement | ImageBitmap, canvas: HTMLCanvasElement): Promise<string | null> {
  if (detector === undefined) {
    const BD = (window as unknown as { BarcodeDetector?: new (o: { formats: string[] }) => Detector }).BarcodeDetector
    detector = null
    if (BD) {
      try {
        detector = new BD({ formats: ['qr_code'] })
      } catch {
        detector = null
      }
    }
  }
  if (detector) {
    try {
      const found = await detector.detect(source)
      if (found[0]?.rawValue) return found[0].rawValue
      return null
    } catch {
      detector = null
    }
  }
  const w = source instanceof HTMLVideoElement ? source.videoWidth : source.width
  const h = source instanceof HTMLVideoElement ? source.videoHeight : source.height
  if (!w || !h) return null
  const scale = Math.min(1, 800 / Math.max(w, h))
  canvas.width = Math.round(w * scale)
  canvas.height = Math.round(h * scale)
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!
  ctx.drawImage(source, 0, 0, canvas.width, canvas.height)
  const { default: jsQR } = await import('jsqr')
  const img = ctx.getImageData(0, 0, canvas.width, canvas.height)
  return jsQR(img.data, img.width, img.height, { inversionAttempts: 'attemptBoth' })?.data ?? null
}
