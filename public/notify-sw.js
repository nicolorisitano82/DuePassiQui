/*
 * Tocco su una notifica locale di DuePassiQui (caricato dal service worker con importScripts).
 * Se l'app è già aperta la porta in primo piano e le chiede di aprire quella chat;
 * altrimenti la apre con ./?open=<chiave>. Nessun dato lascia il telefono.
 */
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const key = event.notification.data && event.notification.data.key
  event.waitUntil(
    (async () => {
      const wins = await self.clients.matchAll({ type: 'window', includeUncontrolled: true })
      const win = wins.find((w) => new URL(w.url).origin === self.location.origin)
      if (win) {
        await win.focus()
        if (key) win.postMessage({ type: 'open', key })
        return
      }
      const scope = self.registration.scope
      await self.clients.openWindow(key ? `${scope}?open=${key}` : scope)
    })(),
  )
})
