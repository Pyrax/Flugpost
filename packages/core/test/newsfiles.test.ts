import { expect, test, vi } from 'vitest'
import { forUser } from '../src/context.ts'
import { type Host, ShutOutError } from '../src/index.ts'
import { shareNews } from '../src/newsfiles/index.ts'
import { flagName, type Piece, pieceName, readNames } from '../src/newsfiles/names.ts'
import { pack, unpack } from '../src/newsfiles/pack.ts'
import { createDropbox } from './services.ts'
import { type Item, rss, setup } from './setup.ts'

const clouds: Host['clouds'] = { dropbox: { id: 'dropbox-id' } }
const closed = 'https://closed.example/feed'
const quiet = 'https://quiet.example/feed'
const open = 'https://open.example/feed'

type Dropbox = ReturnType<typeof createDropbox>
type Device = Awaited<ReturnType<typeof setup>>

async function connect({ client }: Device, dropbox: Dropbox) {
  const { url } = await client.call('sync.startCloud', { kind: 'dropbox' })
  dropbox.open(url)
  await client.call('sync.finishCloud', { kind: 'dropbox', code: dropbox.code })
  await client.call('sync.now', {})
}

/** A phone that reads every website, and a browser that only may read the open one. */
async function pair(pages: Record<string, string>, host: Partial<Host> = {}) {
  const dropbox = createDropbox()
  const phone = await setup(pages, { kind: 'phone', clouds, ...host }, (url, options) =>
    dropbox.http(url, options),
  )
  const browser = await setup(
    pages,
    { kind: 'browser', clouds },
    (url, options) =>
      dropbox.http(url, options) ??
      (url.startsWith('https://open.example/') ? undefined : Promise.reject(new ShutOutError(url))),
  )
  /** Both do what they do every minute, for so many minutes. */
  const live = async (minutes: number, ...devices: Device[]) => {
    for (let minute = 0; minute < minutes; minute++) {
      for (const device of [phone, browser]) device.pass(1)
      for (const { engine } of devices) await engine.tick()
    }
  }
  const news = () => [...dropbox.files.keys()].filter((name) => name.endsWith('.news'))
  return { dropbox, phone, browser, live, news }
}

const titles = async ({ client }: Device, input = {}) =>
  (await client.call('articles.list', input)).articles.map(({ title }) => title).sort()
const errors = async ({ client }: Device) =>
  (await client.call('feeds.list', {})).feeds.map(({ url, error }) => [url, error])

test('a browser gets the news of the last days from a phone', async () => {
  const items: Item[] = [
    { title: 'One', text: '<p>First text</p>' },
    { title: 'Two', age: 50 },
  ]
  const pages = {
    [closed]: rss('Closed', items, '<image><url>https://closed.example/i.png</url></image>'),
    [quiet]: rss('Quiet', [{ title: 'Long ago', age: 24 * 40 }]),
    [open]: rss('Open', [{ title: 'Three' }]),
  }
  const { dropbox, phone, browser, live, news } = await pair(pages)
  for (const url of [closed, quiet, open]) await phone.client.call('feeds.add', { url })
  await connect(phone, dropbox)
  await live(10, phone)
  // Nobody wants them yet.
  expect(news()).toEqual([])

  await connect(browser, dropbox)
  await live(1, browser)
  expect(await titles(browser)).toEqual(['Three'])
  expect(Object.fromEntries(await errors(browser))[closed]).toMatch(/lets no page in a browser/)

  await live(6, phone, browser)
  expect(news()).toHaveLength(1)
  expect(await titles(browser)).toEqual(['Long ago', 'One', 'Three', 'Two'])
  expect((await errors(browser)).every(([, error]) => error === null)).toBe(true)
  const [one] = (await browser.client.call('articles.list', {})).articles.filter(
    ({ title }) => title === 'One',
  )
  const id = one?.id as string
  expect((await browser.client.call('articles.get', { id })).content).toContain('First text')

  // What is new follows in the next minutes, and what was read there is read here.
  pages[closed] = rss('Closed', [{ title: 'Zero', age: -1 }, ...items])
  await browser.client.call('articles.mark', { ids: [id], read: true })
  await phone.client.call('feeds.refresh', {})
  dropbox.log.length = 0
  await live(12, phone, browser)
  expect(await titles(browser)).toContain('Zero')
  expect(await phone.client.call('articles.get', { id })).toMatchObject({ read: true })
  // The small file was written anew under another name.
  expect(news()).toHaveLength(1)
})

/** What a device does for the news alone, without the sync that comes before it. */
const share = ({ engine }: Device) => shareNews(forUser(engine.system, 'local'))
const piecesIn = ({ files }: Dropbox): Piece[] =>
  readNames([...files.keys()].map((name) => ({ id: name, name }))).pieces.toSorted(
    (a, b) => a.to - b.to,
  )
