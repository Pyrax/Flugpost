import { expect, test, vi } from 'vitest'
import { pairPrefix } from '../src/accounts.ts'
import { writeCarefully } from '../src/careful.ts'
import { UserError } from '../src/context.ts'
import { isWebPage, signInFirst } from '../src/online.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { fakePost, password } from './post.ts'
import { rss, setup, start } from './setup.ts'

const day = 24 * 60
const site = (name: string) => `https://${name}.example/feed`

test('an hour without a network does not keep the news away afterwards', async () => {
  let isOffline = false
  const pages = {
    [site('alpha')]: rss('Alpha', [{ title: 'One' }]),
    [site('beta')]: rss('Beta', [{ title: 'Two' }]),
  }
  const { client, engine, pass, requests } = await setup(pages, {}, () => {
    if (isOffline) throw new Error('ENOTFOUND')
    return undefined
  })
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  const failures = async () =>
    (await engine.system.db.all<{ failures: number }>('SELECT failures FROM feeds')).map(
      (feed) => feed.failures,
    )
  // The icons come a moment later.
  await new Promise((done) => setTimeout(done))
  isOffline = true
  for (let look = 0; look < 12; look++) {
    pass(30)
    await engine.tick()
  }
  expect(await failures()).toEqual([0, 0])
  isOffline = false
  pages[site('alpha')] = rss('Alpha', [{ title: 'After the flight' }])
  pass(6)
  await engine.tick()
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title }) => title)).toContain('After the flight')

  // Whoever looks for news before the next round gets them, and then the feeds wait as usual.
  isOffline = true
  pass(day)
  await engine.tick()
  isOffline = false
  await client.call('feeds.refresh', {})
  pass(3)
  requests.length = 0
  await engine.tick()
  expect(requests.length).toBeLessThan(2)
})

/** Feeds of so many websites. `net` says which of them give no answer. */
async function follow(
  count: number,
  net: { isSilent: (host: string) => boolean; isFrozen?: (isGlance: boolean) => boolean },
) {
  const names = Array.from({ length: count }, (_, index) => `paper${index}`)
  const pages = Object.fromEntries(
    names.map((name) => [site(name), rss(name, [{ title: `News of ${name}` }])]),
  )
  const app = await setup(pages, {}, (url, options) => {
    if (net.isFrozen?.(options?.method === 'HEAD')) return new Promise(() => {})
    if (net.isSilent(new URL(url).host)) throw new Error('ENOTFOUND')
    return undefined
  })
  const states = () =>
    app.engine.system.db.all<{ failures: number; error: string | null; wait: number }>(
      'SELECT failures, error, (next_fetch_at - ?) / 60000.0 AS wait FROM feeds ORDER BY url',
      [app.engine.system.now()],
    )
  /** Works for so many minutes, once in each. */
  const wait = async (minutes: number) => {
    for (let minute = 0; minute < minutes; minute++) {
      app.pass(1)
      await app.engine.tick()
    }
  }
  return { ...app, names, states, wait }
}

test('a few feeds that are due at different times are forgiven too', async () => {
  let isOffline = false
  const { client, names, states, wait } = await follow(3, { isSilent: () => isOffline })
  for (const name of names) {
    await client.call('feeds.add', { url: site(name) })
    await wait(3)
  }
  isOffline = true
  await wait(6 * 60)
  for (const { failures, wait } of await states()) {
    expect(failures).toBe(0)
    expect(wait).toBeLessThanOrEqual(5)
  }
})

test('a website is not to blame when Android cuts off an app that was left', async () => {
  let isAway = true
  const alpha = site('alpha')
  const pages = { [alpha]: rss('Alpha', [{ title: 'One' }]) }
  const { client, engine, pass } = await setup(pages, { wasAway: async () => isAway }, () => {
    if (isAway) throw new Error('ENOTFOUND')
    return undefined
  })
  isAway = false
  await client.call('feeds.add', { url: alpha })
  isAway = true
  pass(60)
  pages[alpha] = rss('Alpha', [{ title: 'Two' }])
  await engine.tick()
  const [feed] = await engine.system.db.all('SELECT failures, error FROM feeds')
  expect(feed).toEqual({ failures: 0, error: null })
  isAway = false
  await engine.tick()
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title }) => title)).toContain('Two')
})

