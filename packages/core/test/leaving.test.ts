import { expect, test } from 'vitest'
import { createUser } from '../src/accounts.ts'
import { explain, isGone } from '../src/feed/health.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { fakeAi, redirected, rss, setup, start } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const beta = 'https://beta.example/feed'
const lost = 'https://lost.example/feed'
const opml = (...urls: string[]) =>
  `<opml version="2.0"><body>${urls.map((url) => `<outline text="${url}" xmlUrl="${url}"/>`).join('')}</body></opml>`

/** The website of `lost` has no address, and without a connection no other one has. */
const web = (net: { isOnline: boolean }) => (url: string) =>
  net.isOnline && url !== lost
    ? undefined
    : Promise.reject(Object.assign(new TypeError('fetch failed'), { cause: { code: 'ENOTFOUND' } }))

test('tells feeds that are gone from those that are only down', async () => {
  const net = { isOnline: false }
  const { client, pass } = await setup({ [alpha]: rss('Alpha', [{ title: 'One' }]) }, {}, web(net))
  await client.call('feeds.import', { opml: opml(alpha, beta, lost) })
  const state = async () =>
    (await client.call('feeds.list', {})).feeds.map(({ url, error, isGone }) => [
      new URL(url).hostname.split('.')[0],
      error,
      isGone,
    ])

  // Nobody can say anything about a feed while the device is offline.
  await client.call('feeds.refresh', {})
  const noAnswer = 'The website could not be reached.'
  expect(await state()).toEqual([
    ['alpha', noAnswer, false],
    ['beta', noAnswer, false],
    ['lost', noAnswer, false],
  ])

  net.isOnline = true
  await client.call('feeds.refresh', {})
  const known = [
    ['alpha', null, false],
    ['beta', 'The website cannot find this feed.', true],
    ['lost', 'The website could not be found.', true],
  ]
  expect((await state()).toSorted()).toEqual(known)

  // A look at this one alone says nothing new.
  const { feeds } = await client.call('feeds.list', {})
  await client.call('feeds.refresh', { id: feeds.find(({ url }) => url === lost)?.id })
  expect((await state()).toSorted()).toEqual(known)

  // What has worked before is not given up at once, also not when the device was offline for long.
  net.isOnline = false
  pass(90 * 24 * 60)
  await client.call('feeds.refresh', {})
  expect((await state()).toSorted()[0]).toEqual(['alpha', noAnswer, false])
})

test('looks for news soon after the device was offline, however long that was', async () => {
  const net = { isOnline: true }
  const ai = fakeAi(() => '[]')
  const fetch: typeof ai.fetch = (url, init) =>
    net.isOnline ? ai.fetch(url, init) : Promise.reject(new TypeError('fetch failed'))
  const { client, engine, pass } = await setup(
    { [alpha]: rss('Alpha', [{ title: 'One' }]), [beta]: rss('Beta', [{ title: 'Two' }]) },
    { kind: 'phone', fetch },
    web(net),
  )
  await client.call('feeds.import', { opml: opml(alpha, beta) })
  await client.call('feeds.refresh', {})
  await client.call('ai.connect', {
    provider: 'custom',
    baseUrl: 'https://ai.example/v1',
    key: 'k',
  })
  net.isOnline = false
  for (let hour = 0; hour < 12; hour++) {
    pass(60)
    await engine.tick()
  }
  const trouble = async () => (await client.call('ai.state', {})).trouble
  expect(await trouble()).toContain('could not be reached')
  net.isOnline = true
  pass(1)
  // The page has to hear that they work again, although they bring nothing new.
  const changed: string[] = []
  engine.subscribe((event) => event.type === 'changed' && changed.push(...event.topics))
  await engine.tick()
  expect(changed).toContain('feeds')
  expect(await trouble()).toBeUndefined()
  expect((await client.call('feeds.list', {})).feeds.map(({ error }) => error)).toEqual([
    null,
    null,
  ])
})

test('brings the first articles soon after a first start without a network', async () => {
  const net = { isOnline: false }
  const pages = { [alpha]: rss('Alpha', [{ title: 'One' }]), [beta]: rss('Beta', []) }
  const { client, engine, pass } = await setup(pages, { kind: 'phone' }, web(net))
  await client.call('feeds.import', { opml: opml(alpha, beta) })
  await client.call('feeds.refresh', {})
  pass(1)
  await engine.tick()
  net.isOnline = true
  pass(1)
  await engine.tick()
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title }) => title)).toEqual(['One'])
})

