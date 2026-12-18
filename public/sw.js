const cachePrefix = 'bottleneko-developers-offline-'
const cacheName = cachePrefix + '5'
const offlinePage = '/pwa/offline.html'
const offlineScript = '/pwa/offline.js'
const offlineIcon = '/pwa/icon-192.png'
const publicPages = new Set(['/', '/developer', '/docs', '/docs/ai', '/changelog', '/feedback', '/apply', '/claim', '/recover'])

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName)
    await cache.addAll([offlinePage, offlineIcon, offlineScript].map((path) => new Request(path, { cache: 'reload', credentials: 'omit' })))
    await self.skipWaiting()
  })())
})

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys()
    await Promise.all(keys.filter((key) => key.startsWith(cachePrefix) && key !== cacheName).map((key) => caches.delete(key)))
    await self.clients.claim()
  })())
})

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== self.location.origin) return

  if (request.mode === 'navigate' && (publicPages.has(url.pathname) || /^\/(?:admin|legal)(?:\/|$)/.test(url.pathname))) {
    event.respondWith(fetch(request).catch(async () => {
      return await caches.match(offlinePage, { cacheName }) ?? Response.error()
    }))
  } else if ([offlineIcon, offlineScript].includes(url.pathname) && !url.search) {
    event.respondWith((async () => {
      return await caches.match(url.pathname, { cacheName }) ?? fetch(request)
    })())
  }
})