test('websites that are gone are not asked all the time', async () => {
  const isGone = (host: string) => /^paper[01]\./.test(host)
  let isLater = false
  const { client, names, states, wait, requests } = await follow(5, {
    isSilent: (host) => isLater && isGone(host),
  })
  for (const name of names) await client.call('feeds.add', { url: site(name) })
  isLater = true
  requests.length = 0
  await wait(day)
  const asked = requests.filter(({ url }) => isGone(new URL(url).host)).length
  expect(asked).toBeLessThan(20)
  const [first, second, third] = await states()
  expect([first?.failures, second?.failures]).toEqual([6, 6])
  expect(third?.failures).toBe(0)
  // Takes two seconds alone, but much longer while a busy machine does other work too.
}, 20_000)

test('a network that ends in the middle of a round breaks no feed', async () => {
  let left = Number.POSITIVE_INFINITY
  const { client, names, states, wait } = await follow(40, { isSilent: () => left-- <= 0 })
  const urls = names.map((name) => `<outline text="${name}" xmlUrl="${site(name)}"/>`)
  await client.call('feeds.import', {
    opml: `<opml version="2.0"><body>${urls.join('')}</body></opml>`,
  })
  left = 12
  await client.call('feeds.refresh', {})
  const errors = (await states()).filter(({ error }) => error)
  expect(errors.length).toBeGreaterThan(20)
  expect(errors.every(({ error }) => error === 'The website could not be reached.')).toBe(true)
  const { feeds } = await client.call('feeds.list', {})
  expect(feeds.filter(({ isGone }) => isGone)).toEqual([])
  left = Number.POSITIVE_INFINITY
  await wait(6)
  expect((await states()).filter(({ error }) => error)).toEqual([])
})

test('nobody waits for each of many websites when the network is gone', async () => {
  let isOffline = false
  const { client, engine, names, pass, requests, states, wait } = await follow(40, {
    isSilent: () => isOffline,
  })
  for (const name of names) await client.call('feeds.add', { url: site(name) })
  pass(60)
  isOffline = true
  requests.length = 0
  await client.call('feeds.refresh', {})
  expect(requests.length).toBeLessThan(20)
  const { feeds } = await client.call('feeds.list', {})
  expect(feeds.filter(({ error }) => error).length).toBe(40)
  isOffline = false
  await engine.tick()
  await wait(1)
  expect((await states()).filter(({ error, failures }) => error || failures)).toEqual([])
})

test('says that the device is offline when that is why nothing comes', async () => {
  let isSilent = (_: string) => false
  const { client, names, pass, requests } = await follow(5, { isSilent: (host) => isSilent(host) })
  for (const name of names) await client.call('feeds.add', { url: site(name) })
  const { feeds } = await client.call('feeds.list', {})
  const pull = async (id?: string) => (await client.call('feeds.refresh', { id })).trouble
  pass(60)
  expect(await pull()).toBeNull()

  // One website is gone, and then all feeds of one website.
  isSilent = (host) => host === 'paper0.example'
  pass(60)
  expect(await pull()).toBeNull()
  expect(await pull(feeds[0]?.id)).toBeNull()

  // Those that were visited a moment ago are not asked again, so nobody can say it.
  isSilent = () => false
  await pull()
  requests.length = 0
  expect(await pull()).toBeUndefined()
  expect(requests).toEqual([])

  isSilent = () => true
  pass(60)
  expect(await pull(feeds[1]?.id)).toMatch(/^Your server has no connection/)
  // Also after some days, when nobody knows any more which website worked lately.
  pass(4 * day)
  expect(await pull()).toMatch(/^Your server has no connection/)
})

test('one website with several feeds is gone, and not the network', async () => {
  const urls = ['news.paper.example', 'blog.paper.example'].map((host) => `https://${host}/feed`)
  let isGone = false
  const { client, pass } = await setup(
    Object.fromEntries(urls.map((url) => [url, rss('Paper', [{ title: 'One' }])])),
    { kind: 'phone' },
    () => {
      if (isGone) throw new Error('ENOTFOUND')
      return undefined
    },
  )
  for (const url of urls) await client.call('feeds.add', { url })
  isGone = true
  pass(60)
  const { broken, trouble } = await client.call('feeds.refresh', {})
  expect(broken).toHaveLength(2)
  expect(trouble).toBeUndefined()
})

