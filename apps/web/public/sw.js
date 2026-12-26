// Keeps the app itself for opening without a connection, and shows push notifications.
const cacheName = 'flugpost-app'
// A file is the same for whoever asks, also when the server names headers that could make a difference.
const anyone = { ignoreVary: true }

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || url.origin !== location.origin) return
  if (/\/(api|mcp)(\/|$)/.test(url.pathname) || url.pathname.endsWith('/plugin.html')) return
  // Files in assets/ have their content in their name and never change. The rest is asked for again.
  event.respondWith(url.pathname.includes('/assets/') ? fromCache(request) : fromNetwork(request))
})

async function fromCache(request) {
  const cache = await caches.open(cacheName)
  return (await cache.match(request, anyone)) ?? keep(cache, request)
}

async function fromNetwork(request) {
  const cache = await caches.open(cacheName)
  try {
    const response = await keep(cache, request)
    // While the server starts again, whatever stands in front of it answers with a page of its own.
    return (response.status >= 500 && (await cache.match(request, anyone))) || response
  } catch (error) {
    const old = await cache.match(request, anyone)
    if (old) return old
    throw error
  }
}

async function keep(cache, request) {
  const response = await fetch(request)
  if (!response.ok) return response
  if (request.mode === 'navigate') await forgetOld(cache, request, response.clone())
  await cache.put(request, response.clone())
  return response
}

/** Another page means another version of the app, which has other scripts and styles. Most pictures and fonts stay. */
async function forgetOld(cache, request, response) {
  const old = await cache.match(request, anyone)
  if (!old || (await old.text()) === (await response.text())) return
  for (const file of await cache.keys()) if (file.url.includes('/assets/')) await cache.delete(file)
}

self.addEventListener('push', (event) => {
  const { title, body, articleId, summaryId } = event.data?.json() ?? {}
  const hash = articleId
    ? `#/alerts/read/${encodeURIComponent(articleId)}`
    : summaryId
      ? `#/summaries/${encodeURIComponent(summaryId)}`
      : '#/unread'
  event.waitUntil(
    self.registration.showNotification(title ?? 'Flugpost', {
      body,
      icon: './icon-192.png',
      badge: './badge.png',
      tag: articleId ?? summaryId,
      data: hash,
    }),
  )
})

self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const target = new URL(`./${event.notification.data}`, self.registration.scope).href
  event.waitUntil(
    self.clients.matchAll({ type: 'window' }).then((windows) => {
      const [open] = windows
      return open ? open.navigate(target).then(() => open.focus()) : self.clients.openWindow(target)
    }),
  )
})
