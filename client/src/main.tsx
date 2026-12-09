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

registerSW({ immediate: true })

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <QueryClientProvider client={queryClient}>
      <BrowserRouter>
        <AuthProvider>
          <App />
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