test('nobody waits for the last website to hear that the network is dead', async () => {
  let isDead = false
  let isSlow = false
  const names = Array.from({ length: 20 }, (_, index) => `paper${index}`)
  const pages = Object.fromEntries(names.map((name) => [site(name), rss(name, [{ title: name }])]))
  const { client, engine, pass } = await setup(pages, { kind: 'phone' }, (url, options) => {
    if (!isDead && !isSlow) return undefined
    const text = pages[url] ?? ''
    const answer = { ok: true, status: 200, url, text, headers: new Headers() }
    return new Promise((resolve, reject) => {
      if (isDead) setTimeout(reject, options?.timeout ?? 20_000, new Error('timed out'))
      else setTimeout(resolve, 5000, answer)
    })
  })
  for (const name of names) await client.call('feeds.add', { url: site(name) })
  vi.useFakeTimers({ toFake: ['setTimeout'] })
  /** What comes of it, and after how many seconds. */
  const pull = async (minutes = 60) => {
    pass(minutes)
    let answer: { trouble?: string | null; broken: unknown[] } | undefined
    let seconds = 0
    void client.call('feeds.refresh', {}).then((next) => {
      answer = next
    })
    for (; !answer && seconds < 200; seconds++) await vi.advanceTimersByTimeAsync(1000)
    return { ...answer, seconds }
  }
  isDead = true
  const dead = await pull()
  expect(dead.trouble).toMatch(/^This device is offline/)
  expect(dead.seconds).toBeLessThan(11)

  // Whoever has another network by then does not wait for what still hangs in the old one, and no website is blamed.
  isDead = false
  const back = await pull(3)
  expect(back).toMatchObject({ trouble: null, broken: [] })
  expect(back.seconds).toBeLessThan(3)
  await vi.advanceTimersByTimeAsync(120_000)
  const sql = 'SELECT url FROM feeds WHERE error IS NOT NULL OR failures > 0'
  expect(await engine.system.db.all(sql)).toEqual([])

  // A slow network is one too.
  isSlow = true
  expect(await pull()).toMatchObject({ trouble: null, broken: [] })
  vi.useRealTimers()
})

test('someone who has to sign in to the network first hears that, also when no website answers', async () => {
  let hotel: 'page' | 'address' | undefined
  let clock = false
  const names = ['alpha', 'beta', 'gamma']
  const pages = Object.fromEntries(names.map((name) => [site(name), rss(name, [{ title: name }])]))
  const { client, pass } = await setup(pages, { kind: 'phone' }, (url) => {
    if (clock) throw new Error('error sending request: invalid peer certificate: Expired')
    if (!hotel) return undefined
    // No network can put its page in the place of an encrypted website.
    if (url.startsWith('https:')) throw new Error('error sending request')
    if (hotel === 'address')
      throw new UserError('This website leads to an address on your own network.')
    const headers = new Headers({ 'Content-Type': 'text/html' })
    const text = '<!doctype html><title>Welcome to our hotel</title>'
    return Promise.resolve({ ok: true, status: 200, url: 'https://hotel.example/', text, headers })
  })
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  const pull = async () => {
    pass(60)
    return (await client.call('feeds.refresh', {})).trouble
  }
  for (hotel of ['page', 'address'] as const) expect(await pull()).toBe(signInFirst)
  // With a wrong clock, no website is trusted. What is wrong stands at each feed.
  hotel = undefined
  clock = true
  expect(await pull()).toBeUndefined()
})

test('tells what is in a file from another app, and follows nothing by that', async () => {
  const { client, pages } = await setup()
  const opml = `<opml version="2.0"><body><outline text="News">
    <outline text="A" xmlUrl="https://a.example/feed"/><outline text="B" xmlUrl="https://b.example/feed"/></outline>
    <outline text="Empty"/><outline text="news"><outline text="C" xmlUrl="https://c.example/feed"/></outline>
    <outline text="A" xmlUrl="https://a.example/feed"/></body></opml>`
  expect(await client.call('feeds.count', { opml })).toEqual({ feeds: 3, folders: 1 })
  expect((await client.call('feeds.list', {})).feeds).toEqual([])
  expect(await client.call('feeds.import', { opml })).toEqual({ added: 3, skipped: 0 })
  expect((await client.call('feeds.list', {})).folders).toHaveLength(1)

  // The file of a feed, which knows where it comes from.
  const from = (self: string) =>
    rss('Delta', [{ title: 'One' }], `<atom:link rel="self" href="${self}"/>`)
  const url = 'https://delta.example/feed'
  pages[url] = from(url)
  expect(await client.call('feeds.count', { opml: from(url) })).toEqual({ feeds: 1, folders: 0 })
  await client.call('feeds.import', { opml: from(url) })
  await client.call('feeds.refresh', {})
  const { feeds } = await client.call('feeds.list', {})
  expect(feeds.find((feed) => feed.url === url)?.title).toBe('Delta')

  // "/feed.xml" is no website of that name.
  const nowhere = [rss('Delta', []), from('/feed.xml'), from('feed.xml')]
  const wrong = ['', 'Dear Ada', '<html></html>', opml.slice(0, 150), ...nowhere]
  for (const text of wrong)
    await expect(client.call('feeds.count', { opml: text })).rejects.toThrow('no list of feeds')
  const large = client.call('feeds.count', { opml: ' '.repeat(5_000_001) })
  await expect(large).rejects.toThrow('This file is too large for a list of feeds.')
})