/** Random letters, because others would take next to no room. */
const long = (words: number) =>
  Array.from({ length: words }, () => Math.random().toString(36).slice(2, 9)).join(' ')

/** A phone with a feed and a browser that has its news. */
async function pairWithNews(host: Partial<Host> = {}) {
  const pages: Record<string, string> = { [closed]: rss('Closed', [{ title: 'One' }]) }
  const both = await pair(pages, host)
  await both.phone.client.call('feeds.add', { url: closed })
  for (const device of [both.phone, both.browser]) await connect(device, both.dropbox)
  await both.live(7, both.phone, both.browser)
  /** The website has something new, and the phone finds it. */
  const publish = async (...titles: string[]) => {
    pages[closed] = rss(
      'Closed',
      [...titles, 'One'].map((title) => ({ title, text: `<p>${title}</p>` })),
    )
    both.phone.pass(3)
    both.browser.pass(3)
    await both.phone.client.call('feeds.refresh', {})
  }
  return { ...both, publish, pages }
}

test('while no browser is open, news go to the storage once in an hour, and after two weeks no more', async () => {
  const { dropbox, phone, browser, live, news, publish } = await pairWithNews()
  expect(await titles(browser)).toEqual(['One'])
  await live(70, phone)
  await publish('Two')
  const before = news()
  await live(20, phone)
  await publish('Three')
  await live(20, phone)
  const [name] = news()
  expect(before).not.toContain(name)
  await live(50, phone)
  expect(news()).not.toContain(name)
  expect(news()).toHaveLength(1)

  // Whoever comes back has it all at once.
  await browser.client.call('feeds.refresh', {})
  expect(await titles(browser)).toEqual(['One', 'Three', 'Two'])

  for (const device of [phone, browser]) device.pass(15 * 24 * 60)
  await live(7, phone)
  expect(news()).toEqual([])
  dropbox.log.length = 0
  await live(70, phone)
  // From then on, it only looks at the names that every round of syncing sees.
  expect(dropbox.log.filter((line) => !/list_folder|token/.test(line))).toEqual([])
})

test('a second device only takes over when the first one is gone', async () => {
  const { dropbox, phone, browser, live, news, publish, pages } = await pairWithNews()
  const computer = await setup(pages, { kind: 'desktop', clouds }, dropbox.http)
  computer.pass(7)
  await connect(computer, dropbox)
  const [first = ''] = news()
  await publish('Two')
  computer.pass(3)
  for (let minute = 0; minute < 10; minute++) {
    computer.pass(1)
    await computer.engine.tick()
    await live(1, phone, browser)
  }
  const device = first.split('-')[1] as string
  expect(news().every((name) => name.includes(device))).toBe(true)

  // The phone is switched off.
  pages[closed] = rss('Closed', [{ title: 'Three' }, { title: 'Two' }, { title: 'One' }])
  for (let hour = 0; hour < 5; hour++) {
    computer.pass(60)
    await live(60, browser)
    await computer.engine.tick()
  }
  await live(6, browser)
  expect(news().some((name) => !name.includes(device))).toBe(true)
  expect(await titles(browser)).toEqual(['One', 'Three', 'Two'])
})

test('large amounts are spread over several files, and old ones go', async () => {
  const { dropbox, phone, browser, live, news, publish } = await pairWithNews()
  for (const title of ['Two', 'Three', 'Four']) {
    await publish(`${title}</p><p>${long(40_000)}`)
    await live(6, phone, browser)
  }
  expect(news()).toHaveLength(3)
  expect(dropbox.files.size).toBeLessThan(10)
  expect((await titles(browser)).length).toBe(4)
  for (const device of [phone, browser]) device.pass(9 * 24 * 60)
  await live(12, phone, browser)
  // Only the one that says that the phone is still there.
  expect(news()).toHaveLength(1)
}, 20_000)

test('a phone waits for Wi-Fi, unless someone is in front of a browser', async () => {
  let isOnWifi = false
  const { phone, live, news, publish } = await pairWithNews({ isOnWifi: async () => isOnWifi })
  const [first] = news()
  await live(70, phone)
  await publish('Two')
  await live(70, phone)
  expect(news()).toEqual([first])
  isOnWifi = true
  await live(6, phone)
  expect(news()).not.toEqual([first])
})