test('visits all feeds of a person at once on a phone, and a part of them on a server', async () => {
  const urls = Array.from({ length: 50 }, (_, at) => `https://paper${at}.example/feed`)
  const pages = Object.fromEntries(urls.map((url) => [url, rss('Paper', [{ title: url }])]))
  for (const [kind, visits] of [
    ['phone', 50],
    ['server', 40],
  ] as const) {
    const { client, engine, requests, pass } = await setup(pages, { kind })
    await client.call('feeds.import', { opml: opml(...urls) })
    await client.call('feeds.refresh', {})
    pass(24 * 60)
    requests.length = 0
    await engine.tick()
    expect(requests.filter(({ url }) => url.endsWith('/feed'))).toHaveLength(visits)
  }
})

test('gives up on a feed when it is silent for a month while others work', () => {
  const day = 86_400_000
  const feed = { url: alpha, error: 'The website answered with error 500.', addedAt: start }
  const silent = { ...feed, failures: 9, fetchedAt: start }
  expect(isGone(silent, start + 31 * day)).toBe(true)
  expect(isGone(silent, start + 5 * day)).toBe(false)
  expect(isGone({ ...silent, failures: 2 }, start + 31 * day)).toBe(false)
  expect(isGone({ ...silent, url: 'http://nas.local/feed' }, start + 31 * day)).toBe(false)
  expect(isGone({ ...silent, error: null }, start + 31 * day)).toBe(false)
  const video = 'https://www.youtube.com/feeds/videos.xml?channel_id=UC123'
  const missing = { url: video, error: 'The website cannot find this feed.', fetchedAt: null }
  expect(isGone({ ...silent, ...missing, failures: 1 }, start)).toBe(false)
  expect(isGone({ ...silent, ...missing }, start)).toBe(true)
  expect(isGone({ ...silent, ...missing, url: alpha, failures: 1 }, start)).toBe(true)
  // In the middle of an answer, the apps and Node have other words for it.
  for (const problem of [
    'error sending request for url (https://a.example/)',
    'error decoding response body',
    new TypeError('terminated', { cause: { code: 'UND_ERR_SOCKET' } }),
  ])
    expect(explain(problem)).toBe('The website could not be reached.')
})

test('sets a feed aside and brings it back with everything that belongs to it', async () => {
  const { client, engine, pages, requests, pass } = await setup({
    [alpha]: rss('Alpha', [{ title: 'One' }, { title: 'Two' }]),
    [beta]: rss('Beta', [{ title: 'Three' }]),
  })
  const folder = await client.call('folders.add', { name: 'News' })
  const { id } = await client.call('feeds.add', { url: alpha, folderId: folder.id })
  await client.call('feeds.add', { url: beta })
  await client.call('feeds.update', { id, title: 'Mine', options: { fullText: true } })
  const { articles } = await client.call('articles.list', { feedId: id })
  const saved = articles.find(({ title }) => title === 'One')?.id ?? ''
  await client.call('articles.mark', { ids: [saved], bookmarked: true })
  await client.call('articles.note', { id: saved, text: 'Keep' })

  await client.call('feeds.setAside', { id })
  const list = await client.call('feeds.list', {})
  expect(list.feeds.map(({ title }) => title)).toEqual(['Beta'])
  expect(list.unread).toBe(1)
  expect(list.aside).toMatchObject([
    { id, title: 'Mine', folderId: folder.id, isAside: true, unread: 0 },
  ])
  expect((await client.call('articles.list', {})).articles.map(({ title }) => title)).toEqual([
    'Three',
  ])
  expect((await client.call('articles.list', { view: 'bookmarks' })).articles).toHaveLength(1)
  expect((await client.call('feeds.export', {})).opml).not.toContain(alpha)

  // Nobody asks it for anything, and nothing of it is thrown away.
  requests.length = 0
  pass(800 * 24 * 60)
  await client.call('feeds.refresh', {})
  await engine.prune()
  const asked = requests.map(({ url }) => new URL(url).hostname)
  expect([...new Set(asked)]).toEqual(['beta.example'])

  pages[alpha] = rss('Alpha', [{ title: 'Two' }, { title: 'Four', age: -799 * 24 }])
  await client.call('feeds.restore', { id })
  await client.call('feeds.refresh', { id })
  const back = await client.call('feeds.list', {})
  expect(back.aside).toEqual([])
  expect(back.feeds.find((feed) => feed.id === id)).toMatchObject({
    title: 'Mine',
    folderId: folder.id,
    isAside: false,
    options: { fullText: true },
  })
  const all = await client.call('articles.list', { feedId: id, view: 'all' })
  expect(all.articles.map(({ title }) => title).toSorted()).toEqual(['Four', 'One', 'Two'])
  expect((await client.call('articles.get', { id: saved })).noteText).toBe('Keep')
})