test('the page of a hotel takes the place of no feed and no article', async () => {
  const links = (names: string[]) =>
    names.map((name, index) => `<h2><a href="/pages/${index}">${name}</a></h2>`).join('')
  const hotel = `<!DOCTYPE html><title>Hotel | Login</title>
    ${links(['General terms of use', 'How we use your data', 'Prices for faster access'])}
    <article>${'<p>Whoever uses this network agrees to all of the terms of our hotel.</p>'.repeat(20)}</article>`
  const news = `<title>List</title>${links(['The first article', 'The second article', 'The third article'])}`
  let isHotel = false
  const list = 'https://list.example/news'
  const urls = [site('alpha'), site('beta')]
  const pages = {
    [site('alpha')]: rss('Alpha', [{ title: 'Long story', text: '<p>It begins here.</p>' }]),
    [site('beta')]: rss('Beta', [{ title: 'Two' }]),
    [`${list}#follow-page`]: news,
    [list]: news,
    'https://site.example/Long%20story': `<html><head><title>Long story</title></head><body><article>${'<p>It begins here, and goes on for many more words than the feed had.</p>'.repeat(20)}</article></body></html>`,
  }
  const { client, engine, pass } = await setup(pages, {}, (url) => {
    const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8' })
    return isHotel
      ? Promise.resolve({ ok: true, status: 200, url, text: hotel, headers })
      : undefined
  })
  for (const url of [...urls, list]) await client.call('feeds.add', { url })
  const { articles } = await client.call('articles.list', {})
  const id = articles.find(({ title }) => title === 'Long story')?.id ?? ''
  isHotel = true
  for (let look = 0; look < 6; look++) {
    pass(60)
    await engine.tick()
  }
  const feeds = async () => (await client.call('feeds.list', {})).feeds
  expect((await feeds()).map(({ title }) => title)).toEqual(['Alpha', 'Beta', 'List'])
  expect(await engine.system.db.all('SELECT sum(failures) AS sum FROM feeds')).toEqual([{ sum: 0 }])
  await expect(client.call('articles.loadFull', { id })).rejects.toThrow('sign in first')
  await expect(client.call('feeds.add', { url: 'gamma.example' })).rejects.toThrow('sign in first')

  isHotel = false
  pages[site('beta')] = rss('Beta', [{ title: 'After the hotel' }])
  pass(1)
  await engine.tick()
  expect((await feeds()).filter(({ error }) => error)).toEqual([])
  const now = await client.call('articles.list', {})
  expect(now.articles.map(({ title }) => title)).toContain('After the hotel')
  expect((await client.call('articles.loadFull', { id })).full).toBe(true)
})

test('Open RSS, which has a page for whoever asks for no feed, is not taken for a hotel', async () => {
  const open = 'https://openrss.org/feed/shop.example'
  const pages = {
    [site('beta')]: rss('Beta', [{ title: 'Two' }]),
    [open]: rss('Shop', [{ title: 'One' }]),
  }
  let isGone = false
  const { client, engine, pass } = await setup(pages, {}, (url, options) => {
    if (isGone && url === site('beta')) throw new Error('ENOTFOUND')
    if (url !== open || options?.headers?.Accept?.includes('rss')) return undefined
    const headers = new Headers({ 'Content-Type': 'text/html; charset=utf-8' })
    const text = '<!DOCTYPE html><title>Open RSS</title>'
    return Promise.resolve({ ok: true, status: 200, url, text, headers })
  })
  for (const url of [site('beta'), open]) {
    await client.call('feeds.add', { url })
    pass(1)
  }
  isGone = true
  pass(day)
  await engine.tick()
  const rows = await engine.system.db.all('SELECT title, failures FROM feeds ORDER BY title')
  expect(rows).toEqual([
    { title: 'Beta', failures: 1 },
    { title: 'Shop', failures: 0 },
  ])
})

