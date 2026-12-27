import { api } from '@/lib/api'

export type PushState = 'unsupported' | 'unavailable' | 'denied' | 'off' | 'on'

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window

let keyPromise: Promise<string | null> | null = null
const publicKey = () => (keyPromise ??= api.pushPublicKey().catch(() => null))

function keyBytes(base64url: string) {
  const b64 = (base64url + '='.repeat((4 - (base64url.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/')
  return Uint8Array.from(atob(b64), (c) => c.charCodeAt(0))
}

async function registration() {
  // Resolves once the app's service worker is running; give up after a few seconds.
  return Promise.race([
    navigator.serviceWorker.ready,
    new Promise<null>((r) => setTimeout(() => r(null), 5000)),
  ])
}

/** Is this phone getting notifications for the signed-in user? */
export async function pushState(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  if (!(await publicKey())) return 'unavailable'
  if (Notification.permission === 'denied') return 'denied'
  const reg = await registration()
  if (!reg) return 'unsupported'
  const sub = await reg.pushManager.getSubscription()
  return sub && Notification.permission === 'granted' ? 'on' : 'off'
}

/** Asks for permission (must be called from a tap) and tells the server about this phone. */
export async function enablePush(): Promise<PushState> {
  if (!pushSupported()) return 'unsupported'
  const key = await publicKey()
  if (!key) return 'unavailable'
  const permission = await Notification.requestPermission()
  if (permission !== 'granted') return permission === 'denied' ? 'denied' : 'off'
  const reg = await registration()
  if (!reg) return 'unsupported'
  const sub =
    (await reg.pushManager.getSubscription()) ??
    (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(key) }))
  await api.savePushSubscription(sub.toJSON())
  return 'on'
}

/** After sign-in: if this phone already has notifications on, link it to the new account. */
export async function resyncPush() {
  if (!pushSupported() || Notification.permission !== 'granted' || !(await publicKey())) return
  const reg = await registration()
  const sub = await reg?.pushManager.getSubscription()
  if (sub) await api.savePushSubscription(sub.toJSON()).catch(() => undefined)
}

/** On sign-out: stop notifications for this account on this phone. Call before logging out. */
export async function disablePush() {
  if (!pushSupported()) return
  // Not registration(): it waits for a service worker, and without one there is nothing to stop.
  const reg = await navigator.serviceWorker.getRegistration()
  const sub = await reg?.pushManager.getSubscription()
  if (!sub) return
  await api.removePushSubscription(sub.endpoint).catch(() => undefined)
  await sub.unsubscribe().catch(() => undefined)
}
