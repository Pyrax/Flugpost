import { expect, test } from 'vitest'
import { hubOf } from '../src/feed/hub.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { askedToWait, cachedFor, pauseAfter, rhythmOf, type Visited } from '../src/rhythm.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { rss, setup, start } from './setup.ts'

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour
const now = start
const every = (gap: number, count = 20) =>
  Array.from({ length: count }, (_, index) => now - gap / 2 - index * gap)

test('looks most often where most articles come, and when they usually come', () => {
  const [busy, normal, quiet, silent] = [10 * minute, 3 * hour, 50 * hour, 1450 * hour].map((gap) =>
    rhythmOf(every(gap), now),
  ) as [number, number, number, number]
  expect(busy).toBeLessThan(5)
  expect(normal).toBeGreaterThan(busy)
  expect(normal).toBeLessThan(20)
  expect(quiet).toBeGreaterThan(30)
  expect(quiet).toBeLessThan(120)
  expect(silent).toBeGreaterThan(180)
  expect(rhythmOf([], now)).toBe(12 * 60)

  // Every day at noon.
  const daily = Array.from({ length: 20 }, (_, index) => now - (index + 1) * day)
  expect(rhythmOf(daily, now) * 3).toBeLessThan(rhythmOf(daily, now + 8 * hour))
  // Twenty at once are no reason to come back soon.
  const batch = Array.from({ length: 20 }, (_, index) => now - 5.5 * day - index * 1000)
  expect(rhythmOf(batch, now)).toBeGreaterThan(50)
  // But a stream that never pauses is one.
  expect(rhythmOf(every(4 * minute), now)).toBeLessThan(5)
  // Whoever stopped long ago is only asked now and then.
  const ended = every(day).map((time) => time - 60 * day)
  expect(rhythmOf(ended, now)).toBeGreaterThan(5 * 60)
})

const visited = (change: Partial<Visited> = {}): Visited => ({
  times: every(10 * minute),
  now,
  wish: 0,
  isServer: true,
  isMail: false,
  isLight: true,
  rest: 0,
  hearing: { hub_until: null, told_at: null, found_at: null },
  ...change,
})
const minutes = (change?: Partial<Visited>) => Math.round(pauseAfter(visited(change)) / minute)

test('spares phones, websites that send everything each time and people who want less', () => {
  expect(minutes()).toBe(5)
  expect(minutes({ isLight: false })).toBe(15)
  expect(minutes({ isServer: false })).toBe(30)
  expect(minutes({ wish: 60 })).toBe(60)
  expect(minutes({ rest: 90 })).toBe(90)
  expect(minutes({ isMail: true, isLight: false, times: [] })).toBe(5)
})

test('trusts a hub only as long as it tells the news', () => {
  const hub_until = now + 5 * day
  const after = (told: number | null, found: number | null) =>
    minutes({
      hearing: {
        hub_until,
        told_at: told === null ? null : now - told * minute,
        found_at: found === null ? null : now - found * minute,
      },
    })
  // It has promised to tell, and nothing more.
  expect(after(null, 1)).toBe(5)
  // It told, and the website still shows the old copy: another look after 1, 2, 4 and 8 minutes.
  expect([0, 1, 2, 4, 8].map((told) => after(told, null))).toEqual([1, 1, 2, 4, 8])
  // The visit brought what it told. Another article may have come in the meantime, so one more soon.
  expect(after(0, 0)).toBe(5)
  expect(after(5, 5)).toBe(60)
  // The regular visit was a little faster than the hub.
  expect(after(3, 5)).toBe(60)
  expect(after(300, 299)).toBe(60)
  // A visit found something that it had not told.
  expect(after(300, 0)).toBe(5)
  // The clock was ahead when it told something. That is no reason to visit it every minute.
  expect(after(-600, 5)).toBe(60)
  expect(
    minutes({ hearing: { hub_until: now - 1, told_at: now - hour, found_at: now - hour } }),
  ).toBe(5)
})

test('reads how long a website wants to be left alone', () => {
  const cached = (headers: Record<string, string>) => cachedFor(new Headers(headers))
  expect(cached({ 'cache-control': 'public, max-age=900' })).toBe(15)
  expect(cached({ 'cache-control': 'max-age=900', age: '600' })).toBe(5)
  expect(cached({ 'cache-control': 's-maxage=900' })).toBe(0)
  expect(cached({ 'cache-control': 'max-age=604800s' })).toBe(60)
  expect(cached({ 'cache-control': 'no-cache', expires: 'Thu, 24 Dec 2026 21:50:00 GMT' })).toBe(0)
  const date = 'Thu, 24 Dec 2026 21:20:00 GMT'
  expect(cached({ expires: 'Thu, 24 Dec 2026 21:50:00 GMT', date })).toBe(30)
  expect(cached({ expires: '0', date })).toBe(0)
  expect(cached({})).toBe(0)
  const wait = (value: string) => askedToWait(new Headers({ 'retry-after': value }), now)
  expect(wait('120')).toBe(2 * minute)
  expect(wait(new Date(now + hour).toUTCString())).toBe(hour)
  expect([wait('soon'), wait('-5'), wait('99999999')]).toEqual([0, 0, day])
})