test('a page with another title each time does not need the website that answered last', async () => {
  const page = (count: number) =>
    `<title>Board (${count} new)</title>${['The first topic', 'The second topic', 'The third topic']
      .map((name, index) => `<h2><a href="/topics/${index}">${name}</a></h2>`)
      .join('')}`
  const board = 'https://board.example/new'
  const pages: Record<string, string> = {
    [board]: page(1),
    [site('alpha')]: rss('Alpha', [{ title: 'One' }]),
    [site('beta')]: rss('Beta', [{ title: 'Two' }]),
  }
  let isDown = false
  const { client, pass } = await setup(pages, {}, (url) =>
    isDown && url === site('beta') ? Promise.reject(new Error('refused')) : undefined,
  )
  for (const url of [board, site('alpha'), site('beta')]) {
    await client.call('feeds.add', { url })
    pass(1)
  }
  isDown = true
  pages[`${board}#follow-page`] = page(2)
  const { feeds } = await client.call('feeds.list', {})
  await client.call('feeds.refresh', {
    id: feeds.find(({ title }) => title.startsWith('Board'))?.id,
  })
  const now = (await client.call('feeds.list', {})).feeds.map(({ title, error }) => [title, error])
  expect(now).toContainEqual(['Board (2 new)', null])
})

test('a page is known by its beginning, however many comments are in front of it', () => {
  const comments = '<!-- x -->\n'.repeat(30)
  expect(isWebPage(`${comments}<!DOCTYPE html><title>Login</title>`)).toBe(true)
  expect(isWebPage(`${comments}<rss version="2.0">`)).toBe(false)
})

test('a round that Android ends after the network leaves the feeds due', async () => {
  let isOffline = false
  let isFrozen = false
  const { client, engine, names, states, wait } = await follow(4, {
    isSilent: () => isOffline,
    isFrozen: (isGlance) => isFrozen && isGlance,
  })
  for (const name of names) await client.call('feeds.add', { url: site(name) })
  await wait(60)
  await engine.system.db.run('UPDATE feeds SET next_fetch_at = 0 WHERE url <> ?', [site('paper3')])
  isOffline = isFrozen = true
  // The last website is asked whether the network is still there, and nobody hears the answer.
  void engine.tick()
  await expect
    .poll(async () => (await states()).filter(({ error }) => error).length)
    .toBe(names.length - 1)
  // Long enough for whatever comes after that.
  await new Promise((done) => setTimeout(done, 50))
  for (const { failures, error, wait } of await states()) {
    expect(failures).toBe(0)
    if (error) expect(wait).toBeLessThan(0)
  }
})

test('newsletters from a mailbox come right after a flight too', async () => {
  const letters = [
    { from: 'news@paper.example', name: 'The Paper', subject: 'Issue 1', text: 'One.', at: start },
  ]
  const post = fakePost({ INBOX: letters })
  let isOffline = false
  const { client, engine, pass } = await setup(
    { [site('alpha')]: rss('Alpha', [{ title: 'One' }]) },
    { openMail: post.openMail },
    () => {
      if (isOffline) throw new Error('ENOTFOUND')
      return undefined
    },
  )
  await client.call('feeds.add', { url: site('alpha') })
  const { id: mailbox } = await client.call('mail.connect', {
    address: 'me@mail.example',
    password,
    server: 'imap.mail.example',
  })
  await client.call('mail.follow', { mailbox, name: 'Paper' })
  const state = async () => {
    const [feed] = await engine.system.db.all<{ failures: number; wait: number }>(
      'SELECT failures, (next_fetch_at - ?) / 60000 AS wait FROM feeds WHERE mail IS NOT NULL',
      [engine.system.now()],
    )
    return feed ?? { failures: 0, wait: 0 }
  }
  const go = async (minutes: number) => {
    for (let time = 0; time < minutes; time += 5) {
      pass(5)
      await engine.tick()
    }
  }
  isOffline = post.state.isAway = true
  await go(8 * 60)
  expect((await state()).failures).toBe(0)
  expect((await state()).wait).toBeLessThanOrEqual(5)

  // A mail server that is away while everything else answers has to wait longer and longer.
  isOffline = false
  await go(8 * 60)
  expect((await state()).failures).toBeGreaterThan(3)
})

test('a page that could not be asked for a picture is asked again', async () => {
  let isOffline = false
  const titles = Array.from({ length: 30 }, (_, index) => `Story${index}`)
  const { client, engine, pass, requests } = await setup(
    {
      [site('alpha')]: rss(
        'Alpha',
        titles.map((title) => ({ title })),
      ),
      'https://site.example/Story7':
        '<meta property="og:image" content="https://site.example/a.jpg">',
    },
    {},
    () => {
      if (isOffline) throw new Error('ENOTFOUND')
      return undefined
    },
  )
  await client.call('feeds.add', { url: site('alpha') })
  // The icon comes a moment later.
  await new Promise((done) => setTimeout(done))
  isOffline = true
  requests.length = 0
  let changes = 0
  client.subscribe(({ type }) => {
    if (type === 'changed') changes++
  })
  for (let minute = 0; minute < 3; minute++) {
    await engine.tick()
    pass(1)
  }
  // This happens every minute, so a few pages have to be enough to see that there is no network.
  expect(requests.length).toBeLessThan(30)
  expect(changes).toBe(0)
  isOffline = false
  await engine.tick()
  const { articles } = await client.call('articles.list', {})
  expect(articles.find(({ title }) => title === 'Story7')?.imageUrl).toBe(
    'https://site.example/a.jpg',
  )
})

