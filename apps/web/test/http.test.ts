import type { Client } from '@flugpost/core'
import { beforeEach, expect, test, vi } from 'vitest'
import { httpClient, meet } from '../src/client/http.ts'

// Some files look for the abilities of the browser as soon as they are loaded.
vi.hoisted(() => vi.stubGlobal('window', {}))

let sources: {
  readyState?: number
  close(): void
  onerror?: () => void
  onopen?: () => void
  onmessage?: (message: { data: string }) => void
}[]
let store: Map<string, string>

/** Answers each request. `undefined` stands for no connection. */
let reply: (id: string) => Response | undefined | Promise<Response>

beforeEach(() => {
  sources = []
  store = new Map()
  vi.stubGlobal('localStorage', {
    getItem: (key: string) => store.get(key) ?? null,
    setItem: (key: string, value: string) => store.set(key, value),
    removeItem: (key: string) => store.delete(key),
  })
  vi.stubGlobal(
    'EventSource',
    class {
      constructor() {
        sources.push(this)
      }
      close() {}
    },
  )
  vi.stubGlobal('fetch', async (_: string, { body }: { body: string }) => {
    const answer = await reply(JSON.parse(body).id)
    if (!answer) throw new TypeError('Failed to fetch')
    return answer
  })
})

const waiting = () =>
  (JSON.parse(store.get('flugpost:waiting') ?? '[]') as [string, { id: string }][]).map(
    ([, { id }]) => id,
  )

test('keeps every mark made without a connection until the server has it', async () => {
  const client = httpClient('./api', () => {})
  client.subscribe(() => {})
  // The server starts again in between, and what stands in front of it answers.
  reply = (id) => (id === 'b' ? new Response('<html>', { status: 502 }) : undefined)
  for (const id of ['a', 'b', 'c', 'd'])
    await client.call('articles.mark', { ids: [id], id, read: true } as never)
  expect(waiting()).toEqual(['a', 'b', 'c', 'd'])
  // The server itself has a reason, which the person should read.
  reply = () => Response.json({ error: 'Google has a problem.' }, { status: 503 })
  await expect(client.call('sync.now', {})).rejects.toThrow('Google has a problem.')

  // The page is closed while b is on its way, and the server refuses a for good.
  const sent: string[] = []
  let finish = () => {}
  reply = (id) => {
    sent.push(id)
    if (id === 'a') return Response.json({ error: 'No' }, { status: 400 })
    return new Promise((done) => {
      finish = () => done(Response.json(null))
    })
  }
  sources[0]?.onopen?.()
  await vi.waitFor(() => expect(sent).toEqual(['a', 'b']))
  expect(waiting()).toEqual(['b', 'c', 'd'])

  // Another tab has sent b and c in the meantime.
  store.set('flugpost:waiting', JSON.stringify([['articles.mark', { id: 'd' }]]))
  finish()
  await vi.waitFor(() => expect(sent).toEqual(['a', 'b', 'd']))
  finish()
  await vi.waitFor(() => expect(waiting()).toEqual([]))
})

test('keeps a note for whoever has to sign in again, and however much is read without a connection', async () => {
  store.set('flugpost:person', 'Anna')
  reply = () => Response.json({ error: 'Please sign in.' }, { status: 401 })
  const client = httpClient('./api', () => {})
  const note = { id: 'a', text: 'Milk', before: '' }
  await expect(client.call('articles.note', note)).rejects.toThrow('Please sign in again.')
  reply = () => undefined
  for (let i = 0; i < 600; i++)
    await client.call('articles.mark', { ids: [`${i}`], id: `${i}`, read: true } as never)
  expect(waiting().slice(0, 2)).toEqual(['a', '100'])
  expect(waiting()).toHaveLength(501)
})

test('shows what was marked since a list was kept, also after the page was loaded again', async () => {
  const kept = new Map<string, Response>()
  const cache = {
    put: async (key: string, answer: Response) => void kept.set(key, answer),
    match: async (key: string) => kept.get(key)?.clone(),
  }
  vi.stubGlobal('window', { caches: { open: async () => cache } })
  vi.stubGlobal('caches', { open: async () => cache })
  const now = vi.spyOn(Date, 'now').mockReturnValue(1000)
  const row = { read: false, bookmarked: false }
  const articles = ['a', 'b', 'c'].map((id) => ({
    id,
    ...row,
    ...(id === 'a' && { noteLine: 'Tea' }),
  }))
  reply = () => Response.json({ articles })
  const client = httpClient('./api', () => {})
  client.subscribe(() => {})
  await client.call('articles.list', {})
  await vi.waitFor(() => expect(kept.size).toBe(1))

  now.mockReturnValue(2000)
  const event = { type: 'changed', topics: ['articles'], marks: { ids: ['a', 'c'], read: true } }
  sources[0]?.onmessage?.({ data: JSON.stringify(event) })
  reply = () => undefined
  await client.call('articles.mark', { ids: ['b', 'c'], bookmarked: true })
  await client.call('articles.mark', { ids: ['c'], bookmarked: false })
  for (const id of ['a', 'b']) await client.call('articles.note', { id, text: '**Milk**' })
  const again = await httpClient('./api', () => {}).call('articles.list', {})
  expect(again.articles).toMatchObject([
    { id: 'a', read: true, bookmarked: false, note: true, noteLine: 'Milk' },
    { id: 'b', read: false, bookmarked: true, note: true },
    { id: 'c', read: true, bookmarked: false },
  ])
  // This list shows no notes.
  expect(again.articles[1]?.noteLine).toBeUndefined()
  now.mockRestore()
})