test('finds the hub of a feed in its file, beside it and at YouTube', () => {
  const address = 'https://site.example/feed'
  const hub = '<atom:link rel="hub" href="http://hub.example/"/>'
  const self = '<atom:link rel="self" href="http://site.example/feed/"/>'
  const links = (extra: string) =>
    parseFeed(
      rss('Site', [{ title: 'One' }], extra).replace(
        '<rss ',
        '<rss xmlns:atom="http://www.w3.org/2005/Atom" ',
      ),
      address,
    ).links
  expect(hubOf(address, null, links(hub + self))).toEqual({
    url: 'https://hub.example/',
    topic: 'http://site.example/feed/',
  })
  expect(hubOf(address, null, links(self))).toBeUndefined()
  expect(
    hubOf(
      address,
      '<https://other.example/hub>; rel="hub", </>; rel=home, <https://site.example/x>; rel="alternate self"',
      links(hub + self),
    ),
  ).toEqual({ url: 'https://other.example/hub', topic: 'https://site.example/x' })
  const atom = `<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><link rel="hub" href="/hub"/></feed>`
  expect(hubOf(address, null, parseFeed(atom, address).links)).toEqual({
    url: 'https://site.example/hub',
    topic: address,
  })
  const json = `{"version":"https://jsonfeed.org/version/1.1","title":"J","feed_url":"https://site.example/j","hubs":[{"type":"WebSub","url":"https://hub.example/j"}],"items":[]}`
  expect(hubOf(address, null, parseFeed(json, address).links)).toEqual({
    url: 'https://hub.example/j',
    topic: 'https://site.example/j',
  })
  for (const bad of [
    'http://192.168.1.1/',
    'http://localhost/',
    'ftp://hub.example',
    'javascript:1',
  ])
    expect(hubOf(address, `<${bad}>; rel=hub`)).toBeUndefined()
  // Nobody on the internet needs to know the address of a feed at home.
  expect(hubOf('http://192.168.1.20/feed?token=1', '<https://hub.example/>; rel=hub')).toBe(
    undefined,
  )
  expect(hubOf('https://www.youtube.com/feeds/videos.xml?channel_id=UC1_a-b', null)?.topic).toBe(
    'https://www.youtube.com/xml/feeds/videos.xml?channel_id=UC1_a-b',
  )
})

const feedAt = (name: string) => `https://${name}.example/feed`

test('leaves a whole website alone when it asks for that, also when someone wants news now', async () => {
  let isTired = false
  let wait = '7200'
  const service = (url: string) =>
    isTired && url.startsWith('https://tired.example/')
      ? Promise.resolve({
          ok: false,
          status: 429,
          url,
          text: '',
          headers: new Headers({ 'Retry-After': wait }),
        })
      : undefined
  const pages = Object.fromEntries(
    [...Array(9).keys()].map((n) => [
      `https://tired.example/${n}`,
      rss(`T${n}`, [{ title: `${n}` }]),
    ]),
  )
  const db = openNodeDb(':memory:')
  const { client, engine, requests, pass } = await setup(
    { ...pages, [feedAt('other')]: rss('Other', [{ title: 'O' }]) },
    {},
    service,
    db,
  )
  for (const url of [...Object.keys(pages), feedAt('other')])
    await client.call('feeds.add', { url })
  isTired = true
  pass(24 * 60)
  requests.length = 0
  await engine.tick()
  const asked = () => requests.filter(({ url }) => pages[url]).length
  // Those that were on their way already cannot be called back.
  expect(asked()).toBeLessThanOrEqual(6)
  expect(requests.some(({ url }) => url === feedAt('other'))).toBe(true)
  const plans = await db.all<{ at: number }>(
    "SELECT next_fetch_at AS at FROM feeds WHERE url LIKE 'https://tired%'",
  )
  for (const { at } of plans) expect(at).toBeGreaterThanOrEqual(start + 26 * hour)
  requests.length = 0
  pass(100)
  await engine.tick()
  await client.call('feeds.refresh', {})
  expect(asked()).toBe(0)

  // Also when it wants a whole day.
  wait = '86400'
  pass(60)
  await engine.tick()
  requests.length = 0
  for (let round = 0; round < 10; round++) {
    pass(1)
    await engine.tick()
  }
  expect(asked()).toBe(0)
  isTired = false
  pass(25 * 60)
  await engine.tick()
  expect(asked()).toBe(9)
})