test('a feed that someone follows again starts like a new one', async () => {
  const items = Array.from({ length: 9 }, (_, index) => ({
    title: `Report ${index}`,
    age: 24 * 20,
  }))
  const { client, engine, pages, pass } = await setup({ [alpha]: rss('Alpha', items) })
  await client.call('rules.save', { kind: 'alert', name: 'Reports', spec: { terms: ['report'] } })
  const state = async () => {
    const [feed] = (await client.call('feeds.list', {})).feeds
    const { articles } = await client.call('articles.list', { view: 'all' })
    const alerts = await client.call('notices.list', {})
    return [feed?.error, feed?.unread, articles.length, alerts.length]
  }
  const { id } = await client.call('feeds.add', { url: alpha })
  const first = await state()
  expect(first).toEqual([null, 5, 9, 0])

  // It broke, and the clean-up took its articles away. Now it works again.
  const file = pages[alpha] ?? ''
  delete pages[alpha]
  await client.call('feeds.refresh', { id })
  await client.call('feeds.remove', { id })
  pass(3 * 24 * 60)
  await engine.prune()
  pages[alpha] = file
  await client.call('feeds.add', { url: alpha })
  expect(await state()).toEqual(first)
  await engine.tick()
  expect(await state()).toEqual(first)
})

test('knows a feed that moved by both addresses, and goes back when the new one is gone', async () => {
  const moved = 'https://moved.example/feed'
  let isMoved = true
  const web = { [moved]: rss('Alpha', [{ title: 'One' }]) }
  const { client, pages, pass } = await setup(web, {}, (url) =>
    url === alpha && isMoved ? redirected(moved, pages[moved], true) : undefined,
  )
  await client.call('feeds.import', { opml: opml(alpha) })
  await client.call('feeds.refresh', {})
  const file = await client.call('feeds.export', {})
  expect(file.opml).toContain(moved)
  expect(await client.call('feeds.import', file)).toEqual({ added: 0, skipped: 1 })
  expect(await client.call('feeds.add', { url: moved })).toMatchObject({ isNew: false })
  expect((await client.call('feeds.list', {})).feeds.map(({ url }) => url)).toEqual([alpha])

  delete pages[moved]
  isMoved = false
  pages[alpha] = rss('Alpha', [{ title: 'Two' }])
  pass(60)
  const check = async () => {
    await client.call('feeds.refresh', {})
    return (await client.call('feeds.list', {})).feeds[0]?.error
  }
  // It may only be away for a moment, and someone else may have the old address by now.
  for (let i = 0; i < 9; i++) expect(await check()).toBe('The website cannot find this feed.')
  expect((await client.call('feeds.export', {})).opml).toContain(moved)
  pass(3 * 24 * 60)
  expect(await check()).toBe(null)
  expect((await client.call('feeds.export', {})).opml).toContain(alpha)
})

test('another device finds a feed where it has moved, and stays with what works there', async () => {
  const moved = 'https://moved.example/feed'
  const pages: Record<string, string> = { [moved]: rss('Alpha', [{ title: 'One' }]) }
  const { client } = await setup(pages, {}, (url) =>
    url === alpha ? redirected(moved, pages[moved], true) : undefined,
  )
  await client.call('feeds.import', { opml: opml(alpha) })
  await client.call('feeds.refresh', {})
  const sent = await client.call('data.export', {})
  const read = async (own: string, movedTo: string | undefined, people = 0, days = 0) => {
    const device = await setup({ ...pages, [alpha]: own })
    device.pass(days * 24 * 60)
    for (let i = 0; i < people; i++)
      await createUser(device.engine.system, { name: `Person ${i}`, role: 'member' })
    const bring = async (movedTo: string | undefined) => {
      const data = { ...sent, feeds: sent.feeds.map((feed) => ({ ...feed, movedTo })) }
      await device.client.call('sync.exchange', { data })
      await device.client.call('feeds.refresh', {})
    }
    if (own) await bring(undefined)
    await bring(movedTo)
    const { articles } = await device.client.call('articles.list', {})
    return articles.map(({ title }) => title)
  }
  const [feed] = sent.feeds
  expect(await read('', feed?.movedTo)).toEqual(['One'])
  // The address of an old device may lead somewhere else by now.
  expect(await read(rss('Alpha', [{ title: 'Two' }]), feed?.movedTo)).toEqual(['Two'])
  expect(await read('', feed?.movedTo, 0, 40)).toEqual([])
  // Whoever follows the new address too would have all of it twice.
  const both = await setup(pages)
  await both.client.call('feeds.import', { opml: opml(moved) })
  await both.client.call('sync.exchange', { data: sent })
  await both.client.call('feeds.refresh', {})
  expect((await both.client.call('articles.list', {})).articles).toHaveLength(1)
  // Nobody leads others on the same server to another website, and no website of the web leads home.
  expect(await read('', feed?.movedTo, 2)).toEqual([])
  pages['http://192.168.0.1/feed'] = rss('Alpha', [{ title: 'One' }])
  expect(await read('', 'http://192.168.0.1/feed')).toEqual([])
})

