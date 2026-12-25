import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { openNodeDb } from '../src/sqlite-node.ts'
import { createWebdav } from './services.ts'
import { fakeAi, type Item, rss, setup } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const hook = 'https://hook.example/in'
const pause = (time: number) => new Promise((done) => setTimeout(done, time))
const none = { bookmarks: false, summaries: false, alerts: false, news: false }

type Setup = Parameters<typeof setup>

/** The window of the Android app and its page in the background. Both have an engine on the same file. */
async function both(
  pages: Record<string, string>,
  service?: Setup[2],
  fetches: Setup[1][] = [],
  /** What answers the background, where that is something else. */
  other?: Setup[2],
) {
  const file = join(mkdtempSync(join(tmpdir(), 'flugpost-')), 'data.db')
  const [window, background] = [
    await setup(pages, { kind: 'phone', ...fetches[0] }, service, openNodeDb(file)),
    await setup(pages, { kind: 'phone', ...fetches[1] }, other, openNodeDb(file)),
  ]
  const passBoth = (minutes: number) => {
    for (const { pass } of [window, background]) pass(minutes)
  }
  return { window, background, passBoth }
}

test('a round of the window that slept does not undo what the background has told since', async () => {
  const storage = createWebdav()
  let sleeps = false
  const wakes = Promise.withResolvers<void>()
  const { window, background, passBoth } = await both(
    { [alpha]: rss('Alpha', [{ title: 'One' }, { title: 'Two' }]) },
    (url, options) =>
      sleeps && options?.method === 'PUT'
        ? wakes.promise.then(() => Promise.reject(new TypeError('fetch failed')))
        : storage.http(url, options),
    [],
    storage.http,
  )
  await window.client.call('feeds.add', { url: alpha })
  const { articles } = await window.client.call('articles.list', {})
  const mark = (at: number) =>
    window.client.call('articles.mark', { ids: [articles[at]?.id ?? ''], bookmarked: true })
  await mark(0)
  const url = 'https://cloud.example/dav'
  const place = { kind: 'webdav', user: 'ada', password: 'app password', url } as const
  await window.client.call('sync.connect', place)
  const files = [...storage.files.keys()].toSorted()
  passBoth(2 * 24 * 60)
  await mark(1)
  sleeps = true
  const late = window.client.call('sync.now', {})
  await pause(50)
  passBoth(5)
  await background.client.call('sync.now', {})
  wakes.resolve()
  await late
  sleeps = false
  for (let round = 0; round < 3; round++) {
    passBoth(24 * 60)
    for (const { client } of [window, background]) await client.call('sync.now', {})
  }
  expect([...storage.files.keys()].toSorted()).toEqual(files)
})

test('"Try again" sends nothing twice in the middle of a round', async () => {
  let isDown = true
  const got: string[] = []
  const items = ['One', 'Two', 'Three', 'Four'].map((title) => ({ title }))
  const { client, engine, pass } = await setup(
    { [alpha]: rss('Alpha', items) },
    {},
    (url, options) => {
      if (url !== hook) return undefined
      if (isDown) return Promise.reject(new TypeError('fetch failed'))
      return pause(20).then(() => {
        got.push(JSON.parse(options?.body ?? '{}').title)
        return { ok: true, status: 200, url, text: 'ok', headers: new Headers() }
      })
    },
  )
  await client.call('feeds.add', { url: alpha })
  const { id } = await client.call('connections.save', {
    connector: 'webhook',
    values: { url: hook },
    sends: { ...none, bookmarks: true },
    test: false,
  })
  pass(1)
  const { articles } = await client.call('articles.list', {})
  await client.call('articles.mark', {
    ids: articles.map((article) => article.id),
    bookmarked: true,
  })
  await engine.tick()
  isDown = false
  pass(1)
  const again = client.call('connections.retry', { id })
  await pause(30)
  await Promise.all([engine.tick(), again])
  expect(got.sort()).toEqual(['Four', 'One', 'Three', 'Two'])
})