test('waits only once for a server that says nothing, and keeps every mark meanwhile', async () => {
  vi.useFakeTimers()
  const kept = new Map<string, Response>()
  const cache = {
    put: async (key: string, answer: Response) => void kept.set(key, answer),
    match: async (key: string) => kept.get(key)?.clone(),
  }
  vi.stubGlobal('window', { caches: { open: async () => cache } })
  vi.stubGlobal('caches', { open: async () => cache })
  let isDead = false
  vi.stubGlobal('fetch', async (_: string, { signal }: RequestInit) => {
    if (!isDead) return Response.json({ text: 'Kept' })
    return new Promise((_, reject) =>
      signal?.addEventListener('abort', () => reject(signal.reason)),
    )
  })
  const client = httpClient('./api', () => {})
  const heard = vi.fn()
  client.subscribe(heard)
  await client.call('articles.get', { id: 'a' })
  isDead = true
  /** The seconds until there is an answer. */
  const waitFor = async (work: Promise<unknown>) => {
    const begin = Date.now()
    let end = 0
    void work.finally(() => {
      end = Date.now()
    })
    while (!end) await vi.advanceTimersByTimeAsync(500)
    return (end - begin) / 1000
  }
  expect(await waitFor(client.call('articles.get', { id: 'a' }))).toBeLessThan(21)
  expect(await waitFor(client.call('articles.get', { id: 'a' }))).toBeLessThan(2)
  const mark = { ids: ['a'], id: 'a', read: true }
  expect(await waitFor(client.call('articles.mark', mark as never))).toBe(0)
  expect(waiting()).toEqual(['a'])

  // Nothing of what was shown meanwhile stays old.
  isDead = false
  expect(heard).not.toHaveBeenCalled()
  await client.call('articles.get', { id: 'a' })
  expect(heard).toHaveBeenCalledOnce()
  vi.useRealTimers()
})

test('waits for an AI that writes the briefing longer than for the rest', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('window', {})
  vi.stubGlobal('fetch', (_: string, { signal }: RequestInit) => {
    const answer = new Promise((done) => setTimeout(done, 90_000, Response.json({ text: 'News' })))
    const end = new Promise((_, reject) =>
      signal?.addEventListener('abort', () => reject(signal.reason)),
    )
    return Promise.race([answer, end])
  })
  const briefing = httpClient('./api', () => {}).call('summaries.visit', {})
  const text = expect(briefing).resolves.toEqual({ text: 'News' })
  await vi.advanceTimersByTimeAsync(90_000)
  await text
  vi.useRealTimers()
})

test('gives nothing of one person to the next one who signs in on this browser', async () => {
  /** Whose cookie the browser has, and what the server took from whom. */
  let signedIn = 'Anna'
  const taken: string[] = []
  vi.stubGlobal('window', {})
  vi.stubGlobal('fetch', async (_: string, { headers, body }: RequestInit) => {
    if (signedIn === '') throw new TypeError('Failed to fetch')
    const { 'X-Flugpost-Person': person } = headers as Record<string, string>
    if (person !== signedIn) return Response.json({ error: 'Please sign in.' }, { status: 401 })
    taken.push(`${signedIn}: ${JSON.parse(String(body)).text}`)
    return Response.json(null)
  })
  const note = (client: Client, text: string) => client.call('articles.note', { id: 'a', text })
  await meet('Anna')
  const signedOut = vi.fn()
  const old = httpClient('./api', signedOut)
  await note(old, 'one')
  signedIn = ''
  await note(old, 'private')

  // Her session has ended, and Ben signs in while her window is still open beside his.
  signedIn = 'Ben'
  old.subscribe(() => {})
  sources[0]?.onopen?.()
  await vi.waitFor(() => expect(signedOut).toHaveBeenCalled())
  expect(waiting()).toEqual(['a'])
  expect(await meet('Ben', true)).toBe(true)
  const next = httpClient('./api', () => {})
  await note(next, 'two')
  await expect(note(old, 'more')).rejects.toThrow('Please sign in again.')
  expect(taken).toEqual(['Anna: one', 'Ben: two'])
  expect(waiting()).toEqual([])
})

test('loads the alerts and filters of another device again after the connection was gone', () => {
  const topics: string[] = []
  httpClient('./api', () => {}).subscribe(
    (event) => event.type === 'changed' && topics.push(...event.topics),
  )
  const source = sources[0] as (typeof sources)[number]
  source.onopen?.()
  expect(topics).toEqual([])
  source.readyState = 0
  source.onerror?.()
  source.onopen?.()
  expect(topics).toContain('rules')
  // Someone may be reading in an open list.
  expect(topics).not.toContain('lists')
})

