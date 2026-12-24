import { beforeEach, expect, test, vi } from 'vitest'
import { httpClient } from '../src/client/http.ts'

// Some files look for the abilities of the browser as soon as they are loaded.
vi.hoisted(() => vi.stubGlobal('window', {}))

let sources: { onopen?: () => void }[]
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
      finish = () => done(new Response(''))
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