test('lets nobody break the rest of a website: no slower visit, no other error, no person', async () => {
  const names = Array.from({ length: 12 }, (_, index) => `https://tired.example/${index}`)
  const pages = Object.fromEntries(names.map((url) => [url, rss(url, [{ title: url }])]))
  const statuses: Record<string, number> = {}
  const db = openNodeDb(':memory:')
  const { client, engine, requests, pass } = await setup(
    pages,
    {},
    (url) => {
      const status = statuses[url]
      if (!status) return undefined
      const headers = new Headers(status === 429 ? { 'Retry-After': '7200' } : {})
      return Promise.resolve({ ok: false, status, url, text: '', headers })
    },
    db,
  )
  for (const url of names) await client.call('feeds.add', { url })
  // Some have failed before, some fail now, one hears that it is too much, and the others still get an answer.
  await db.run("UPDATE feeds SET error = 'It answered with 503.' WHERE rowid > 8")
  await db.run('UPDATE feeds SET next_fetch_at = ? + rowid', [start])
  for (const [index, status] of [0, 429, 500, 0, 500].entries())
    if (status) statuses[names[index] as string] = status
  pass(24 * 60)
  await engine.tick()
  for (const url of names) statuses[url] = 429
  requests.length = 0
  for (let minutes = 0; minutes < 110; minutes += 10) {
    pass(10)
    await client.call('feeds.refresh', {})
    await engine.tick()
  }
  expect(requests.filter(({ url }) => pages[url])).toEqual([])
})

test('follows the wish of a website, but not for a whole day when it has a cheap answer', async () => {
  const slow = (minutes: number) => rss('Slow', [{ title: 'One' }], `<ttl>${minutes}</ttl>`)
  const pages = { [feedAt('a')]: slow(600), [feedAt('b')]: slow(600) }
  const isLight = (url: string) => url === feedAt('b')
  const db = openNodeDb(':memory:')
  const { client, engine, pass } = await setup(
    pages,
    { kind: 'server' },
    (url, options) =>
      isLight(url) && options?.headers?.['If-None-Match']
        ? Promise.resolve({ ok: false, status: 304, url, text: '', headers: new Headers() })
        : undefined,
    db,
  )
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  await db.run('UPDATE feeds SET etag = 1 WHERE url = ?', [feedAt('b')])
  pass(601)
  await engine.tick()
  const pauses = await db.all<{ pause: number }>(
    'SELECT (next_fetch_at - fetched_at) / 60000 AS pause FROM feeds ORDER BY url',
  )
  expect(pauses.map(({ pause }) => pause)).toEqual([600, 60])
})

test('shares the visits fairly when there are more feeds than the host can visit', async () => {
  const names = Array.from({ length: 12 }, (_, index) => `f${index}`)
  const pages = Object.fromEntries(
    names.map((name) => [feedAt(name), rss(name, [{ title: name }])]),
  )
  const db = openNodeDb(':memory:')
  const { client, engine, requests, pass } = await setup(pages, { visitsAtOnce: 1 }, undefined, db)
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  // The first wanted to be visited after 10 minutes and all others after 100. An hour later than that is much for it.
  await db.run('UPDATE feeds SET fetched_at = ?, next_fetch_at = ?', [start, start + 100 * minute])
  await db.run('UPDATE feeds SET next_fetch_at = ? WHERE url = ?', [
    start + 110 * minute,
    feedAt('f0'),
  ])
  await db.run('UPDATE feeds SET fetched_at = ? WHERE url = ?', [
    start + 100 * minute,
    feedAt('f0'),
  ])
  pass(160)
  requests.length = 0
  await engine.tick()
  expect(requests[0]?.url).toBe(feedAt('f0'))

  // Someone wants news of all of them: the one that waits the longest is first.
  await db.run('UPDATE feeds SET fetched_at = ? WHERE url = ?', [start - hour, feedAt('f7')])
  pass(5)
  requests.length = 0
  await client.call('feeds.refresh', {})
  expect(requests[0]?.url).toBe(feedAt('f7'))

  // A website that was down for a week waits no longer than the others.
  const time = start + 165 * minute
  await db.run('UPDATE feeds SET fetched_at = ?, next_fetch_at = ?', [
    time - 25 * minute,
    time - 5 * minute,
  ])
  await db.run('UPDATE feeds SET fetched_at = ?, next_fetch_at = ? WHERE url = ?', [
    time - 8 * day,
    time - 7 * hour,
    feedAt('f3'),
  ])
  requests.length = 0
  await engine.tick()
  expect(requests[0]?.url).toBe(feedAt('f3'))
  // One that a hub told something about comes before all of them.
  await db.run('UPDATE feeds SET told_at = ?, next_fetch_at = ? WHERE url = ?', [
    time,
    time,
    feedAt('f5'),
  ])
  requests.length = 0
  await engine.tick()
  expect(requests[0]?.url).toBe(feedAt('f5'))
})

test('asks a hub only at the second visit where requests are counted', async () => {
  const asked: string[] = []
  const askHub = async (_: string, { url }: { url: string }) => void asked.push(url)
  const page = `<feed xmlns="http://www.w3.org/2005/Atom"><title>A</title><link rel="hub" href="https://hub.example/"/></feed>`
  for (const visitsAtOnce of [undefined, 15]) {
    const { client, engine, pass } = await setup(
      { [feedAt('a')]: page },
      { askHub, ...(visitsAtOnce && { visitsAtOnce }) },
    )
    asked.length = 0
    await client.call('feeds.add', { url: feedAt('a') })
    await new Promise((resolve) => setTimeout(resolve, 10))
    expect(asked).toHaveLength(visitsAtOnce ? 0 : 1)
    pass(24 * 60)
    await engine.tick()
    if (visitsAtOnce) expect(asked).toEqual(['https://hub.example/'])
  }
})
