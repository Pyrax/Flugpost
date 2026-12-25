import { t } from '@flugpost/app/language'
import { type Article, type Client, type EngineEvent, type Input, UserError } from '@flugpost/core'
import { type Stop, stopIn } from '@flugpost/core/stop'
import { forgetFolder } from '../app/folder.ts'
import { forgetUnsent } from '../app/kept.ts'
import { isTouch } from '../app/platform.ts'
import { listenTo, type News } from './events.ts'

class SignedOut extends Error {}

/** The server is there, but takes or gives nothing for a while. What was kept helps, as it does without a connection. */
class Stopped extends TypeError {
  readonly stop: Stop
  constructor(stop: Stop) {
    super()
    this.stop = stop
  }
}

/** Marks made without a connection wait here and are sent when it is back. */
const waitingKey = 'flugpost:waiting'
const readWaiting = (): [string, unknown][] => JSON.parse(localStorage.getItem(waitingKey) ?? '[]')
const wait = (name: string, input: unknown) => {
  const all: [string, unknown][] = [...readWaiting(), [name, input]]
  // However much someone reads on a long journey, what they wrote stays.
  const kept = all.filter(([name], at) => name === 'articles.note' || at >= all.length - 500)
  localStorage.setItem(waitingKey, JSON.stringify(kept))
}

/** What was marked here or on another device, and when. A list that was kept earlier does not know it. */
type Marks = Record<string, Partial<Article> & { at: number }>
const marksKey = 'flugpost:marks'
const readMarks = (): Marks => JSON.parse(localStorage.getItem(marksKey) ?? '{}')
const addMarks = (marks: Marks, ids: string[], patch: Marks[string]) => {
  for (const id of ids) marks[id] = { ...marks[id], ...patch }
  return marks
}
function keepMarks({ ids, ...patch }: { ids: string[] }): void {
  const marks = Object.entries(addMarks(readMarks(), ids, { ...patch, at: Date.now() }))
  localStorage.setItem(marksKey, JSON.stringify(Object.fromEntries(marks.slice(-2000))))
}

/** An answer from before as it would be now, also with the marks and notes that the server does not have yet. */
async function renewed(answer: string, keptAt: number): Promise<unknown> {
  const marks = readMarks()
  const at = Number.POSITIVE_INFINITY
  for (const [name, input] of readWaiting()) {
    const { ids, id, text, ...patch } = input as Input<'articles.mark'> & Input<'articles.note'>
    if (name === 'articles.mark') addMarks(marks, ids, { ...patch, at })
    if (name === 'articles.note') {
      const { noted } = await import('@flugpost/core/content/note')
      addMarks(marks, [id], { ...noted(text), at })
    }
  }
  // Every answer holds its articles in another place, but nothing else can have a bookmark.
  return JSON.parse(answer, (_, value) => {
    const mark = typeof value?.bookmarked === 'boolean' && marks[value.id]
    if (!mark || mark.at <= keptAt) return value
    // Only some lists show what is in the note.
    const { noteLine = value.noteLine } = mark
    return { ...value, ...mark, noteLine: value.noteLine === undefined ? undefined : noteLine }
  })
}

/** Who is signed in on this browser, for all its windows. */
export const personKey = 'flugpost:person'

/**
 * What was kept for one person, such as marks that still wait for the server, is not for the next one. Says whether
 * there was someone else before.
 */
export async function meet(name: string, isNew = false): Promise<boolean> {
  const before = localStorage.getItem(personKey)
  const isOther = before !== name
  if (isOther && (before || isNew)) await forgetPerson()
  localStorage.setItem(personKey, name)
  return isOther && Boolean(before)
}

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

/** Whatever happened while the connection was gone is loaded again. Only open lists stay as they are. */
const missed: EngineEvent = {
  type: 'changed',
  topics: [
    'articles',
    'feeds',
    'notices',
    'summaries',
    'settings',
    'chats',
    'ai',
    'rules',
    'accounts',
    'connections',
    'storage',
  ],
}

/** Milliseconds until a server that says nothing counts as gone. */
const patience = 20_000
class NoAnswer extends TypeError {}

const noConnection = () =>
  new UserError(
    t(
      navigator.onLine === false
        ? 'This device is offline.'
        : 'There is no connection to your server.',
    ),
    503,
  )

