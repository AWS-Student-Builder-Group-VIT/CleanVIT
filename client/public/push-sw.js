// Loaded into the app's service worker (see workbox.importScripts in vite.config.ts).
// Shows CleanVIT's phone notifications and opens the right page when one is tapped.
self.addEventListener('push', (event) => {
  let msg = {}
  try {
    msg = event.data ? event.data.json() : {}
  } catch {
    msg = { body: event.data ? event.data.text() : '' }
  }
  event.waitUntil(
    self.registration.showNotification(msg.title || 'CleanVIT', {
      body: msg.body || '',
      tag: msg.tag,
      renotify: Boolean(msg.tag),
      icon: '/pwa-192x192.png',
      badge: '/pwa-64x64.png',
      data: { url: msg.url || '/' },
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const url = new URL((event.notification.data && event.notification.data.url) || '/', self.location.origin).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((wins) => {
      // Reuse an open CleanVIT window if there is one.
      for (const w of wins) {
        if (new URL(w.url).origin === self.location.origin && 'focus' in w) {
          return w.focus().then((f) => (f && 'navigate' in f ? f.navigate(url) : f))
        }
      }
      return self.clients.openWindow(url)
    }),
  )
})
