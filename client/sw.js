// Vite prepends CACHE and ASSETS from the completed production build.
const prefix = 'windermere-'
const cacheName = prefix + CACHE

self.addEventListener('install', event => {
  // addAll commits the batch atomically. A missing file, stale CDN response or
  // incorrect SPA fallback fails installation and leaves the active worker alone.
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    try {
      await cache.addAll(Object.entries(ASSETS).map(([url, integrity]) =>
        new Request(url, { cache: 'no-store', redirect: 'error', integrity })
      ))
    } catch (error) {
      await caches.delete(cacheName)
      throw error
    }
  })())
})

self.addEventListener('message', event => {
  if (event.data === 'activate') event.waitUntil(self.skipWaiting())
})

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    await self.clients.claim()
    const names = await caches.keys()
    await Promise.all(names.filter(name => name.startsWith(prefix) && name !== cacheName)
      .map(name => caches.delete(name)))
  })())
})

self.addEventListener('fetch', event => {
  const request = event.request
  const { origin, pathname } = new URL(request.url)
  if (request.method !== 'GET' || origin !== self.location.origin) return
  const path = pathname === '/' ? '/index.html' : pathname
  // Only intercept files in this build. SignalR and API requests stay live.
  if (!(path in ASSETS)) return
  event.respondWith((async () => {
    const cache = await caches.open(cacheName)
    const hit = await cache.match(path)
    if (hit) return hit
    // Recover an evicted file only if it belongs to this release.
    const response = await fetch(path, { cache: 'no-store', redirect: 'error', integrity: ASSETS[path] })
    if (response.ok) {
      try {
        await cache.put(path, response.clone())
      } catch {
        // Storage may be full. The verified network response is still usable.
      }
    }
    return response
  })())
})