test('brings the whole text of a teaser, and leaves out what the person does not follow', async () => {
  const { phone, browser, live, publish, pages } = await pairWithNews()
  await publish('Two')
  pages['https://site.example/Two'] =
    `<html><body><article>${[1, 2, 3].map((part) => `<p>Two, part ${part}. ${`It goes on with ${part} more words, as articles do. `.repeat(6)}</p>`).join('')}</article></body></html>`
  const two = (await phone.client.call('articles.list', {})).articles.find(
    ({ title }) => title === 'Two',
  )
  const id = two?.id as string
  expect(await phone.client.call('articles.loadFull', { id })).toMatchObject({ full: true })
  await live(8, phone, browser)
  const there = await browser.client.call('articles.get', { id })
  expect(there).toMatchObject({ title: 'Two', full: true })
  expect(there.content).toContain('Two, part 3')

  const [feed] = (await browser.client.call('feeds.list', {})).feeds
  await browser.client.call('feeds.remove', { id: feed?.id as string })
  await publish('Three')
  await browser.client.call('feeds.refresh', {})
  expect(await titles(browser)).toEqual([])
})

test('news survive packing, and nothing else is taken for them', async () => {
  const news = {
    feeds: [{ id: 'a', title: 'Ä', site: null, icon: null, error: null, readAt: 1 }],
    articles: [],
  }
  expect(await unpack(await pack(news))).toEqual(news)
  for (const text of ['', '{}', '{"format":"flugpost-news","version":2,"gz":""}'])
    expect(await unpack(text)).toBeUndefined()
  const broken = JSON.parse(await pack(news))
  expect(await unpack(JSON.stringify({ ...broken, gz: broken.gz.slice(0, 30) }))).toBeUndefined()
})

test('articles wait in their file until the browser knows their feed', async () => {
  const { dropbox, phone, browser, live, pages } = await pairWithNews()
  pages[quiet] = rss('Quiet', [{ title: 'Still here' }])
  await phone.client.call('feeds.add', { url: quiet })
  for (const device of [phone, browser]) device.pass(5)
  await share(phone)
  await share(browser)
  expect(await titles(browser)).toEqual(['One'])
  dropbox.log.length = 0
  browser.pass(5)
  await share(browser)
  // It is not read again before that.
  expect(dropbox.log.filter((line) => line.endsWith('/download'))).toEqual([])
  await live(10, phone, browser)
  expect(await titles(browser)).toEqual(['One', 'Still here'])
})

test('a long round of visits is not sent again with every new article', async () => {
  const { dropbox, phone, live, pages, publish } = await pairWithNews()
  const items = (count: number) =>
    Array.from({ length: count }, (_, index) => ({ title: `${index}`, text: long(6000) }))
  for (let index = 0; index < 6; index++) {
    pages[`${quiet}${index}`] = rss(`Quiet ${index}`, items(8))
    await phone.client.call('feeds.add', { url: `${quiet}${index}` })
    phone.pass(0.2)
  }
  await live(6, phone)
  const sizes = () => [...dropbox.files.values()].map(({ text }) => text.length)
  const total = sizes().reduce((sum, size) => sum + size)
  await publish('Two')
  await live(6, phone)
  expect(sizes().reduce((sum, size) => sum + size) - total).toBeLessThan(total / 4)
  expect(Math.max(...sizes())).toBeLessThan(700_000)
}, 20_000)

test('whoever takes over also sends what the other one may have missed', async () => {
  const { dropbox, phone, browser, live, pages } = await pairWithNews()
  const computer = await setup(pages, { kind: 'desktop', clouds }, dropbox.http)
  computer.pass(7)
  await connect(computer, dropbox)
  const all = async (minutes: number, ...devices: Device[]) => {
    computer.pass(minutes)
    for (let minute = 0; minute < minutes; minute++) await live(1, ...devices)
  }
  // Only the computer reads this article, and the phone goes on for some hours before its battery is empty.
  pages[closed] = rss('Closed', [{ title: 'Missed' }, { title: 'One' }])
  await computer.client.call('feeds.refresh', {})
  delete pages[closed]
  pages[quiet] = rss('Quiet', [])
  await phone.client.call('feeds.add', { url: quiet })
  for (const title of ['Four', 'Five', 'Six']) {
    await all(90, phone)
    pages[quiet] = rss('Quiet', [{ title }])
    await phone.client.call('feeds.refresh', {})
    await all(6, phone)
  }
  expect(piecesIn(dropbox)).toHaveLength(1)
  await browser.client.call('feeds.refresh', {})
  await all(20)
  // Someone is in front of the browser, so it does not take hours.
  await computer.engine.tick()
  await computer.client.call('sync.now', {})
  computer.pass(5)
  await computer.engine.tick()
  await live(5, browser)
  expect(new Set(piecesIn(dropbox).map(({ device }) => device)).size).toBe(2)
  expect(await titles(browser)).toEqual(['Five', 'Four', 'Missed', 'One', 'Six'])
})