test('articles of a clock that was ahead are marked as read with all others', async () => {
  const items = [{ title: 'One' }]
  const pages = { [site('alpha')]: rss('Alpha', items) }
  const { client, engine, pass } = await setup(pages)
  await client.call('feeds.add', { url: site('alpha') })
  pass(30 * day)
  items.push({ title: 'From the future' })
  pages[site('alpha')] = rss('Alpha', items)
  await engine.tick()
  pass(-30 * day)
  expect((await client.call('articles.countUnread', {})).total).toBe(2)
  await client.call('articles.markAllRead', {})
  expect((await client.call('articles.countUnread', {})).total).toBe(0)
})

test('a clock that was ahead for a while stops no news and no alerts', async () => {
  const items = [{ title: 'One' }]
  const pages = { [site('alpha')]: rss('Alpha', items) }
  const { client, engine, pass } = await setup(pages)
  await client.call('settings.update', {
    notifications: { enabled: true, quietFrom: '00:00', quietTo: '00:00' },
  })
  await client.call('feeds.add', { url: site('alpha') })
  await engine.tick()
  await client.call('rules.save', {
    kind: 'alert',
    name: 'Trains',
    spec: { terms: ['train'], maxPerDay: 1 },
  })
  const publish = async (title: string) => {
    items.unshift({ title })
    pages[site('alpha')] = rss('Alpha', items)
    pass(day)
    await engine.tick()
  }
  const told = async (kind: string) => {
    const notices = await client.call('notices.list', { status: 'new', limit: 100 })
    return notices.filter((notice) => notice.kind === kind).map(({ title }) => title)
  }
  pass(30 * day)
  await publish('A train in the future')
  expect(await told('alert')).toEqual(['A train in the future'])
  const before = (await told('news')).length
  expect(before).toBeGreaterThan(0)
  pass(-30 * day)
  await publish('A train of today')
  expect(await told('alert')).toContain('A train of today')
  expect((await told('news')).length).toBeGreaterThan(before)
})

test('visits go on after a clock that was some hours ahead, but not every minute', async () => {
  const [here, gone] = [site('alpha'), site('beta')]
  const { client, engine, pages, pass, requests } = await setup({
    [here]: rss('Alpha', [{ title: 'One' }]),
    [gone]: rss('Beta', [{ title: 'Two' }]),
  })
  pass(day / 2)
  for (const url of [here, gone]) await client.call('feeds.add', { url })
  pass(-day / 2)
  delete pages[gone]
  requests.length = 0
  await client.call('feeds.refresh', {})
  for (let i = 0; i < 9; i++) {
    pass(1)
    await engine.tick()
  }
  const visits = requests.map(({ url }) => url).filter((url) => url === here || url === gone)
  expect(visits.sort()).toEqual([here, gone].sort())
})

test('asks no website again and again while nothing can be stored', async () => {
  const pages = { [site('alpha')]: rss('Alpha', [{ title: 'One' }]) }
  const db = openNodeDb(':memory:')
  const { client, engine, pass, requests } = await setup(pages, {}, undefined, db)
  await client.call('feeds.add', { url: site('alpha') })
  const room = (isThere: boolean) => db.run(`PRAGMA query_only = ${isThere ? 'OFF' : 'ON'}`)
  const visits = () => requests.filter(({ url }) => url === site('alpha')).length
  pass(day)
  await room(false)
  const before = visits()
  // Rounds overlap when a website is slow. Failing together, they count once.
  const rounds = await Promise.allSettled([engine.tick(), engine.tick(), engine.tick()])
  expect(rounds.map(({ status }) => status)).toEqual(Array(3).fill('rejected'))
  await room(true)
  pass(3)
  await engine.tick()
  expect(visits()).toBe(before + 2)

  pass(day)
  await room(false)
  for (let i = 0; i < 300; i++) {
    await engine.tick().catch(() => {})
    pass(1)
  }
  expect(visits()).toBe(before + 3)
  // On Cloudflare, an engine that remembers nothing of this begins each round.
  const next = await setup(pages, { visitsAtOnce: 15 }, undefined, db)
  next.pass(3 * day)
  await expect(next.engine.tick()).rejects.toThrow()
  expect(next.requests).toEqual([])
  await room(true)
  pass(60)
  await engine.tick()
  expect(visits()).toBe(before + 4)
})