test('a summary that the background wrote meanwhile stays, and is told once', async () => {
  const answer = Promise.withResolvers<void>()
  const slow = fakeAi(() => 'The window wrote this [1].')
  const quick = fakeAi(() => 'The background wrote this [1].')
  const isAsked = Promise.withResolvers<void>()
  let isMorning = false
  const { window, background, passBoth } = await both(
    { [alpha]: rss('Alpha', [{ title: 'Parliament passes budget' }]) },
    undefined,
    [
      {
        fetch: async (url, init) => {
          if (isMorning) {
            isAsked.resolve()
            await answer.promise
          }
          return slow.fetch?.(url, init) as Promise<Response>
        },
      },
      { fetch: quick.fetch },
    ],
  )
  const { client, engine } = window
  await client.call('ai.connect', { provider: 'custom', baseUrl: 'https://ai.example/v1' })
  await client.call('feeds.add', { url: alpha })
  await engine.tick()
  passBoth(20 * 60)
  isMorning = true
  const round = engine.tick()
  await isAsked.promise
  await background.engine.tick()
  answer.resolve()
  await round
  const summaries = await client.call('summaries.list', {})
  expect(summaries.map(({ content }) => content)).toEqual(['The background wrote this [1].'])
  const notices = await client.call('notices.list', {})
  expect(notices.filter(({ kind }) => kind === 'summary')).toHaveLength(1)
})

test('a round that stood still for hours leaves alone what the background visited since', async () => {
  const wakes = Promise.withResolvers<void>()
  let isAsked = false
  // Without dates, only the top of a file counts as new at the first visit.
  const file = (...items: Item[]) => rss('Alpha', items).replace(/<pubDate>.*?<\/pubDate>/g, '')
  const old = Array.from({ length: 8 }, (_, index) => ({ title: `Older ${index}` }))
  const pages = { [alpha]: file(...old) }
  const { window, background, passBoth } = await both(pages, (url) => {
    if (url !== alpha || isAsked) return undefined
    isAsked = true
    return wakes.promise.then(() => Promise.reject(new TypeError('fetch failed')))
  })
  const { client, engine } = window
  await client.call('rules.save', { kind: 'alert', name: 'Storm', spec: { terms: ['storm'] } })
  await client.call('feeds.import', {
    opml: `<opml version="2.0"><body><outline xmlUrl="${alpha}"/></body></opml>`,
  })
  const round = engine.tick()
  await expect.poll(() => isAsked).toBe(true)
  passBoth(30)
  await background.engine.tick()
  passBoth(120)
  const news = ['A storm is coming', 'Six', 'Seven', 'Eight', 'Nine', 'Ten', 'Eleven']
  pages[alpha] = file(...news.map((title) => ({ title })), ...old)
  wakes.resolve()
  await round
  await engine.tick()
  const { articles } = await client.call('articles.list', { view: 'unread', limit: 100 })
  expect(articles.map(({ title }) => title)).toEqual(expect.arrayContaining(news))
  const notices = await client.call('notices.list', {})
  expect(notices.map(({ title }) => title)).toContain('A storm is coming')
})

test('rules reach an article also when the app ends in the middle of a large feed', async () => {
  const db = openNodeDb(':memory:')
  let left = Number.POSITIVE_INFINITY
  const batch: typeof db.batch = (statements) => {
    if (statements.length > 200) left--
    return left > 0 ? db.batch(statements) : new Promise(() => {})
  }
  const pages = { [alpha]: rss('Alpha', [{ title: 'First', age: 30 }]) }
  const { client, engine, pass } = await setup(pages, {}, undefined, { ...db, batch })
  await client.call('feeds.add', { url: alpha })
  for (const [kind, word] of [
    ['mute', 'football'],
    ['alert', 'storm'],
    ['save', 'bikes'],
  ] as const)
    await client.call('rules.save', { kind, name: word, spec: { terms: [word] } })
  const papers = Array.from({ length: 300 }, (_, index) => ({ title: `Paper ${index}`, age: 0 }))
  const items = ['Football tonight', 'A storm is coming', 'New bikes'].map((title) => ({
    title,
    age: 0,
  }))
  pages[alpha] = rss('Alpha', [...items, ...papers])
  pass(120)
  left = 2
  void engine.tick()
  await expect.poll(() => left).toBeLessThanOrEqual(0)

  const later = await setup(pages, {}, undefined, db)
  later.pass(150)
  await later.engine.tick()
  const list = async (view: 'all' | 'bookmarks') =>
    (await later.client.call('articles.list', { view, limit: 100 })).articles.map(
      ({ title }) => title,
    )
  expect(await list('bookmarks')).toEqual(['New bikes'])
  expect(await list('all')).not.toContain('Football tonight')
  const notices = await later.client.call('notices.list', {})
  expect(notices.map(({ title }) => title)).toEqual(['A storm is coming'])
})