test('what the browser has read itself is not replaced by an older text', async () => {
  const { dropbox, phone, browser, live, pages } = await pairWithNews()
  pages[open] = rss('Open', [{ title: 'Early', guid: 'a' }])
  await phone.client.call('feeds.add', { url: open })
  await phone.client.call('sync.now', {})
  await browser.client.call('sync.now', {})
  await live(1, browser)
  for (const device of [phone, browser]) device.pass(60)
  pages[open] = rss('Open', [{ title: 'Late', guid: 'a' }, { title: 'New' }])
  await browser.client.call('feeds.refresh', {})
  const readFeed = () =>
    browser.engine.system.db.all<{ id: string }>('SELECT * FROM feeds WHERE url = ?', [open])
  const [feed] = await readFeed()
  // The phone has not looked since.
  await share(phone)
  browser.pass(5)
  await share(browser)
  expect(piecesIn(dropbox)).toHaveLength(1)
  expect(await titles(browser)).toEqual(['Late', 'New', 'One'])
  expect(await readFeed()).toEqual([feed])

  // From then on it is the other way round.
  pages[open] = rss('Open', [{ title: 'Latest', guid: 'a' }, { title: 'New' }])
  for (const device of [phone, browser]) device.pass(60)
  await phone.client.call('feeds.refresh', { id: feed?.id as string })
  await share(phone)
  browser.pass(5)
  await share(browser)
  expect(await titles(browser)).toEqual(['Latest', 'New', 'One'])
})

test('a full storage is still read, and what is old makes room first', async () => {
  const { dropbox, phone, browser, live, publish } = await pairWithNews()
  await publish('Two')
  await live(5, phone)
  for (const device of [phone, browser]) device.pass(31)
  let uploads = 0
  let isFull = true
  const answer = dropbox.http
  dropbox.http = (url, options) => {
    if (!isFull || !url.endsWith('/2/files/upload')) return answer(url, options)
    uploads++
    const text = '{"error_summary": "path/insufficient_space/"}'
    return Promise.resolve({ ok: false, status: 409, url, text, headers: new Headers() })
  }
  browser.pass(5)
  await share(browser)
  expect(await titles(browser)).toEqual(['One', 'Two'])

  for (const device of [phone, browser]) device.pass(10 * 24 * 60)
  uploads = 0
  await expect(share(phone)).rejects.toThrow('is full')
  expect(piecesIn(dropbox)).toEqual([])
  phone.pass(56)
  await share(phone)
  expect(uploads).toBe(1)
  isFull = false
  phone.pass(5)
  await share(phone)
  expect(piecesIn(dropbox)).toHaveLength(1)
})

test('sends again what is gone from the storage, and what went wrong with a feed', async () => {
  const { dropbox, phone, browser, live, pages } = await pairWithNews()
  const [first] = piecesIn(dropbox)
  dropbox.files.delete(first?.file.name as string)
  await live(8, phone)
  expect(piecesIn(dropbox)).toHaveLength(1)
  delete pages[closed]
  phone.pass(24 * 60)
  browser.pass(24 * 60)
  await browser.client.call('feeds.refresh', {})
  await phone.client.call('feeds.refresh', {})
  await live(8, phone, browser)
  expect(await errors(browser)).toEqual([[closed, 'The website cannot find this feed.']])
})

const startsIn = ({ files }: Dropbox) => [...files.keys()].filter((name) => name.endsWith('.start'))
const feedsOf = async ({ client }: Device) =>
  Object.fromEntries(
    (await client.call('feeds.list', {})).feeds.map(({ title, ...feed }) => [title, feed]),
  )

