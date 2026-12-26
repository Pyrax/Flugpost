import { expect, test } from 'vitest'
import { type Host, ShutOutError } from '../src/index.ts'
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
  const phone = await setup(pages, { kind: 'phone', clouds, ...host }, dropbox.http)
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
  // Random letters, because others would take next to no room.
  const long = (title: string) =>
    `${title}</p><p>${Array.from({ length: 40_000 }, () => Math.random().toString(36).slice(2, 9)).join(' ')}`
  for (const title of ['Two', 'Three', 'Four']) {
    await publish(long(title))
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
    feeds: [{ id: 'a', title: 'Ä', site: null, icon: null, error: null }],
    articles: [],
  }
  expect(await unpack(await pack(news))).toEqual(news)
  for (const text of ['', '{}', '{"format":"flugpost-news","version":2,"gz":""}'])
    expect(await unpack(text)).toBeUndefined()
  const broken = JSON.parse(await pack(news))
  expect(await unpack(JSON.stringify({ ...broken, gz: broken.gz.slice(0, 30) }))).toBeUndefined()
})