test('blames no website while the disk is full, and has the news soon after there is space', async () => {
  const pages = {
    [site('alpha')]: rss('Alpha', [{ title: 'One' }]),
    [site('beta')]: rss('Beta', [{ title: 'Two' }]),
  }
  const db = openNodeDb(':memory:')
  const { client, engine, pass } = await setup(pages, { kind: 'phone' }, undefined, db)
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  const text = `<p>${'A long story. '.repeat(3000)}</p>`
  pages[site('alpha')] = rss('Alpha', [{ title: 'New', text }, { title: 'One' }])
  // A small note still fits, but no article.
  const [size] = await db.all<{ page_count: number }>('PRAGMA page_count')
  await db.all(`PRAGMA max_page_count = ${size?.page_count}`)
  for (let round = 0; round < 6; round++) {
    pass(120)
    await expect(engine.tick()).rejects.toThrow('disk is full')
  }
  // Whoever asks for news hears of the disk too.
  await expect(client.call('feeds.refresh', {})).rejects.toThrow('disk is full')
  const { feeds } = await client.call('feeds.list', {})
  expect(feeds.map(({ error }) => error)).toEqual([null, null])
  await db.all('PRAGMA max_page_count = 100000')
  pass(61)
  await engine.tick()
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title }) => title)).toContain('New')
})

test('no rule misses an article when the app is closed while many are stored', async () => {
  const url = 'https://many.example/feed'
  const words = ['Football', 'Garden', 'Train', 'Weather']
  const items = Array.from({ length: 200 }, (_, index) => ({
    title: `${words[index % 4]} ${index}`,
  }))
  const db = openNodeDb(':memory:')
  let portions = Infinity
  const { client, engine, pages, pass } = await setup(
    { [url]: rss('Many', [{ title: 'One' }]) },
    { kind: 'phone' },
    undefined,
    {
      ...db,
      batch: (statements) =>
        --portions < 0 ? Promise.reject(new Error('The app was closed.')) : db.batch(statements),
    },
  )
  await client.call('feeds.add', { url })
  for (const [kind, word] of [
    ['mute', 'Football'],
    ['save', 'Garden'],
    ['alert', 'Train'],
  ] as const)
    await client.call('rules.save', {
      kind,
      name: word,
      spec: { terms: [word], maxPerDay: 100 },
    })
  pass(24 * 60)
  pages[url] = rss('Many', items)
  portions = 1
  await expect(engine.tick()).rejects.toThrow('closed')
  portions = Infinity
  const { unread } = await client.call('feeds.list', {})
  expect(unread).toBeGreaterThan(50)
  expect(unread).toBeLessThan(140)
  pass(24 * 60)
  await engine.tick()
  const list = await client.call('feeds.list', {})
  expect(list).toMatchObject({ unread: 151, alerts: 50 })
  const { articles } = await client.call('articles.list', { view: 'bookmarks', limit: 100 })
  expect(articles).toHaveLength(50)
})

test('half an emoji never reaches the database', async () => {
  const half = '\ud83d'
  const url = site('alpha')
  const items = [{ id: '1', title: `Cut${half}`, content_html: `<p>Also here${half}</p>` }]
  const { client, engine, pass } = await setup({
    [url]: JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: 'Alpha', items }),
  })
  await client.call('settings.update', {
    notifications: { enabled: true, detail: 'summaries', quietFrom: '00:00', quietTo: '00:00' },
  })
  await client.call('feeds.add', { url })
  const { articles } = await client.call('articles.list', {})
  expect(articles[0]?.title.isWellFormed()).toBe(true)
  expect(articles[0]?.excerpt.isWellFormed()).toBe(true)
  // The same file again changes nothing.
  pass(day)
  await engine.tick()
  const [row] = await engine.system.db.all<{ full_outdated: number }>(
    'SELECT full_outdated FROM articles',
  )
  expect(row?.full_outdated).toBe(0)
})