test('a browser gets the newest articles of every feed, however old they are', async () => {
  const pages = {
    [closed]: rss(
      'Rare',
      Array.from({ length: 14 }, (_, index) => ({ title: `${index + 1}`, age: 24 * 120 + index })),
    ),
    [quiet]: rss('Empty', []),
    'https://before.example/feed': rss('Before', [{ title: 'Last month', age: 24 * 30 }]),
  }
  const { dropbox, phone, browser, live } = await pair(pages)
  for (const url of Object.keys(pages)) await phone.client.call('feeds.add', { url })
  // It was there before the app noted when something new came.
  await phone.engine.system.db.run("UPDATE feeds SET found_at = NULL WHERE title = 'Before'")
  await connect(phone, dropbox)
  for (const device of [phone, browser]) device.pass(9 * 24 * 60)
  await connect(browser, dropbox)
  await live(2, browser)
  expect((await feedsOf(browser)).Rare?.error).toMatch(/Open Flugpost on your phone/)
  await live(7, phone, browser)
  expect(startsIn(dropbox)).toHaveLength(1)
  const feeds = await feedsOf(browser)
  expect(await titles(browser, { feedId: feeds.Rare?.id })).toEqual(
    ['1', '2', '3', '4', '5', '6', '7', '8', '9', '10'].sort(),
  )
  expect(await titles(browser, { feedId: feeds.Before?.id })).toEqual(['Last month'])
  // Nobody waits for articles that a feed does not have.
  expect(Object.values(feeds).every(({ error, fetchedAt }) => !error && fetchedAt)).toBe(true)

  // One that is new on the phone does not have to wait for the next week.
  Object.assign(phone.pages, {
    [`${quiet}2`]: rss('New here', [{ title: 'Last year', age: 24 * 200 }]),
  })
  await phone.client.call('feeds.add', { url: `${quiet}2` })
  await live(14, phone, browser)
  expect(startsIn(dropbox)).toHaveLength(1)
  expect(await titles(browser)).toContain('Last year')
})

test('says when the version on the phone is too old to send the articles of a quiet feed', async () => {
  const { dropbox, phone, browser, live, pages } = await pairWithNews()
  pages[quiet] = rss('Quiet', [{ title: 'Last year', age: 24 * 300 }])
  await phone.client.call('feeds.add', { url: quiet })
  // The first version with news files knew only the last days.
  await phone.engine.system.db.run("UPDATE feeds SET found_at = NULL WHERE title = 'Quiet'")
  const old = dropbox.http
  dropbox.http = (url, options) => {
    for (const name of startsIn(dropbox)) dropbox.files.delete(name)
    return old(url, options)
  }
  await live(20, phone, browser)
  const problem = async () => (await feedsOf(browser)).Quiet?.error
  expect(await problem()).toMatch(/Update Flugpost there/)
  dropbox.http = old
  for (const device of [phone, browser]) device.pass(8 * 24 * 60)
  await live(12, phone, browser)
  expect(await problem()).toBeNull()
  expect(await titles(browser)).toContain('Last year')
})

/** How many articles are unread in each feed, by its name. */
const unread = async (device: Device) =>
  Object.fromEntries(
    Object.entries(await feedsOf(device)).map(([title, { unread }]) => [title, unread]),
  )
const rings = ({ engine }: Device) =>
  engine.system.db.all("SELECT title, status FROM notices WHERE kind = 'alert'")
/** One article in so many days. */
const everyDays = (days: number, count: number, first = 0) =>
  Array.from({ length: count }, (_, index) => ({
    title: `Day ${first + index * days}`,
    age: 24 * (first + index * days) + 1,
  }))
const alert = {
  kind: 'alert',
  name: 'Days',
  spec: { terms: ['day'] },
} as const

test('the same articles are unread in a browser as on the phone, whoever was there first', async () => {
  const pages: Record<string, string> = {}
  const { dropbox, phone, browser, live } = await pair(pages)
  await browser.client.call('rules.save', alert)
  await connect(browser, dropbox)
  await live(3, browser)
  await connect(phone, dropbox)
  // The browser reads the files before it knows the feeds.
  for (const name of ['a', 'b']) {
    pages[`${quiet}${name}`] = rss(name, everyDays(1, 40))
    await phone.client.call('feeds.add', { url: `${quiet}${name}` })
  }
  await share(phone)
  await share(browser)
  await live(20, phone, browser)
  expect(Object.keys(await unread(browser))).toHaveLength(2)
  expect(await unread(browser)).toEqual(await unread(phone))
  expect(await rings(browser)).toEqual([])

  // One more feed comes, and a new start before the browser looks again.
  pages[`${quiet}c`] = rss('c', everyDays(1, 40))
  await phone.client.call('feeds.add', { url: `${quiet}c` })
  for (const device of [phone, browser]) device.pass(8 * 24 * 60)
  await live(12, phone)
  await live(12, phone, browser)
  expect(Object.keys(await unread(browser))).toHaveLength(3)
  expect(await unread(browser)).toEqual(await unread(phone))
  expect(await rings(browser)).toEqual([])
})

