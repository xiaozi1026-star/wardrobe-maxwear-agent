// v0.9 stored a per-tab reload lock. An already open tab may therefore
// ignore controllerchange. Limit this one-time migration to the old cache
// and visible MaxWear pages, leaving other tabs and new installs alone.
self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const hadOldCache =
      (await caches.has('workbox-precache-v2-' + self.registration.scope)) ||
      (await caches.has('maxwear-v100-precache-v2-' + self.registration.scope))
    if (!hadOldCache) return
    await self.clients.claim()
    const pages = await self.clients.matchAll({ type: 'window' })
    for (const page of pages) {
      const url = new URL(page.url)
      if (page.visibilityState !== 'visible' || !['/', '/index.html'].includes(url.pathname)) continue
      // Do not block activation on a navigation served by this worker.
      page.navigate(page.url).catch(() => {})
    }
  })())
})
