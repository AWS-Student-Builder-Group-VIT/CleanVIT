import { useEffect, useRef, useState } from 'react'
import { currentLang, t } from '@/lib/i18n'
import { ErrorNote, Spinner } from './ui'

// Google Identity Services button. Google hands back an ID token, which the backend checks
// (POST /auth/google). Needs VITE_GOOGLE_CLIENT_ID = the backend's GOOGLE_WEB_CLIENT_ID,
// and this site's address added as an authorised JavaScript origin in Google Cloud.

export const GOOGLE_CLIENT_ID = (import.meta.env.VITE_GOOGLE_CLIENT_ID as string | undefined) ?? ''

interface GoogleId {
  initialize(o: { client_id: string; callback: (r: { credential: string }) => void; ux_mode?: 'popup'; use_fedcm_for_button?: boolean }): void
  renderButton(el: HTMLElement, o: Record<string, unknown>): void
}
declare global {
  interface Window {
    google?: { accounts: { id: GoogleId } }
  }
}

let loading: Promise<void> | null = null
function loadScript() {
  loading ??= new Promise((resolve, reject) => {
    const s = document.createElement('script')
    s.src = 'https://accounts.google.com/gsi/client'
    s.async = true
    s.onload = () => resolve()
    s.onerror = () => {
      loading = null
      reject(new Error(t("Couldn't load Google sign-in. Check your internet and try again.")))
    }
    document.head.appendChild(s)
  })
  return loading
}

/** Shows every Google account on the phone: staff can use a personal one. The server decides who gets in. */
export function GoogleSignIn({ onToken }: { onToken: (idToken: string) => void }) {
  const box = useRef<HTMLDivElement>(null)
  const [error, setError] = useState('')
  const [ready, setReady] = useState(false)
  const latest = useRef(onToken)
  useEffect(() => {
    latest.current = onToken
  })

  useEffect(() => {
    let live = true
    loadScript()
      .then(() => {
        if (!live || !box.current || !window.google) return
        // use_fedcm_for_button: on Chrome (and the Android app, which runs on Chrome) the account
        // picker opens as a sheet over the app instead of a separate Google page. Other browsers
        // fall back to the popup.
        window.google.accounts.id.initialize({ client_id: GOOGLE_CLIENT_ID, ux_mode: 'popup', use_fedcm_for_button: true, callback: (r) => latest.current(r.credential) })
        window.google.accounts.id.renderButton(box.current, { theme: 'outline', size: 'large', shape: 'pill', text: 'continue_with', width: 320, locale: currentLang() })
        setReady(true)
      })
      .catch((e: Error) => live && setError(e.message))
    return () => {
      live = false
    }
  }, [])

  return (
    <div className="flex flex-col items-center gap-3">
      {!ready && !error && <Spinner className="py-3" />}
      <div ref={box} className="flex min-h-11 justify-center" />
      {error && <ErrorNote message={error} />}
    </div>
  )
}