test('a file that was cut off when Android ended the app is written again', async () => {
  const files = new Map<string, string>()
  const names = new Map<string, { path: string; hash: string }>()
  const disk = {
    read: async (path: string) => files.get(path),
    write: async (path: string, content: string) => void files.set(path, content),
  }
  const log = {
    find: async (id: string) => names.get(id),
    keep: async (id: string, path: string, hash: string) => void names.set(id, { path, hash }),
  }
  const content = '---\nsource: https://site.example/1\n---\nThe whole text with an ü.'
  const file = {
    path: 'One.md',
    otherPath: 'One 1.md',
    content,
    source: { kind: 'article' as const, id: '1' },
  }
  for (const rest of ['', content.slice(0, 50), `${content.slice(0, 20)}\ufffd`]) {
    files.clear()
    names.clear()
    files.set('One.md', rest)
    expect(await writeCarefully(disk, log, file)).toBe(true)
    expect([...files]).toEqual([['One.md', content]])
  }
  // The same with a file that was complete once.
  files.set('One.md', '')
  const changed = `${content}\nA note.`
  await writeCarefully(disk, log, { ...file, content: changed })
  expect(files.get('One.md')).toBe(changed)
  // What a person shortened stays theirs.
  files.set('One.md', content.slice(0, 50))
  expect(await writeCarefully(disk, log, file)).toBe(false)
  // Without an address, the file of another device is known by its text. An episode may have the title of another one.
  const episode = { ...file, content: '---\nsaved: "2026-12-23"\n---\nThe news at five.' }
  files.set('One.md', episode.content.replace('-23', '-24'))
  for (const [text, isWritten] of [
    ['five', false],
    ['six', true],
  ] as const) {
    names.clear()
    const content = episode.content.replace('five', text)
    expect(await writeCarefully(disk, log, { ...episode, content })).toBe(isWritten)
  }
  expect([...files.keys()]).toEqual(['One.md', 'One 1.md'])
})

test('the code of a server still works when the network fails right after it', async () => {
  let isDown = true
  const asked: string[] = []
  const { client } = await setup({}, { kind: 'phone' }, async (url) => {
    asked.push(url)
    const text = url.endsWith('/api/pair')
      ? JSON.stringify({ key: 'device-key-of-this-phone' })
      : ''
    if (!url.endsWith('/api/pair') && isDown) throw new Error('ECONNRESET')
    return { ok: Boolean(text), status: text ? 200 : 401, url, text, headers: new Headers() }
  })
  const input = {
    kind: 'server' as const,
    url: 'https://home.example',
    token: 'once-0123456789abcdef',
  }
  await expect(client.call('sync.connect', input)).rejects.toThrow()
  await expect(client.call('sync.connect', input)).rejects.toThrow()
  const pairs = () => asked.filter((url) => url.endsWith('/api/pair')).length
  expect(pairs()).toBe(1)
  // A server that no longer knows the key wants a new code.
  isDown = false
  await expect(client.call('sync.connect', input)).rejects.toThrow('does not accept the key')
  await expect(client.call('sync.connect', input)).rejects.toThrow()
  expect(pairs()).toBe(2)
})

test('says when an own server has a certificate that nobody knows', async () => {
  const problem = 'error sending request: invalid peer certificate: UnknownIssuer'
  const { client } = await setup({}, { kind: 'phone' }, () => Promise.reject(problem))
  const connect = (place: Parameters<typeof client.call<'sync.connect'>>[1]) =>
    client.call('sync.connect', place)
  const expected = 'news.home has a certificate that Flugpost does not trust'
  const url = 'https://news.home'
  await expect(connect({ kind: 'server', url, token: `${pairPrefix}only-once` })).rejects.toThrow(
    expected,
  )
  await expect(connect({ kind: 'server', url, token: 'the key of this phone' })).rejects.toThrow(
    expected,
  )
  await expect(
    connect({ kind: 'webdav', url, user: 'ada', password: 'app password' }),
  ).rejects.toThrow(expected)
})

test('says when another program answers at the address of a server', async () => {
  const { client } = await setup({}, { kind: 'phone' }, async (url) => ({
    ok: true,
    status: 200,
    url,
    text: '<!doctype html><title>My router</title>',
    headers: new Headers(),
  }))
  for (const token of [`${pairPrefix}only-once`, 'the key of this phone'])
    await expect(
      client.call('sync.connect', { kind: 'server', url: 'http://news.home', token }),
    ).rejects.toThrow('There is no Flugpost server at news.home.')
})

test('a phone does not look for the programs of a computer in itself', async () => {
  const joplin = async (kind: 'phone' | 'desktop') => {
    const { client } = await setup({}, { kind })
    const { connectors } = await client.call('connections.catalog', {})
    const found = connectors.find(({ id }) => id === 'joplin')
    const { value, placeholder } =
      found?.fields.find((field) => /41184/.test(JSON.stringify(field))) ?? {}
    return [found?.isNearby, value, placeholder]
  }
  expect(await joplin('desktop')).toEqual([false, 'http://127.0.0.1:41184', undefined])
  expect(await joplin('phone')).toEqual([true, undefined, 'http://192.168.1.20:41184'])
})
