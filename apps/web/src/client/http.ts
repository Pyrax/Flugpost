import { t } from '@flugpost/app/language'
import { type Client, type EngineEvent, UserError } from '@flugpost/core'
import { forgetFolder } from '../app/folder.ts'
import { isTouch } from '../app/platform.ts'
import { listenTo, type News } from './events.ts'

class SignedOut extends Error {}

/** Marks made without a connection wait here and are sent when it is back. */
const waitingKey = 'flugpost:waiting'

/** Who is signed in on this browser, for all its windows. */
export const personKey = 'flugpost:person'

/** Hears from the server, through one connection for all tabs where the browser can share it. */
function listen(base: string, tell: (news: News) => void): () => void {
  // Hardly anyone has six tabs of it on a phone, so there each one keeps its own.
  if (!window.SharedWorker || isTouch()) return listenTo(base, tell)
  const worker = new SharedWorker(new URL('./events-worker.ts', import.meta.url), {
    type: 'module',
    // Someone else who signs in here must not hear from the connection of the person before.
    name: localStorage.getItem(personKey) ?? '',
  })
  let stop = () => worker.port.close()
  // Without a connection, its file may be missing.
  worker.onerror = () => {
    stop = listenTo(base, tell)
  }
  worker.port.onmessage = ({ data }: MessageEvent<News>) => tell(data)
  worker.port.postMessage(new URL(base, location.href).href)
  return () => stop()
}

/** Talks to a Flugpost server. Reading works without a connection from what was loaded before. */
export function httpClient(base: string, onSignedOut: () => void): Client {
  const listeners = new Set<(event: EngineEvent) => void>()
  const tell = (event: EngineEvent) => {
    for (const listener of listeners) listener(event)
  }
  let stop: (() => void) | undefined
  let isBehind = false
  const hear = (news: News) => {
    if (news === 'refused') return signedOut()
    if (news === 'broken') isBehind = true
    else if (news !== 'open') {
      tell(news)
    } else {
      // Whatever happened while the connection was gone is loaded again.
      if (isBehind)
        tell({
          type: 'changed',
          topics: ['articles', 'feeds', 'notices', 'summaries', 'settings', 'chats', 'ai'],
        })
      isBehind = false
      void sendWaiting()
    }
  }

  const signedOut = () => {
    stop?.()
    stop = undefined
    // Only marks that still wait are kept, for the same person.
    void forgetReading()
    onSignedOut()
  }

  const post = async (name: string, input: unknown) => {
    const response = await fetch(`${base}/call/${name}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(input ?? {}),
    })
    // What stands in front of the server answers like that while the server starts again. The server itself sends JSON.
    const isOurs = response.headers.get('Content-Type')?.includes('json')
    if ([502, 503, 504].includes(response.status) && !isOurs)
      throw new TypeError(response.statusText)
    const text = await response.text()
    const answer = text ? JSON.parse(text) : undefined
    if (response.status === 401) {
      signedOut()
      throw new SignedOut(t('Please sign in again.'))
    }
    if (!response.ok)
      throw new UserError(answer?.error ?? t('The server had a problem.'), response.status)
    return answer
  }

  const readWaiting = (): [string, unknown][] =>
    JSON.parse(localStorage.getItem(waitingKey) ?? '[]')
  let isSending = false
  const sendWaiting = async () => {
    if (isSending) return
    isSending = true
    // Each one waits until the server has it, because the page can be closed at any time.
    for (let next = readWaiting()[0]; next; next = readWaiting()[0]) {
      try {
        await post(...next)
      } catch (error) {
        // The server refused this one for good, unless it was not reached or wants a new sign-in first.
        if (error instanceof TypeError || error instanceof SignedOut) break
      }
      const [first, ...rest] = readWaiting()
      // Another tab may have sent it at the same time.
      if (JSON.stringify(first) === JSON.stringify(next))
        localStorage.setItem(waitingKey, JSON.stringify(rest))
    }
    isSending = false
  }

  return {
    async call(name, input) {
      const isRead = kept.has(name)
      const key = `${name} ${JSON.stringify(input)}`
      try {
        const answer = await post(name, input)
        if (isRead) void remember(key, answer)
        return answer
      } catch (error) {
        // fetch() fails with a TypeError when there is no connection.
        if (!(error instanceof TypeError)) throw error
        if (isRead) {
          const old = await recall(key)
          if (old !== undefined) return old as never
        }
        if (later.has(name)) {
          localStorage.setItem(
            waitingKey,
            JSON.stringify([...readWaiting(), [name, input]].slice(-500)),
          )
          return undefined as never
        }
        throw new Error(t('There is no connection to your server.'))
      }
    },
    subscribe(listener) {
      listeners.add(listener)
      stop ??= listen(base, hear)
      return () => {
        listeners.delete(listener)
      }
    },
  }
}

/** Answers that are kept for reading without a connection. */
const kept = new Set([
  'articles.list',
  'articles.top',
  'articles.sections',
  'articles.get',
  'feeds.list',
  'home.get',
  'settings.get',
  'notices.list',
  'summaries.list',
  'summaries.get',
  'summaries.visit',
  'plugins.list',
  'accounts.me',
  'ai.state',
  'markdown.state',
])
const later = new Set([
  'articles.mark',
  'articles.note',
  'articles.track',
  'home.visit',
  'notices.see',
  'summaries.mark',
])

const cacheName = 'flugpost-answers'
const cacheUrl = (key: string) => `https://answers.invalid/${encodeURIComponent(key)}`

async function remember(key: string, answer: unknown): Promise<void> {
  // Browsers have it only over https and on this computer itself.
  if (!window.caches) return
  try {
    const cache = await caches.open(cacheName)
    await cache.put(cacheUrl(key), Response.json(answer ?? null))
    if (Math.random() < 0.02) {
      const keys = await cache.keys()
      for (const old of keys.slice(0, Math.max(0, keys.length - 600))) await cache.delete(old)
    }
  } catch {
    // A full disk only means that less is there without a connection.
  }
}

async function recall(key: string): Promise<unknown> {
  const cache = await window.caches?.open(cacheName)
  return (await cache?.match(cacheUrl(key)))?.json()
}

const forgetReading = async () => window.caches?.delete(cacheName)

/** Leaves nothing of the person who was signed in on this browser: answers, waiting marks, their folder and push. */
export const forgetPerson = async () => {
  localStorage.removeItem(waitingKey)
  localStorage.removeItem('flugpost:started')
  await Promise.allSettled([forgetReading(), forgetFolder(), forgetPush()])
}

async function forgetPush() {
  const worker = await navigator.serviceWorker?.getRegistration()
  await (await worker?.pushManager?.getSubscription())?.unsubscribe()
}
