import { expect, test, vi } from 'vitest'
import { answerFor, engineOver, type Question } from '../src/apart.ts'
import { type EngineEvent, UserError } from '../src/index.ts'
import { rss, setup } from './setup.ts'

const feed = 'https://alpha.example/feed'

/** Both sides, with nothing between them but text. */
function connect(starting: Promise<Awaited<ReturnType<typeof setup>>['engine']>) {
  const answer = answerFor(starting, (reply) => app.receive(JSON.parse(JSON.stringify(reply))))
  const app = engineOver(
    (question) => void answer(JSON.parse(JSON.stringify(question)) as Question),
  )
  return app
}

test('an engine on another thread answers like one in the same place', async () => {
  const { engine } = await setup({ [feed]: rss('Alpha', [{ title: 'One' }]) })
  const { client, ready, tick } = connect(Promise.resolve(engine))
  const events: EngineEvent[] = []
  const stop = client.subscribe((event) => events.push(event))
  await ready()
  await client.call('feeds.add', { url: feed })
  expect(await client.call('feeds.list', {})).toEqual(await engine.client().call('feeds.list', {}))
  expect(events).toContainEqual({ type: 'changed', topics: ['feeds', 'articles'], userId: 'local' })
  expect(await tick()).toBe(0)

  const problem = await client.call('feeds.add', { url: 'https://empty.example' }).catch((e) => e)
  expect(problem).toBeInstanceOf(UserError)
  expect(problem).toMatchObject({ status: 400 })

  stop()
  const count = events.length
  await client.call('settings.update', { sounds: false })
  expect(events).toHaveLength(count)
})

test('an engine that cannot start says why, to everyone who asks', async () => {
  const { client, ready } = connect(Promise.reject(new Error('The disk is full.')))
  await expect(ready()).rejects.toThrow('The disk is full.')
  await expect(client.call('feeds.list', {})).rejects.toThrow('The disk is full.')
})

test('feeds that are on their way are not asked for twice, and progress counts them once', async () => {
  const urls = Array.from({ length: 20 }, (_, n) => `https://site${n}.example/feed`)
  const { client, requests } = await setup({}, {}, async (url) => {
    await new Promise((resolve) => setTimeout(resolve, 5))
    const text = rss(url, [{ title: `News from ${url}` }], '<icon>/i.png</icon>')
    return { ok: true, status: 200, url, text, headers: new Headers() }
  })
  const progress: string[] = []
  client.subscribe((event) => {
    if (event.type === 'refresh') progress.push(`${event.done} of ${event.total}`)
  })
  const outlines = urls.map((url) => `<outline type="rss" xmlUrl="${url}"/>`).join('')
  const opml = `<opml version="2.0"><body>${outlines}</body></opml>`
  expect(await client.call('feeds.import', { opml })).toEqual({ added: 20, skipped: 0 })
  const first = client.call('feeds.refresh', {})
  await vi.waitFor(() => expect(progress.length).toBeGreaterThan(3))
  await Promise.all([first, client.call('feeds.refresh', {})])
  const asked = requests.map(({ url }) => url).filter((url) => url.endsWith('/feed'))
  expect(asked.toSorted()).toEqual(urls.toSorted())
  expect(progress.at(-1)).toBe('20 of 20')
  expect(await client.call('feeds.import', { opml })).toEqual({ added: 0, skipped: 20 })
})