test('what was not read for weeks is unread in a new browser too, and in one that comes back', async () => {
  const pages: Record<string, string> = {}
  /** The website has only its last two articles. */
  const publish = (day: number) => {
    for (const [url, name] of [
      [closed, 'Closed'],
      [open, 'Open'],
    ] as const)
      pages[url] = rss(name, everyDays(3, 2, -day))
  }
  const { dropbox, phone, browser, live } = await pair(pages)
  publish(0)
  for (const url of [closed, open]) await phone.client.call('feeds.add', { url })
  await connect(phone, dropbox)
  await connect(browser, dropbox)
  await browser.client.call('rules.save', alert)
  await live(12, phone, browser)
  for (let day = 3; day <= 21; day += 3) {
    for (const device of [phone, browser]) device.pass(3 * 24 * 60)
    publish(day)
    await phone.client.call('feeds.refresh', {})
    await live(6, phone)
  }
  await browser.client.call('feeds.refresh', {})
  await live(12, phone, browser)
  expect(await unread(phone)).toEqual({ Closed: 9, Open: 9 })
  expect(await unread(browser)).toEqual({ Closed: 9, Open: 9 })
  const old = (await rings(browser)).filter(({ title }: any) => /Day -?(0|3|6|9|12)$/.test(title))
  expect(old).toEqual([])

  const other = await setup(pages, { kind: 'browser', clouds }, dropbox.http)
  other.pass(21 * 24 * 60 + 90)
  delete pages[closed]
  delete pages[open]
  await connect(other, dropbox)
  for (let minute = 0; minute < 12; minute++) {
    other.pass(1)
    await other.engine.tick()
  }
  expect(await unread(other)).toEqual({ Closed: 9, Open: 9 })
})

test('the newest articles of all feeds are written once a week, and never only in part', async () => {
  const { dropbox, phone, browser, live, pages } = await pairWithNews()
  const [first] = startsIn(dropbox)
  await live(70, phone, browser)
  expect(startsIn(dropbox)).toEqual([first])
  // Too much for one file.
  const items = (name: string) =>
    Array.from({ length: 9 }, (_, index) => ({ title: `${name} ${index}`, text: long(6000) }))
  for (const name of ['a', 'b', 'c', 'd', 'e']) {
    pages[`${quiet}${name}`] = rss(name, items(name))
    await phone.client.call('feeds.add', { url: `${quiet}${name}` })
  }
  for (const device of [phone, browser]) device.pass(8 * 24 * 60)
  const answer = dropbox.http
  let uploads = 0
  dropbox.http = (url, options) =>
    url.endsWith('/2/files/upload') && ++uploads > 3
      ? Promise.reject(new Error('fetch failed'))
      : answer(url, options)
  await share(phone).catch(() => {})
  dropbox.http = answer
  const parts = startsIn(dropbox).filter((name) => name !== first)
  expect(parts.length).toBeGreaterThan(0)
  for (const device of [phone, browser]) device.pass(60)
  await share(phone)
  const names = startsIn(dropbox)
  expect(names.some((name) => name === first || parts.includes(name))).toBe(false)
  expect(names).toHaveLength(Number(names[0]?.match(/(\d+)\.start$/)?.[1]))
  // There is room for the newest ones of each.
  const sizes = names.map((name) => dropbox.files.get(name)?.text.length ?? 0)
  expect(Math.max(...sizes)).toBeLessThan(700_000)
  await live(7, phone, browser)
  expect(await titles(browser)).toEqual(
    expect.arrayContaining(['a', 'b', 'c', 'd', 'e'].map((name) => `${name} 0`)),
  )
}, 20_000)

test('a feed that someone follows again gets into the storage, and an empty one is no riddle', async () => {
  const { dropbox, phone, browser, live, pages } = await pairWithNews()
  const [first] = startsIn(dropbox)
  pages[quiet] = rss('Empty', [])
  await phone.client.call('feeds.add', { url: quiet })
  await live(14, phone, browser)
  expect((await feedsOf(browser)).Empty).toMatchObject({ error: null })
  expect((await feedsOf(browser)).Empty?.fetchedAt).toBeTruthy()
  expect(startsIn(dropbox)).toEqual([first])

  // Its articles came to this device when somebody else read them, so none of them is new here.
  const { db } = phone.engine.system
  pages[`${quiet}2`] = rss('Known', [{ title: 'Known for long', age: 24 * 30 }])
  await phone.client.call('feeds.add', { url: `${quiet}2` })
  await db.run("UPDATE feeds SET found_at = 1 WHERE title = 'Known'")
  await live(14, phone, browser)
  expect(startsIn(dropbox)).toHaveLength(1)
  expect(startsIn(dropbox)).not.toEqual([first])
  expect(await titles(browser)).toContain('Known for long')
})