test('a feed that never brought an article also waits for years', async () => {
  const { client, engine, pass } = await setup()
  await client.call('feeds.import', { opml: opml(alpha) })
  const [feed] = (await client.call('feeds.list', {})).feeds
  await client.call('feeds.setAside', { id: feed?.id ?? '' })
  // The file of the old reader does not bring it back.
  expect(await client.call('feeds.import', { opml: opml(alpha) })).toEqual({ added: 0, skipped: 1 })
  pass(800 * 24 * 60)
  await engine.prune()
  expect((await client.call('feeds.list', {})).aside).toHaveLength(1)
})

test('what one device sets aside, brings back or removes, the other one does too', async () => {
  const content = new Map<string, string>()
  const files = {
    read: async (_: string, path: string) => content.get(path),
    write: async (_: string, path: string, text: string) => void content.set(path, text),
    list: async () => [...content.keys()],
  }
  const pages = { [alpha]: rss('Alpha', [{ title: 'One' }]) }
  const laptop = await setup({ ...pages }, { files, kind: 'desktop' })
  const phone = await setup({ ...pages }, { files, kind: 'desktop' })
  const { id } = await laptop.client.call('feeds.add', { url: alpha })
  const sync = async () => {
    for (const { client, pass } of [laptop, phone, laptop]) {
      pass(1)
      await client.call('sync.now', {})
    }
    const lists = [laptop, phone].map(async ({ client }) => {
      const { feeds, aside } = await client.call('feeds.list', {})
      return [feeds.length, aside.length]
    })
    return Promise.all(lists)
  }
  for (const { client } of [laptop, phone])
    await client.call('sync.connect', { kind: 'folder', folder: 'sync' })
  await laptop.client.call('feeds.setAside', { id })
  expect(await sync()).toEqual([
    [0, 1],
    [0, 1],
  ])
  await phone.client.call('feeds.restore', { id })
  expect(await sync()).toEqual([
    [1, 0],
    [1, 0],
  ])
  // Both decide before they hear of each other. Then the feed is kept, and with it what was chosen for it.
  await phone.client.call('feeds.update', { id, options: { notify: false } })
  laptop.pass(5)
  await laptop.client.call('feeds.setAside', { id })
  phone.pass(10)
  await phone.client.call('feeds.remove', { id })
  expect(await sync()).toEqual([
    [0, 1],
    [0, 1],
  ])
  for (const { client } of [laptop, phone])
    expect((await client.call('feeds.list', {})).aside).toMatchObject([
      { options: { notify: false } },
    ])
  await phone.client.call('feeds.remove', { id })
  expect(await sync()).toEqual([
    [0, 0],
    [0, 0],
  ])
})

test('looks where a feed is now, and moves it there', async () => {
  const { client, pages } = await setup({ [alpha]: rss('Alpha', [{ title: 'One' }]) })
  const { id } = await client.call('feeds.add', { url: alpha })
  const [article] = (await client.call('articles.list', {})).articles
  await client.call('articles.mark', { ids: [article?.id ?? ''], bookmarked: true })

  // Someone else has the address now. The list of articles on their page is no feed.
  delete pages[alpha]
  pages['https://alpha.example/'] =
    '<h2><a href="/casino">Win a lot of money today</a></h2>'.repeat(9)
  await client.call('feeds.refresh', {})
  await client.call('feeds.setAside', { id })
  expect(await client.call('feeds.trace', { id })).toEqual({ works: false, feeds: [] })

  const moved = 'https://alpha.example/blog/feed'
  pages['https://alpha.example/'] =
    `<link rel="alternate" type="application/rss+xml" href="${moved}">`
  pages[moved] = rss('Alpha', [{ title: 'One' }, { title: 'New' }])
  const found = await client.call('feeds.trace', { id })
  expect(found).toMatchObject({ works: false, feeds: [{ url: moved, title: 'Alpha' }] })
  await client.call('feeds.restore', { id })
  await client.call('feeds.replace', { id, url: moved })
  const list = await client.call('feeds.list', {})
  expect([list.feeds.map(({ url }) => url), list.aside]).toEqual([[moved], []])
  const saved = await client.call('articles.list', { view: 'bookmarks' })
  expect(saved.articles.map(({ title, feedId }) => [title, feedId])).toEqual([
    ['One', list.feeds[0]?.id],
  ])

  pages[alpha] = rss('Alpha', [{ title: 'One' }])
  await client.call('feeds.setAside', { id })
  expect(await client.call('feeds.trace', { id })).toEqual({ works: true, feeds: [] })
})