test('says soon that there is no server, or no network at all, when someone checks for news', async () => {
  const check = () => httpClient('./api', () => {}).call('feeds.refresh', {})
  reply = () => undefined
  await expect(check()).rejects.toThrow('There is no connection to your server.')
  vi.stubGlobal('navigator', { onLine: false })
  await expect(check()).rejects.toThrow('This device is offline.')

  vi.stubGlobal('navigator', { onLine: true })
  vi.useFakeTimers()
  // The check itself may take minutes, but a server that is there answers other questions.
  let isDead = true
  vi.stubGlobal('fetch', (url: string, { signal }: RequestInit) => {
    const isLong = url.endsWith('feeds.refresh')
    if (!isDead && !isLong) return Promise.resolve(Response.json({}))
    const answer = new Promise((done) => {
      if (!isDead) setTimeout(done, 90_000, Response.json({ added: 1, broken: [] }))
    })
    const end = new Promise((_, reject) =>
      signal?.addEventListener('abort', () => reject(signal.reason)),
    )
    return Promise.race([answer, end])
  })
  const failed = expect(check()).rejects.toThrow('There is no connection to your server.')
  await vi.advanceTimersByTimeAsync(20_000)
  await failed
  isDead = false
  const slow = expect(check()).resolves.toMatchObject({ added: 1 })
  await vi.advanceTimersByTimeAsync(90_000)
  await slow
  vi.useRealTimers()
})

test('says why the server gives nothing new, and keeps what is marked meanwhile', async () => {
  vi.useFakeTimers({ now: Date.UTC(2026, 11, 25, 22) })
  const until = Date.UTC(2026, 11, 26)
  const cached = new Map<string, Response>()
  const cache = {
    put: async (key: string, answer: Response) => void cached.set(key, answer),
    match: async (key: string) => cached.get(key)?.clone(),
  }
  vi.stubGlobal('window', { caches: { open: async () => cache } })
  vi.stubGlobal('caches', { open: async () => cache })
  const article = { id: 'a', bookmarked: false, read: false }
  let stop: { reads?: true; answer: () => Response } | undefined
  const asked: string[] = []
  vi.stubGlobal('fetch', async (address: string) => {
    const name = address.split('/').at(-1) ?? ''
    asked.push(name)
    if (name === 'door') return stop?.answer() ?? Response.json({ signedIn: true })
    if (stop && !(stop.reads && name !== 'articles.mark')) return stop.answer()
    return Response.json(
      name === 'storage.state' ? (stop ? { kind: 'limit', until } : {}) : article,
    )
  })
  const limit = () =>
    Response.json({ error: 'No.', stopped: { kind: 'limit', until } }, { status: 503 })
  const signedOut = vi.fn()
  const client = httpClient('./api', signedOut)
  const heard: string[] = []
  client.subscribe((event) => event.type === 'changed' && heard.push(...event.topics))
  const state = () => client.call('storage.state', {})
  const read = async () => (await client.call('articles.get', { id: 'a' })).read
  expect(await state()).toEqual({})
  expect(await read()).toBe(false)

  // It takes nothing more, but still answers.
  stop = { reads: true, answer: limit }
  await client.call('articles.mark', { ids: ['a'], read: true })
  expect(heard).toEqual(['storage'])
  expect(await state()).toEqual({ kind: 'limit', until })
  expect(await read()).toBe(true)
  await read()
  expect(asked.filter((name) => name === 'articles.mark')).toHaveLength(1)

  // Then it does not even start, and in the end Cloudflare answers in its place.
  for (const answer of [
    limit,
    () =>
      new Response('<h1>Error 1027</h1>', {
        status: 429,
        headers: { 'Content-Type': 'text/html' },
      }),
  ]) {
    stop = { answer }
    expect(await read()).toBe(true)
    expect(await state()).toEqual({ kind: 'limit', until })
    await expect(client.call('feeds.find', { url: 'x' })).rejects.toThrow('Cloudflare')
    // The connection for news ends too. Nobody was signed out.
    sources.at(-1)?.onerror?.()
    await vi.advanceTimersByTimeAsync(61_000)
    expect(asked.at(-1)).toBe('door')
  }
  expect(signedOut).not.toHaveBeenCalled()

  // Any other problem is not taken for this one.
  stop = { answer: () => Response.json({ error: 'The server had a problem.' }, { status: 500 }) }
  await expect(client.call('feeds.find', { url: 'x' })).rejects.toThrow('had a problem')
  expect(await state()).toEqual({})

  stop = undefined
  await vi.advanceTimersByTimeAsync(5 * 60_000)
  expect(await state()).toEqual({})
  await vi.advanceTimersByTimeAsync(0)
  expect(JSON.parse(store.get('flugpost:waiting') ?? '')).toEqual([])
  vi.useRealTimers()
})