test('a start does not bring back what was wrong with a feed when it was made', async () => {
  const pages: Record<string, string> = {
    [closed]: rss('Works', [{ title: 'Old', age: 24 * 30 }]),
    [quiet]: rss('Breaks', [{ title: 'Older', age: 24 * 40 }]),
    [`${quiet}2`]: rss('Busy', [{ title: 'One' }]),
  }
  const { dropbox, phone, browser, live } = await pair(pages)
  for (const url of Object.keys(pages)) await phone.client.call('feeds.add', { url })
  const works = pages[closed] as string
  delete pages[closed]
  phone.pass(5)
  await phone.client.call('feeds.refresh', {})
  await connect(phone, dropbox)
  // Some other browser wants the files.
  dropbox.files.set(flagName('other', phone.engine.system.now()), {
    id: 'flag',
    text: 'news, please',
    version: 1,
  })
  await live(12, phone)
  expect(startsIn(dropbox)).toHaveLength(1)
  for (const device of [phone, browser]) device.pass(3 * 24 * 60)
  pages[closed] = works
  delete pages[quiet]
  pages[`${quiet}2`] = rss('Busy', [{ title: 'Two' }, { title: 'One' }])
  await phone.client.call('feeds.refresh', {})
  dropbox.files.set(flagName('other', phone.engine.system.now()), {
    id: 'flag',
    text: 'news, please',
    version: 1,
  })
  await live(12, phone)
  expect(startsIn(dropbox)).toHaveLength(1)
  await connect(browser, dropbox)
  await live(3, browser)
  const errorsOf = async (device: Device) =>
    Object.entries(await feedsOf(device)).map(([title, { error }]) => [title, error])
  expect(Object.fromEntries(await errorsOf(phone))).toMatchObject({
    Works: null,
    Breaks: 'The website cannot find this feed.',
  })
  expect(await errorsOf(browser)).toEqual(await errorsOf(phone))
  expect(await titles(browser)).toEqual(['Old', 'Older', 'One', 'Two'])
})

test('a storage without room for the newest articles of all feeds still gets the news', async () => {
  const { dropbox, phone, browser, live, pages, publish } = await pairWithNews()
  const items = (name: string) =>
    Array.from({ length: 9 }, (_, index) => ({
      title: `${name} ${index}`,
      text: long(6000),
      age: 24 * 30,
    }))
  for (const name of ['a', 'b', 'c']) {
    pages[`${quiet}${name}`] = rss(name, items(name))
    await phone.client.call('feeds.add', { url: `${quiet}${name}` })
  }
  for (const device of [phone, browser]) device.pass(9 * 24 * 60)
  await live(3, browser)
  const answer = dropbox.http
  const size = () => [...dropbox.files.values()].reduce((sum, { text }) => sum + text.length, 0)
  dropbox.http = (url, options) => {
    if (!url.endsWith('/2/files/upload') || size() + (options?.body?.length ?? 0) < 700_000)
      return answer(url, options)
    const text = '{"error_summary": "path/insufficient_space/"}'
    return Promise.resolve({ ok: false, status: 409, url, text, headers: new Headers() })
  }
  let uploads = 0
  const { log } = dropbox
  for (const title of ['Two', 'Three', 'Four']) {
    await publish('Two', title)
    await live(6, phone, browser)
    expect(startsIn(dropbox)).toEqual([])
    expect(await titles(browser)).toContain(title)
    uploads = log.filter((line) => line.endsWith('/upload')).length
  }
  // It is not tried again before the next day.
  expect(uploads).toBeLessThan(60)
  dropbox.http = answer
  for (const device of [phone, browser]) device.pass(25 * 60)
  await live(12, phone, browser)
  expect(startsIn(dropbox).length).toBeGreaterThan(1)
}, 20_000)

test('helps out when the device that leaves the news has the first version', async () => {
  const { dropbox, phone, browser, live } = await pair({
    [quiet]: rss('Quiet', [{ title: 'Last month', age: 24 * 30 }]),
  })
  await phone.client.call('feeds.add', { url: quiet })
  await phone.engine.system.db.run('UPDATE feeds SET found_at = NULL')
  for (const device of [phone, browser]) await connect(device, dropbox)
  const text = await pack({ feeds: [], articles: [] })
  let last = ''
  for (let round = 0; round < 8; round++) {
    const now = phone.engine.system.now()
    dropbox.files.delete(last)
    last = pieceName('old', now - 60_000, now)
    dropbox.files.set(last, { id: `old${round}`, text, version: 1 })
    await live(4, phone, browser)
  }
  expect(startsIn(dropbox)).toHaveLength(1)
  expect(await titles(browser)).toEqual(['Last month'])
})

test('nothing stays in the storage when an older version has cleaned up first', async () => {
  const { dropbox, phone, browser, live } = await pairWithNews()
  expect(startsIn(dropbox)).toHaveLength(1)
  for (const device of [phone, browser]) device.pass(15 * 24 * 60)
  for (const name of [...dropbox.files.keys()])
    if (/\.(news|reader)$/.test(name)) dropbox.files.delete(name)
  await live(70, phone)
  expect(startsIn(dropbox)).toEqual([])
})