test('moving a feed loses no bookmark and no note, also when it was interrupted or followed there before', async () => {
  const moved = 'https://alpha.example/blog/feed'
  const db = openNodeDb(':memory:')
  let writesLeft = Infinity
  const write = (run: () => Promise<void>) =>
    --writesLeft < 0 ? Promise.reject(new Error('The app was closed.')) : run()
  const news = rss('Alpha', [{ title: 'One' }, { title: 'Two' }])
  const { client } = await setup({ [alpha]: news, [moved]: news }, {}, undefined, {
    ...db,
    run: (sql, params) => write(() => db.run(sql, params)),
    batch: (statements) => write(() => db.batch(statements)),
  })
  const keep = async (feedId: string, title: string, text: string) => {
    const { articles } = await client.call('articles.list', { feedId })
    const id = articles.find((article) => article.title === title)?.id ?? ''
    await client.call('articles.mark', { ids: [id], bookmarked: true })
    await client.call('articles.note', { id, text })
  }
  const before = await client.call('feeds.add', { url: moved })
  await keep(before.id, 'One', 'First')
  await client.call('feeds.remove', { id: before.id })
  const { id } = await client.call('feeds.add', { url: alpha })
  await keep(id, 'One', 'Second')
  await keep(id, 'Two', 'Third')

  const feeds = async () => (await client.call('feeds.list', {})).feeds.map(({ url }) => url)
  let tries = 0
  while ((await feeds()).includes(alpha)) {
    writesLeft = tries++
    await client.call('feeds.replace', { id, url: moved }).catch(({ message }) => {
      expect(message).toBe('The app was closed.')
    })
    writesLeft = Infinity
    const { articles } = await client.call('articles.list', { view: 'bookmarks' })
    expect([...new Set(articles.map(({ title }) => title))].sort()).toEqual(['One', 'Two'])
  }
  expect(tries).toBeGreaterThan(2)
  expect(await feeds()).toEqual([moved])
  const { articles } = await client.call('articles.list', { view: 'bookmarks' })
  const notes = articles.map(async ({ id }) => (await client.call('articles.get', { id })).noteText)
  expect((await Promise.all(notes)).sort()).toEqual(['First\n\nSecond', 'Third'])
  // Someone who follows both on purpose is asked to decide.
  const { id: again } = await client.call('feeds.add', { url: alpha })
  await expect(client.call('feeds.replace', { id: again, url: moved })).rejects.toThrow('already')
})

test('articles that all lead to the same page keep a bookmark each when their feed moves', async () => {
  const moved = 'https://alpha.example/blog/feed'
  const page = (name: string) =>
    rss('Alpha', [
      { title: 'One', guid: `${name} 1` },
      { title: 'Two', guid: `${name} 2` },
    ]).replace(/<link>[^<]*/g, '<link>https://alpha.example/')
  const { client } = await setup({ [alpha]: page('old'), [moved]: page('new') })
  const { id } = await client.call('feeds.add', { url: alpha })
  const { articles } = await client.call('articles.list', {})
  await client.call('articles.mark', { ids: articles.map(({ id }) => id), bookmarked: true })
  await client.call('feeds.replace', { id, url: moved })
  const saved = await client.call('articles.list', { view: 'bookmarks' })
  expect(saved.articles.map(({ title }) => title).sort()).toEqual(['One', 'Two'])
})

test('brings back no feed that only someone else on the server ever followed', async () => {
  const { engine } = await setup({ [alpha]: rss('Alpha', [{ title: 'One' }]) })
  const [ada, ben] = await Promise.all(
    ['Ada', 'Ben'].map(async (name) =>
      engine.client(await createUser(engine.system, { name, role: 'member' }), 'member'),
    ),
  )
  const { id } = (await ada?.call('feeds.add', { url: alpha })) ?? { id: '' }
  await expect(ben?.call('feeds.restore', { id })).rejects.toThrow(/not followed this feed before/)
  expect((await ben?.call('feeds.list', {}))?.feeds).toEqual([])
  await ada?.call('feeds.remove', { id })
  await ada?.call('feeds.restore', { id })
  expect((await ada?.call('feeds.list', {}))?.feeds).toHaveLength(1)
})
