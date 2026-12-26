// Keeps the app itself for opening without a connection, and shows push notifications.
const cacheName = 'flugpost-app'
// A file is the same for whoever asks, also when the server names headers that could make a difference.
const anyone = { ignoreVary: true }

self.addEventListener('install', () => self.skipWaiting())
self.addEventListener('activate', (event) => event.waitUntil(self.clients.claim()))

self.addEventListener('fetch', (event) => {
  const { request } = event
  const url = new URL(request.url)
  if (request.method !== 'GET' || !url.href.startsWith(registration.scope)) return
  // Whatever needs a key is no file of the app, but for example someone's storage at the same address.
  if (request.headers.has('authorization')) return
  if (/\/(api|mcp|dav|schemas)(\/|$)/.test(url.pathname) || url.pathname.endsWith('/plugin.html'))
    return
  // Files in assets/ have their content in their name and never change. The rest is asked for again.
  event.respondWith(url.pathname.includes('/assets/') ? fromCache(request) : fromNetwork(event))
})

async function fromCache(request, open) {
  const cache = open ?? (await caches.open(cacheName))
  const kept = await cache.match(request, anyone)
  if (kept) return kept
  const response = await fetch(request)
  if (response.ok) await cache.put(request, response.clone())
  return response
}

async function fromNetwork(event) {
  const { request } = event
  const cache = await caches.open(cacheName)
  const old = await cache.match(request, anyone)
  try {
    const response = await fetch(request)
    // While the server starts again, whatever stands in front of it answers with a page of its own. Cloudflare does so with
    // 429 once the server has had all requests of a day.
    if (old && (response.status >= 500 || response.status === 429)) return old
    if (!response.ok) return response
    const isPage = request.mode === 'navigate' || request.url === registration.scope
    if (isPage && !(await takePage(event, cache, old, response.clone()))) return old
    if (!isPage) await cache.put(request, response.clone())
    return response
  } catch (error) {
    if (old) return old
    throw error
  }
}

/**
 * Another page means another version of the app, which has other scripts and styles. Most pictures and fonts stay. It
 * is kept once all that it needs is here, and until then the old one still opens without a connection. Returns whether
 * the new page can be shown.
 */
async function takePage(event, cache, old, response) {
  const page = await response.clone().text()
  if (old && (await old.clone().text()) === page) return true
  const own = page.match(/\.\/assets\/[^"']+/g) ?? []
  const before = old ? await cache.keys() : []
  if (old && !(await loadAll(cache, own))) return false
  const change = async () => {
    const files = [...own, ...(await listed())]
    if (!(await loadAll(cache, files))) return
    await cache.put(event.request, response)
    const wanted = new Set(files.map(addressOf))
    for (const file of before)
      if (/\/assets\/.+\.(js|css|wasm)$/.test(file.url) && !wanted.has(file.url))
        await cache.delete(file)
  }
  event.waitUntil(change().catch(() => {}))
  return true
}

const addressOf = (file) => new URL(file, registration.scope).href

async function loadAll(cache, files) {
  const load = async (file) => {
    const request = new Request(addressOf(file))
    return (await fromCache(request, cache)).ok
  }
  const loaded = await Promise.all(files.map((file) => load(file).catch(() => false)))
  return loaded.every(Boolean)
}

/** The page without a server names all that the app may still need. Otherwise that comes when somebody needs it. */
async function listed() {
  const response = await fetch(addressOf('./files.json'))
  const isList = response.ok && response.headers.get('content-type')?.includes('json')
  return isList ? response.json() : []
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