test('a new storage gets its own start, also when the first try breaks off', async () => {
  let dropbox = createDropbox()
  let isBroken = false
  const hasNews = () => [...dropbox.files.keys()].some((name) => name.endsWith('.news'))
  const pages = { [closed]: rss('Closed', [{ title: 'One' }]) }
  const phone = await setup(pages, { kind: 'phone', clouds }, (url, options) =>
    isBroken && hasNews() && url.endsWith('/upload')
      ? Promise.reject(new TypeError('fetch failed'))
      : dropbox.http(url, options),
  )
  const live = async (minutes: number) => {
    for (let minute = 0; minute < minutes; minute++) {
      phone.pass(1)
      await phone.engine.tick()
    }
  }
  const begin = async () => {
    await connect(phone, dropbox)
    const name = flagName('other', phone.engine.system.now())
    dropbox.files.set(name, { id: 'flag', text: 'news, please', version: 1 })
    await live(12)
  }
  await phone.client.call('feeds.add', { url: closed })
  await begin()
  expect(startsIn(dropbox)).toHaveLength(1)

  dropbox = createDropbox()
  isBroken = true
  await begin()
  expect(hasNews()).toBe(true)
  expect(startsIn(dropbox)).toEqual([])
  isBroken = false
  await live(20)
  expect(startsIn(dropbox)).toHaveLength(1)
})

test('whoever tries a closed feed again gets what is in the storage', async () => {
  const { dropbox, phone, browser } = await pair({ [closed]: rss('Closed', [{ title: 'One' }]) })
  await phone.client.call('feeds.add', { url: closed })
  for (const device of [phone, browser]) await connect(device, dropbox)
  await share(browser)
  phone.pass(6)
  await phone.client.call('sync.now', {})
  await share(phone)
  const id = (await feedsOf(browser)).Closed?.id as string
  expect(await browser.client.call('feeds.refresh', { id })).toMatchObject({ added: 1, broken: [] })
})

test('a browser looks again soon when it found something, because more may be on its way', async () => {
  const { dropbox, phone, browser, publish } = await pairWithNews()
  await publish('Two')
  phone.pass(5)
  await share(phone)
  browser.pass(5)
  const looks = async () => {
    dropbox.log.length = 0
    await share(browser)
    browser.pass(1)
    return dropbox.log.length > 0
  }
  expect(await looks()).toBe(true)
  expect(await titles(browser)).toContain('Two')
  expect([await looks(), await looks(), await looks()]).toEqual([true, false, false])
})

test('a clock that is far ahead fills no storage', async () => {
  const { dropbox, phone, browser, live, publish } = await pairWithNews()
  const ahead = await setup(phone.pages, { kind: 'desktop', clouds }, dropbox.http)
  ahead.pass(7 + 5 * 60)
  await connect(ahead, dropbox)
  await ahead.engine.tick()
  for (let hour = 0; hour < 12; hour++) {
    await publish(...Array.from({ length: hour }, (_, index) => `${index}`))
    ahead.pass(63)
    await live(60, phone)
    await ahead.engine.tick()
  }
  expect(piecesIn(dropbox).length).toBeLessThan(4)
  await browser.client.call('feeds.refresh', {})
  expect(await titles(browser)).toHaveLength(12)
})

test('a refused password is not sent again for the news', async () => {
  const { dropbox, phone, browser } = await pairWithNews()
  dropbox.revoke()
  for (const device of [phone, browser]) {
    device.pass(30)
    await device.client.call('sync.now', {})
    dropbox.log.length = 0
    device.pass(6)
    await share(device)
    expect(dropbox.log).toEqual([])
  }
})

test('after two weeks without a browser, nothing of it stays in the storage', async () => {
  const { dropbox, phone, browser, live } = await pairWithNews()
  const flags = () => [...dropbox.files.keys()].filter((name) => name.endsWith('.reader'))
  expect(flags()).toHaveLength(1)
  for (const device of [phone, browser]) device.pass(15 * 24 * 60)
  await live(7, phone)
  expect([...flags(), ...piecesIn(dropbox)]).toEqual([])
})

test('finds what is new without going through all articles', async () => {
  const { phone, live } = await pairWithNews()
  const { db } = phone.engine.system
  const all = vi.spyOn(db, 'all')
  await live(6, phone)
  const [sql, params] = all.mock.calls.find(([sql]) => /^SELECT 1 FROM articles/.test(sql)) ?? []
  const plan = await db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
  expect(plan[0]?.detail).toBe('SEARCH a USING COVERING INDEX articles_by_arrival (fetched_at>?)')
})