const stopOf = (error: unknown) => (error instanceof Stopped ? error.stop : undefined)

async function inWords(stop?: Stop): Promise<UserError> {
  if (!stop) return noConnection()
  const { limitText, stopText } = await import('@flugpost/app/stopped')
  return new UserError(stop.kind === 'limit' ? limitText(stop) : stopText(stop, true), 503)
}

/** Sends one question to the server. */
async function ask(base: string, name: string, input: unknown, person: string | null) {
  const body = JSON.stringify(input ?? {})
  const ending = new AbortController()
  // Every server is quick with these. What asks a website or an AI, as the briefing does, may take its time.
  const isQuick = (kept.has(name) && name !== 'summaries.visit') || later.has(name)
  const timer = isQuick && setTimeout(() => ending.abort(new NoAnswer()), patience)
  const response = await fetch(`${base}/call/${name}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(person && { 'X-Flugpost-Person': encodeURIComponent(person) }),
    },
    body,
    signal: ending.signal,
    // What someone was writing when they closed the page. Browsers allow only little of it.
    keepalive: globalThis.document?.hidden && body.length < 60_000,
    // How long the answer itself takes depends on the connection.
  }).finally(() => timer && clearTimeout(timer))
  const { ok, status } = response
  // The server itself sends JSON. What stands in front of it answers in another way while the server does not.
  const isOurs = response.headers.get('Content-Type')?.includes('json')
  const stop = !ok && stopIn(await response.clone().text(), Date.now())
  if (stop) throw new Stopped(stop)
  if (!isOurs && (ok || status >= 500)) throw new TypeError(response.statusText)
  return { ok, status, answer: isOurs ? await response.json() : undefined }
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
      if (news.type === 'changed' && news.marks) keepMarks(news.marks)
      tell(news)
    } else {
      if (isBehind) tell(missed)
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

  /** Whom this window is for. The server takes nothing from it any more once someone else has signed in beside it. */
  let person: string | null = null
  /** In a bad network, a browser can wait for minutes. Then nobody waits for an answer that was kept, until one comes. */
  let isStuck = false
  /** Until then, no mark tries whether the server takes anything again. */
  let restsUntil = 0
  /** Why nothing new is kept there, as far as Home knows. */
  let stopped: Stop['kind'] | undefined
  const notice = (kind?: Stop['kind']) => {
    restsUntil = kind ? Date.now() + 5 * 60_000 : 0
    const isNews = kind !== stopped
    stopped = kind
    return isNews
  }
  const post = async (name: string, input: unknown) => {
    person ??= localStorage.getItem(personKey)
    const { ok, status, answer } = await ask(base, name, input, person).catch((error) => {
      if (error instanceof NoAnswer) isStuck = true
      if (error instanceof Stopped && notice(error.stop.kind))
        tell({ type: 'changed', topics: ['storage'] })
      throw error
    })
    if (isStuck) tell(missed)
    isStuck = false
    if (status === 401) {
      signedOut()
      throw new SignedOut(t('Please sign in again.'))
    }
    const problem = status === 413 ? t('This is too large.') : t('The server had a problem.')
    if (!ok) throw new UserError(answer?.error ?? problem, status)
    return answer
  }
  /** Nobody knows how long this takes, so a quick question tells whether the server is there at all. */
  const check = async (input: unknown) =>
    (await Promise.all([post('feeds.refresh', input), post('accounts.me', {})]))[0]
  const load = (name: string, input: unknown) => {
    if (name === 'feeds.refresh') return check(input)
    if (!kept.has(name)) return post(name, input)
    const key = keyOf(name, input)
    const asked = post(name, input).then((answer) => {
      void remember(key, answer)
      // It does not know about the marks that still wait here.
      return readWaiting().length > 0 ? renewed(JSON.stringify(answer), Date.now()) : answer
    })
    return isStuck ? soon(asked, key) : asked
  }

  /** Whoever has to sign in again finds there what they were writing, but nobody else who does it here. */
  const mayWait = (name: string, error: unknown) =>
    later.has(name) &&
    (error instanceof TypeError ||
      (error instanceof SignedOut && person === localStorage.getItem(personKey)))

  let isSending = false
  let failures = 0
  const sendWaiting = async () => {
    if (isSending || Date.now() < restsUntil) return
    isSending = true
    // Each one waits until the server has it, because the page can be closed at any time.
    for (let next = readWaiting()[0]; next; next = readWaiting()[0]) {
      try {
        await post(...next)
      } catch (error) {
        if (!(error instanceof UserError)) break
        const isRefused = error.status < 500 && error.status !== 408 && error.status !== 429
        // A problem of the server may be over soon. Only one that always comes back makes room for the others.
        if (!isRefused && ++failures < 20) break
      }
      failures = 0
      const [first, ...rest] = readWaiting()
      // Another tab may have sent it at the same time.
      if (JSON.stringify(first) === JSON.stringify(next))
        localStorage.setItem(waitingKey, JSON.stringify(rest))
    }
    isSending = false
  }

  /** What there is without an answer of the server. */
  const instead = async (name: string, input: unknown, error: unknown): Promise<unknown> => {
    if (mayWait(name, error)) wait(name, input)
    // A server that is older does not know this question, and without a connection nobody knows the answer.
    if (name === 'storage.state') return stopOf(error) ?? {}
    // fetch() fails with a TypeError when there is no connection.
    if (!(error instanceof TypeError)) throw error
    if (kept.has(name)) {
      const old = await recall(keyOf(name, input))
      if (old !== undefined) return old
    }
    if (later.has(name)) return undefined
    throw await inWords(stopOf(error))
  }

  return {
    async call(name, input) {
      // In their order. Otherwise a bookmark that waits would come back after it was removed.
      if (later.has(name) && (isStuck || readWaiting().length > 0)) {
        wait(name, input)
        void sendWaiting()
        return undefined as never
      }
      try {
        const answer = await load(name, input)
        if (name === 'storage.state') notice(answer.kind)
        if (renewing.has(name)) void remember(keyOf('articles.get', { id: answer.id }), answer)
        void sendWaiting()
        return answer
      } catch (error) {
        return (await instead(name, input, error)) as never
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
  'articles.versions',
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
/** These answer with an article that has just changed. Without a connection, nobody should see an older one again. */
const renewing = new Set(['articles.translate', 'articles.rewrite', 'articles.loadFull'])
const later = new Set([
  'articles.mark',
  'articles.note',
  'articles.track',
  'home.visit',
  'notices.see',
  'summaries.mark',
])

/** What was kept, when there is something and no newer answer comes within a second. */
const soon = async (asked: Promise<unknown>, key: string) => {
  const isLate = new Promise((done) => setTimeout(done, 1000)).then(() => recall(key))
  // Only the first of them counts. Someone still hears of a problem when nothing was kept.
  const old: unknown = await Promise.race([isLate, asked.then(() => undefined)])
  if (old === undefined) return asked
  asked.catch(() => {})
  return old
}

const keyOf = (name: string, input: unknown) => `${name} ${JSON.stringify(input)}`

const cacheName = 'flugpost-answers'
const timeHeader = 'X-Kept-At'
const cacheUrl = (key: string) => `https://answers.invalid/${encodeURIComponent(key)}`

async function remember(key: string, answer: unknown): Promise<void> {
  // Browsers have it only over https and on this computer itself.
  if (!window.caches) return
  try {
    const cache = await caches.open(cacheName)
    const headers = { [timeHeader]: String(Date.now()) }
    await cache.put(cacheUrl(key), Response.json(answer ?? null, { headers }))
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
  const old = await cache?.match(cacheUrl(key))
  return old && renewed(await old.text(), Number(old.headers.get(timeHeader)))
}

const forgetReading = async () => {
  localStorage.removeItem(marksKey)
  await window.caches?.delete(cacheName)
}

/**
 * Leaves nothing of the person who was signed in on this browser: answers, waiting marks, questions that
 * were not sent, podcasts, their folder and push.
 */
export const forgetPerson = async () => {
  await Promise.allSettled([forgetReading(), forgetFolder(), forgetUnsent(), forgetPush()])
  // Last, because another window may still have added a mark in the meantime.
  localStorage.removeItem(waitingKey)
  localStorage.removeItem('flugpost:started')
  localStorage.removeItem('flugpost:heard')
}

async function forgetPush() {
  const worker = await navigator.serviceWorker?.getRegistration()
  await (await worker?.pushManager?.getSubscription())?.unsubscribe()
}
