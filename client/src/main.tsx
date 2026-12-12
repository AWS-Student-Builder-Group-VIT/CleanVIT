import '@fontsource-variable/plus-jakarta-sans'
import './index.css'
import { QueryClient, QueryClientProvider } from '@tanstack/react-query'
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { BrowserRouter } from 'react-router-dom'
import { Toaster } from 'sonner'
import { registerSW } from 'virtual:pwa-register'
import App from './App'
import { api } from './lib/api'
import { MOCK_DB_KEY } from './lib/api/mock'
import { AuthProvider } from './lib/auth'
import { LanguageProvider } from './lib/i18n'

const queryClient = new QueryClient({
  defaultOptions: { queries: { retry: 1, refetchOnWindowFocus: true } },
})

// Demo mode: when another tab changes the fake database (a student requests cleaning),
// refresh this tab at once, so the supervisor sees it live.
if (api.mode === 'mock') {
  window.addEventListener('storage', (e) => {
    if (e.key === MOCK_DB_KEY) queryClient.invalidateQueries()
  })
}

// Real server: start waking it the moment the app opens. On Render's free plan it sleeps
// after 15 idle minutes and takes up to a minute to start, so by the time the student has
// picked their Google account it is usually ready. /health also wakes the database.
if (api.mode !== 'mock') {
  const base = (import.meta.env.VITE_API_URL as string).replace(/\/$/, '')
  fetch(`${base}/health`, { cache: 'no-store' }).catch(() => {})
}

// The app keeps a saved copy so it works offline. Look for a newer version when it opens,
// every minute, and whenever it comes back to the screen; 'autoUpdate' then reloads the
// page onto the new version by itself.
registerSW({
  immediate: true,
  onRegisteredSW(_url, registration) {
    if (!registration) return
    const check = () => {
      if (navigator.onLine) void registration.update().catch(() => {})
    }
    setInterval(check, 60_000)
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') check()
    })
  },
})

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <LanguageProvider>
            <App />
          </LanguageProvider>
          <Toaster
            position="top-center"
            toastOptions={{ style: { borderRadius: 20, fontFamily: 'inherit', fontWeight: 600 } }}
            richColors
          />
        </AuthProvider>
      </BrowserRouter>
    </QueryClientProvider>
  </StrictMode>,
)
