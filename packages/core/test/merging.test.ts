import { expect, onTestFinished, test, vi } from 'vitest'
import { createUser } from '../src/accounts.ts'
import { forUser } from '../src/context.ts'
import { createEngine } from '../src/index.ts'
import { alertAboutTitles } from '../src/judging.ts'
import { migrations } from '../src/schema.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { createWebdav } from './services.ts'
import { type Item, redirected, rss, setup, start } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const beta = 'https://beta.example/feed'
const hour = 60
const day = 24 * hour
const place = {
  kind: 'webdav',
  user: 'ada',
  password: 'app password',
  url: 'https://cloud.example/dav',
} as const

/** Devices that share a storage. Each has the same websites in reach and a clock of its own. */
function shared(items: Item[] = [{ title: 'One' }, { title: 'Two' }]) {
  const storage = createWebdav()
  const pages = { [alpha]: rss('Alpha', items), [beta]: rss('Beta', [{ title: 'Three' }]) }
  const device = async (kind: 'phone' | 'desktop' = 'phone') => {
    const one = await setup(pages, { kind }, storage.http)
    const { client } = one
    return {
      ...one,
      pages,
      sync: async () =>
        expect(await client.call('sync.now', {})).toMatchObject({ error: undefined }),
      connect: () => client.call('sync.connect', place),
      titles: async (view: 'all' | 'unread' = 'all') =>
        (await client.call('articles.list', { view })).articles.map(({ title }) => title),
      idOf: async (name: string) => {
        const { articles } = await client.call('articles.list', { limit: 100 })
        return articles.find(({ title }) => title === name)?.id as string
      },
    }
  }
  return { storage, device }
}
type Device = Awaited<ReturnType<ReturnType<typeof shared>['device']>>

/** Both devices have the feed and everything of each other. */
async function pair(items?: Item[]) {
  const { storage, device } = shared(items)
  const [laptop, phone] = [await device('desktop'), await device()]
  await laptop.client.call('feeds.add', { url: alpha })
  for (const one of [laptop, phone]) await one.connect()
  await phone.engine.tick()
  const rounds = async () => {
    for (const one of [laptop, phone, laptop, phone]) await one.sync()
  }
  const passAll = (minutes: number) => {
    for (const { pass } of [laptop, phone]) pass(minutes)
  }
  return { storage, device, laptop, phone, rounds, passAll }
}

const stateOf = async ({ client }: Device, id: string) => {
  const { read, bookmarked, noteText } = await client.call('articles.get', { id })
  return { read, bookmarked, noteText }
}

test.each([
  ['of a phone', false],
  ['of an iPhone that stood still in the middle of a sync', true],
])('what was read on another device is no news in a round %s', async (_, isShort) => {
  const { storage, laptop, phone, passAll } = await pair()
  await phone.client.call('settings.update', {
    notifications: { enabled: true, quiet: false },
    digests: { daily: false },
  })
  await phone.engine.tick()
  const items = [{ title: 'Four', age: -30 }, { title: 'Five', age: -30 }, { title: 'One' }]
  laptop.pages[alpha] = rss('Alpha', items)
  let breakOff = () => {}
  if (isShort) {
    storage.pause = new Promise((_, refuse) => {
      breakOff = () => refuse(new TypeError('fetch failed'))
    })
    passAll(hour)
    const before = storage.log.length
    void phone.engine.tick(true)
    await expect.poll(() => storage.log.length).toBeGreaterThan(before)
    storage.pause = undefined
  }
  passAll(31 * hour)
  await laptop.client.call('feeds.refresh', {})
  await laptop.client.call('articles.markAllRead', {})
  await laptop.sync()
  // A website that gives no answer holds up neither the sync nor what comes after it.
  const round = phone.engine.tick(isShort)
  if (isShort) {
    // It goes on by itself too, for the pauses in which the engine lets others have their turn.
    vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true })
    onTestFinished(() => void vi.useRealTimers())
    // The connection was lost, and a new one takes its time. The last moments pass at their real speed.
    storage.pause = new Promise((done) => setTimeout(done, 5000))
    breakOff()
    await expect.poll(() => phone.titles('unread')).toContain('Five')
    await vi.advanceTimersByTimeAsync(4800)
  }
  await round
  expect(await phone.titles('unread')).toEqual([])
  expect(await phone.client.call('notices.list', {})).toEqual([])
})

test('reading an article on one device leaves the bookmark and the note of another alone', async () => {
  const { laptop, phone, rounds, passAll } = await pair()
  const [one, two] = [await laptop.idOf('One'), await laptop.idOf('Two')]
  await phone.client.call('articles.mark', { ids: [one], bookmarked: true })
  await phone.client.call('articles.note', { id: two, text: 'Remember this' })
  passAll(5)
  await laptop.client.call('articles.track', { id: one, seconds: 3 })
  await laptop.client.call('articles.markAllRead', {})
  await rounds()
  for (const device of [laptop, phone]) {
    expect(await stateOf(device, one)).toEqual({ read: true, bookmarked: true, noteText: '' })
    expect(await stateOf(device, two)).toMatchObject({ read: true, noteText: 'Remember this' })
  }

  // Also the note and the bookmark of the same article, and what is removed stays removed.
  passAll(5)
  await phone.client.call('articles.note', { id: one, text: 'Also this' })
  passAll(5)
  await laptop.client.call('articles.mark', { ids: [one], bookmarked: false })
  await phone.client.call('articles.mark', { ids: [one], read: false })
  await rounds()
  for (const device of [laptop, phone])
    expect(await stateOf(device, one)).toEqual({
      read: false,
      bookmarked: false,
      noteText: 'Also this',
    })
  passAll(5)
  await laptop.client.call('articles.note', { id: one, text: '' })
  await phone.client.call('articles.track', { id: one, seconds: 3 })
  await rounds()
  for (const device of [laptop, phone]) expect((await stateOf(device, one)).noteText).toBe('')

  // Leaving an article only adds to its time. Whether it is read was chosen on the other device.
  await phone.client.call('articles.mark', { ids: [one], read: true })
  passAll(5)
  await laptop.client.call('articles.track', { id: one, seconds: 40 })
  await rounds()
  for (const device of [laptop, phone]) {
    expect(await stateOf(device, one)).toMatchObject({ read: true })
    const sql = 'SELECT seconds FROM marks WHERE article_id = ?'
    expect(await device.engine.system.db.all(sql, [one])).toEqual([{ seconds: 46 }])
  }
})

const stories = Array.from({ length: 12 }, (_, index) => ({
  title: `Story ${index}`,
  age: 1 + index * 48,
}))

test('what was read on another device raises no alert, whichever comes first', async () => {
  const { laptop, phone, rounds, passAll } = await pair()
  const spec = { terms: ['train'], maxPerDay: 5 }
  await laptop.client.call('rules.save', { kind: 'alert', name: 'Trains', spec })
  await rounds()
  const alerts = async (status: 'new' | 'any') =>
    (await phone.client.call('notices.list', { status })).map(({ title }) => title)
  const items = [{ title: 'One' }]
  const readOnLaptop = async (title: string) => {
    items.unshift({ title })
    laptop.pages[alpha] = rss('Alpha', items)
    passAll(3 * hour)
    if (title === 'A night train') await phone.client.call('feeds.refresh', {})
    expect(await alerts('new')).toEqual(title === 'A night train' ? [title] : [])
    await laptop.client.call('feeds.refresh', {})
    await laptop.client.call('articles.mark', { ids: [await laptop.idOf(title)], read: true })
    await rounds()
  }
  const bell = async () => (await phone.client.call('feeds.list', {})).alerts
  await readOnLaptop('A night train')
  expect(await alerts('new')).toEqual([])
  expect(await bell()).toBe(0)
  await readOnLaptop('A fast train')
  await phone.client.call('feeds.refresh', {})
  expect(await alerts('new')).toEqual([])
  expect(await bell()).toBe(0)
  expect((await alerts('any')).sort()).toEqual(['A fast train', 'A night train'])
})

test('opening an article that was old when its feed was added counts on all devices', async () => {
  const { laptop, phone, rounds, passAll } = await pair(stories)
  const id = await laptop.idOf('Story 9')
  passAll(5)
  await laptop.client.call('articles.track', { id, seconds: 40 })
  await rounds()
  const { daily } = await phone.client.call('stats.reading', {})
  expect(daily).toMatchObject([{ opened: 1, seconds: 40 }])
})

test('a device that follows the same feed already takes nothing away', async () => {
  const { device } = shared(stories)
  const [laptop, phone] = [await device('desktop'), await device()]
  await laptop.client.call('feeds.add', { url: alpha })
  const id = await laptop.idOf('Story 9')
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true, read: false })
  await laptop.client.call('articles.note', { id, text: 'Remember this' })
  await laptop.connect()
  for (const { pass } of [laptop, phone]) pass(2 * day)
  await phone.client.call('feeds.add', { url: alpha })
  await phone.connect()
  for (const one of [laptop, phone, laptop]) await one.sync()
  for (const one of [laptop, phone])
    expect(await stateOf(one, id)).toEqual({
      read: false,
      bookmarked: true,
      noteText: 'Remember this',
    })
})

test.each([
  'stays as it is',
  'is removed and followed again on the second one',
  'gets another name on the second one',
])('a feed that two devices follow without knowing of each other: %s', async (what) => {
  const { device } = shared()
  const [laptop, phone] = [await device('desktop'), await device()]
  const follow = async ({ client }: Device, name: string) => {
    const { id: folderId } = await client.call('folders.add', { name })
    return client.call('feeds.add', { url: alpha, folderId })
  }
  const { id } = await follow(laptop, 'Football')
  const options = { fullText: true, ai: { instructions: 'Only the results' } }
  laptop.pass(5)
  await laptop.client.call('feeds.update', { id, title: 'My name', options })
  await laptop.connect()
  for (const { pass } of [laptop, phone]) pass(60 * day)
  await follow(phone, 'News')
  phone.pass(5)
  if (what.startsWith('is removed')) {
    await phone.client.call('feeds.remove', { id })
    phone.pass(5)
    await phone.client.call('feeds.add', { url: alpha })
  }
  const isChanged = what.startsWith('gets another name')
  if (isChanged) await phone.client.call('feeds.update', { id, title: 'Another name' })
  // The laptop is broken by now, or it is not.
  await phone.connect()
  const feedOf = async ({ client }: Device) => {
    const { folders, feeds } = await client.call('feeds.list', {})
    const [feed] = feeds
    return {
      title: feed?.title,
      folder: folders.find((folder) => folder.id === feed?.folderId)?.name,
      options: feed?.options,
    }
  }
  const wanted = {
    title: isChanged ? 'Another name' : 'My name',
    folder: 'Football',
    options,
  }
  expect(await feedOf(phone)).toMatchObject(wanted)
  for (const one of [laptop, phone, laptop, phone]) await one.sync()
  for (const one of [laptop, phone]) expect(await feedOf(one)).toMatchObject(wanted)
})

test('a feed that is followed again on another device has the same unread articles on both', async () => {
  const items = Array.from({ length: 12 }, (_, age) => ({ title: `Story ${age}`, age: age * 24 }))
  const { laptop, phone, rounds, passAll } = await pair(items)
  await rounds()
  const [feed] = (await phone.client.call('feeds.list', {})).feeds
  passAll(10 * day)
  await phone.client.call('feeds.remove', { id: feed?.id ?? '' })
  await rounds()
  passAll(5 * hour)
  await laptop.client.call('feeds.add', { url: alpha })
  await rounds()
  // All are older than a week by now, so only the latest five are for reading.
  const latest = [0, 1, 2, 3, 4].map((age) => `Story ${age}`)
  for (const { titles } of [laptop, phone]) expect(await titles('unread')).toEqual(latest)
})

test.each([
  ['is followed again, and only what comes later is news', 'feeds.add', []],
  ['is back because someone took that back', 'feeds.restore', ['A night train']],
] as const)('a feed that was removed on all devices %s', async (_, command, between) => {
  const { device } = shared()
  const [laptop, phone] = [await device('desktop'), await device()]
  const devices = [laptop, phone]
  const passAll = (minutes: number) => {
    for (const { pass } of devices) pass(minutes)
  }
  const rounds = async () => {
    for (const one of [...devices, ...devices]) await one.sync()
  }
  // Both follow it on their own, so each has another time for that.
  const { id } = await phone.client.call('feeds.add', { url: alpha })
  passAll(2 * hour)
  await laptop.client.call('feeds.add', { url: alpha })
  const spec = { terms: ['train'], maxPerDay: 5 }
  await laptop.client.call('rules.save', { kind: 'alert', name: 'Trains', spec })
  for (const { client, engine, connect } of devices) {
    await connect()
    await client.call('settings.update', { notifications: { enabled: true, quiet: false } })
    await engine.tick()
  }
  await rounds()
  const items = [{ title: 'One' }, { title: 'Two' }]
  const publish = (title: string) => {
    items.unshift({ title })
    laptop.pages[alpha] = rss('Alpha', items)
  }
  /** What each device has rung for after its next visit. */
  const told = async () => {
    for (const { client, engine } of devices) {
      passAll(3 * hour)
      await client.call('feeds.refresh', {})
      await engine.tick()
    }
    return Promise.all(
      devices.map(async ({ client }) => {
        const notices = await client.call('notices.list', {})
        return {
          alerts: notices.filter(({ kind }) => kind === 'alert').map(({ title }) => title),
          news: notices.filter(({ kind }) => kind === 'news').length,
        }
      }),
    )
  }
  await laptop.client.call('feeds.remove', { id })
  await rounds()
  passAll(5 * hour)
  publish('A night train')
  await laptop.client.call(command, command === 'feeds.add' ? { url: alpha } : { id })
  await rounds()
  const first = { alerts: between, news: between.length }
  expect(await told()).toEqual([first, first])
  for (const { titles } of devices) expect(await titles('unread')).toContain('A night train')
  publish('A fast train')
  const second = { alerts: ['A fast train', ...between], news: between.length + 1 }
  expect(await told()).toEqual([second, second])
})

test('a device that has not heard of a removal does not make its undo quiet', async () => {
  const { device } = shared()
  const [phone, laptop] = [await device(), await device('desktop')]
  const { id } = await phone.client.call('feeds.add', { url: alpha })
  for (const { pass } of [laptop, phone]) pass(2 * hour)
  await laptop.client.call('feeds.add', { url: alpha })
  const spec = { terms: ['train'], maxPerDay: 5 }
  await phone.client.call('rules.save', { kind: 'alert', name: 'Trains', spec })
  for (const one of [phone, laptop]) await one.connect()
  for (const one of [phone, laptop, phone]) await one.sync()
  await phone.client.call('feeds.remove', { id })
  // The bookmark brings its feed along.
  await laptop.client.call('articles.mark', { ids: [await laptop.idOf('One')], bookmarked: true })
  for (const one of [laptop, phone]) await one.sync()
  expect((await phone.client.call('feeds.list', {})).feeds).toEqual([])
  await phone.client.call('feeds.restore', { id })
  phone.pages[alpha] = rss('Alpha', [{ title: 'A night train' }, { title: 'One' }])
  phone.pass(3 * hour)
  await phone.client.call('feeds.refresh', {})
  expect(await phone.client.call('notices.list', {})).toMatchObject([{ title: 'A night train' }])
})

test('a feed that is followed again keeps its new address and its articles on the other device', async () => {
  const moved = 'https://moved.example/feed'
  const page = (mark: string, ...titles: string[]) =>
    rss(
      'Alpha',
      titles.map((title) => ({ title, guid: `${title}${mark}` })),
    ).replace(/(site\.example\/\w+)%23\d/g, '$1')
  const web: Record<string, string> = { [moved]: page('#1', 'One', 'Two') }
  const storage = createWebdav()
  let isMoved = true
  const device = (kind: 'phone' | 'desktop') =>
    setup(web, { kind }, (url, options) =>
      url === alpha && isMoved ? redirected(moved, web[moved], true) : storage.http(url, options),
    )
  const [laptop, phone] = [await device('desktop'), await device('phone')]
  const rounds = async () => {
    for (const { client } of [laptop, phone, laptop, phone]) await client.call('sync.now', {})
  }
  const visit = async () => {
    for (const { client, pass } of [laptop, phone]) {
      pass(3 * hour)
      await client.call('feeds.refresh', {})
    }
  }
  // From a list of the time before its website moved.
  const file = { opml: `<opml><body><outline text="Alpha" xmlUrl="${alpha}"/></body></opml>` }
  await laptop.client.call('feeds.import', file)
  const id = (await laptop.client.call('feeds.list', {})).feeds[0]?.id as string
  for (const { client } of [laptop, phone]) await client.call('sync.connect', place)
  await visit()
  await phone.client.call('articles.markAllRead', {})

  // Its website no longer leads there from the first address, and gives everything other ids.
  isMoved = false
  web[moved] = page('#2', 'One', 'Two')
  await laptop.client.call('feeds.remove', { id })
  await rounds()
  for (const { pass } of [laptop, phone]) pass(hour)
  await laptop.client.call('feeds.import', file)
  await rounds()
  await visit()
  await rounds()
  await visit()
  for (const { client } of [laptop, phone]) {
    expect((await client.call('feeds.list', {})).feeds).toMatchObject([{ error: null }])
    const { articles } = await client.call('articles.list', {})
    expect(articles.map(({ title, read }) => [title, read])).toEqual([
      ['One', true],
      ['Two', true],
    ])
  }
})

/** One article for each day of the three weeks before. */
const daily = Array.from({ length: 24 }, (_, age) => ({ title: `Story ${age}`, age: age * 24 }))
const latest = [0, 1, 2, 3, 4].map((age) => `Story ${age}`)
const feedId = async ({ client }: Device) =>
  (await client.call('feeds.list', {})).feeds[0]?.id as string

test.each([
  ['for a moment', 5],
  ['for days', 2 * day],
  ['for weeks', 20 * day],
])(
  'a device that was offline %s while a feed was removed and followed again has the same unread articles',
  async (_, away) => {
    const { laptop, phone, rounds, passAll } = await pair(daily)
    await rounds()
    passAll(20 * day)
    const id = await feedId(laptop)
    const kept = await phone.idOf('Story 6')
    await laptop.client.call('feeds.remove', { id })
    passAll(away)
    await laptop.client.call('feeds.add', { url: alpha })
    passAll(5)
    // Its last change of the feed is later than all that the laptop did with it.
    await phone.client.call('feeds.update', { id, title: 'My name' })
    await phone.client.call('articles.mark', { ids: [kept], read: false })
    expect(await phone.titles('unread')).toHaveLength(8)
    await rounds()
    // What someone marked as unread stays so.
    const wanted = [...latest, 'Story 6']
    for (const one of [laptop, phone]) {
      expect(await one.titles('unread')).toEqual(wanted)
      await one.client.call('feeds.refresh', {})
      expect(await one.titles('unread')).toEqual(wanted)
    }
  },
)

test('a device that missed that a feed was followed again rings only for what came after that', async () => {
  const { laptop, phone, rounds, passAll } = await pair(daily)
  const spec = { terms: ['news'], maxPerDay: 50 }
  await laptop.client.call('rules.save', { kind: 'alert', name: 'News', spec })
  await rounds()
  for (const { client, engine } of [laptop, phone]) {
    await client.call('settings.update', { notifications: { enabled: true, quiet: false } })
    await engine.tick()
  }
  passAll(hour)
  await laptop.client.call('feeds.remove', { id: await feedId(laptop) })
  passAll(30 * day)
  const between = Array.from({ length: 30 }, (_, index) => ({
    title: `News ${index}`,
    age: (index - 30) * 24 + 1,
  }))
  laptop.pages[alpha] = rss('Alpha', [...between, ...daily])
  await laptop.client.call('feeds.add', { url: alpha })
  passAll(2 * day)
  const last = { title: 'Last news', age: -32 * 24 + 1 }
  laptop.pages[alpha] = rss('Alpha', [last, ...between, ...daily])
  const unread = ['Last news', ...[0, 1, 2, 3, 4, 5, 6].map((index) => `News ${index}`)]
  for (const { sync, titles, client, engine } of [laptop, phone]) {
    await sync()
    await client.call('feeds.refresh', {})
    await engine.tick()
    expect(await titles('unread')).toEqual(unread)
    const notices = await client.call('notices.list', {})
    const rung = notices.filter(({ kind }) => kind !== 'summary').map(({ title }) => title)
    expect(rung.toSorted()).toEqual(['1 new article', 'Last news'])
  }
})

test.each([
  ['from a weekly blog', (items: Item[]) => rss('Alpha', items)],
  ['without dates', (items: Item[]) => rss('Alpha', items).replace(/<pubDate>.*?<.pubDate>/g, '')],
])(
  'what comes %s after a feed was followed again leaves the older articles alone',
  async (_, page) => {
    const { laptop, phone, rounds, passAll } = await pair()
    const items = Array.from({ length: 9 }, (_, week) => ({
      title: `Old ${week}`,
      age: week * 168,
    }))
    laptop.pages[beta] = page(items)
    const { id } = await laptop.client.call('feeds.add', { url: beta })
    await rounds()
    await phone.client.call('feeds.refresh', {})
    passAll(hour)
    await laptop.client.call('feeds.remove', { id })
    passAll(5)
    await laptop.client.call('feeds.add', { url: beta })
    const unread = async ({ client }: Device) =>
      (await client.call('articles.list', { feedId: id, view: 'unread' })).articles.map(
        ({ title }) => title,
      )
    const old = [0, 1, 2, 3, 4].map((week) => `Old ${week}`)
    expect(await unread(laptop)).toEqual(old)
    for (let week = 1; week <= 6; week++) {
      passAll(7 * day)
      items.unshift({ title: `New ${week}`, age: -week * 168 })
      laptop.pages[beta] = page(items)
      // The phone looks for news as well, but its storage cannot be reached.
      for (const one of week < 4 ? [laptop, phone] : [laptop])
        await one.client.call('feeds.refresh', {})
    }
    await rounds()
    await phone.client.call('feeds.refresh', {})
    const all = [6, 5, 4, 3, 2, 1].map((week) => `New ${week}`)
    for (const one of [laptop, phone]) expect(await unread(one)).toEqual([...all, ...old])
  },
)

test.each([
  [
    'was followed on another device as well, and removed there by mistake',
    ['feeds.add', 'connect', 'feeds.remove', 'feeds.restore'],
  ],
  [
    'was followed again on another device before that came',
    ['feeds.add', 'feeds.remove', 'feeds.add', 'connect'],
  ],
  [
    'is in the export of someone who followed it again',
    ['feeds.add', 'feeds.remove', 'feeds.add', 'export'],
  ],
] as const)('a feed that %s keeps its unread articles', async (_, steps) => {
  const { device } = shared(daily)
  const [laptop, phone] = [await device('desktop'), await device()]
  const { id } = await laptop.client.call('feeds.add', { url: alpha })
  await laptop.connect()
  const unread = await laptop.titles('unread')
  expect(unread).toHaveLength(8)
  for (const { pass } of [laptop, phone]) pass(20 * day)
  let isConnected = false
  for (const step of steps) {
    if (step === 'connect') {
      await phone.connect()
      isConnected = true
    } else if (step === 'export') {
      const data = await phone.client.call('data.export', {})
      await laptop.client.call('data.import', { data })
    } else await phone.client.call(step, step === 'feeds.add' ? { url: alpha } : { id })
    for (const { pass } of [laptop, phone]) pass(5)
    if (isConnected) for (const one of [phone, laptop, phone, laptop]) await one.sync()
  }
  expect(await laptop.titles('unread')).toEqual(unread)
})

test.each([
  ['the first one', false],
  ['a new one', true],
])(
  'a device that missed a removal hears of it when the feed is followed again on %s',
  async (_, isNew) => {
    const { laptop, phone, rounds, passAll, device } = await pair(daily)
    await rounds()
    passAll(20 * day)
    // It passes the feed on as it was before, when it is the first to read the other files.
    const tablet = await device()
    tablet.pass(20 * day)
    if (!isNew) await tablet.connect()
    for (const { pass } of [laptop, phone, tablet]) pass(5)
    await laptop.client.call('feeds.remove', { id: await feedId(laptop) })
    await laptop.sync()
    if (!isNew) await phone.sync()
    for (const { pass } of [laptop, phone, tablet]) pass(hour)
    await (isNew ? tablet : laptop).client.call('feeds.add', { url: alpha })
    if (isNew) await tablet.connect()
    const devices = [laptop, tablet, phone]
    for (const { pass } of devices) pass(5)
    for (const one of [...devices, ...devices]) {
      await one.sync()
      await one.client.call('feeds.refresh', {})
    }
    for (const { titles } of devices) expect(await titles('unread')).toEqual(latest)
  },
)

test.each([
  ['the other one could not reach another storage', 'laptop', 'another'],
  ['the other one has connected again', 'laptop', 'again'],
  ['it has connected again', 'phone', 'again'],
  ['the feed was set aside after that, and comes back there', 'phone', 'aside'],
] as const)(
  'a device that missed that a feed was followed again learns of it also when %s',
  async (_, name, step) => {
    const { laptop, phone, rounds, passAll } = await pair(daily)
    await rounds()
    passAll(20 * day)
    const id = await feedId(laptop)
    await laptop.client.call('feeds.remove', { id })
    passAll(5)
    await laptop.client.call('feeds.add', { url: alpha })
    passAll(5)
    const one = name === 'laptop' ? laptop : phone
    if (step === 'another') {
      const other = { ...place, url: 'https://other.example/dav' }
      await expect(one.client.call('sync.connect', other)).rejects.toThrow()
    } else if (step === 'again') {
      await one.client.call('sync.disconnect', {})
      await one.connect()
    } else {
      await laptop.client.call('feeds.setAside', { id })
      await rounds()
      passAll(5)
      await phone.client.call('feeds.restore', { id })
    }
    await rounds()
    for (const { titles } of [laptop, phone]) expect(await titles('unread')).toEqual(latest)
  },
)

test('a device that moves to the storage of someone else brings no removal from before', async () => {
  const { storage, device, pages } = { ...shared(daily), pages: { [alpha]: rss('Alpha', daily) } }
  const work = createWebdav()
  const laptop = await device('desktop')
  const phone = await setup(pages, { kind: 'phone' }, (url, options) => {
    const headers = { ...options?.headers, Authorization: `Basic ${btoa('ada:app password')}` }
    const isAda = options?.headers?.Authorization === headers.Authorization
    return isAda ? storage.http(url, options) : work.http(url, { ...options, headers })
  })
  await laptop.client.call('feeds.add', { url: alpha })
  await laptop.connect()
  const unread = await laptop.titles('unread')
  const { id } = await phone.client.call('feeds.add', { url: alpha })
  await phone.client.call('sync.connect', { ...place, user: 'work' })
  for (const { pass } of [laptop, phone]) pass(20 * day)
  await phone.client.call('feeds.remove', { id })
  phone.pass(5)
  await phone.client.call('feeds.add', { url: alpha })
  phone.pass(5)
  // Both have the same host, so only the name tells them apart.
  await phone.client.call('sync.connect', place)
  await phone.client.call('sync.now', {})
  await laptop.sync()
  expect(await laptop.titles('unread')).toEqual(unread)
})

test('an article that is dated with the day is news also on the day of following its feed again', async () => {
  const { client, engine, pass, pages } = await setup({ [alpha]: rss('Alpha', daily) })
  await client.call('settings.update', {
    notifications: { enabled: true, quiet: false },
    digests: { daily: false },
  })
  const { id } = await client.call('feeds.add', { url: alpha })
  await engine.tick()
  await client.call('feeds.remove', { id })
  pass(day)
  await client.call('feeds.add', { url: alpha })
  await engine.tick()
  pass(3 * hour)
  pages[alpha] = rss('Alpha', [{ title: 'Today', age: -12 }, ...daily])
  await client.call('feeds.refresh', {})
  await engine.tick()
  expect(await client.call('notices.list', {})).toMatchObject([
    { title: '1 new article', body: expect.stringContaining('Today') },
  ])
})

test.each([20, 130])(
  'who follows a feed again on a server after %i days has five older articles, and hears of new ones',
  async (days) => {
    const weekly = Array.from({ length: 9 }, (_, week) => ({
      title: `Old ${week}`,
      age: week * 168,
    }))
    const { engine, pages, pass } = await setup({ [alpha]: rss('Alpha', weekly) })
    const person = async (name: string) =>
      engine.client(await createUser(engine.system, { name, role: 'member' }), 'member')
    const [ada, ben] = [await person('Ada'), await person('Ben')]
    const spec = { terms: ['new'], maxPerDay: 5 }
    await ada.call('rules.save', { kind: 'alert', name: 'New', spec })
    const { id } = await ada.call('feeds.add', { url: alpha })
    await ben.call('feeds.add', { url: alpha })
    await ada.call('feeds.remove', { id })
    pass(days * day)
    await ben.call('feeds.refresh', {})
    pass(5)
    await ada.call('feeds.add', { url: alpha })
    pass(3 * hour)
    // The website dates the second one before it was followed again, but the last visit did not find it.
    const news = [
      { title: 'New 1', age: -days * 24 - 2 },
      { title: 'New 2', age: -days * 24 + 1 },
    ]
    pages[alpha] = rss('Alpha', [...news, ...weekly])
    await ben.call('feeds.refresh', {})
    const { articles } = await ada.call('articles.list', { view: 'unread' })
    const titles = ['New 1', 'New 2', 'Old 0', 'Old 1', 'Old 2', 'Old 3']
    expect(articles.map(({ title }) => title)).toEqual(titles)
    const alerts = await ada.call('notices.list', {})
    expect(alerts.map(({ title }) => title).toSorted()).toEqual(['New 1', 'New 2'])
  },
)

test('following a feed of events again leaves as many unread as the first time', async () => {
  const items = Array.from({ length: 15 }, (_, index) => ({
    title: `Event ${index}`,
    age: (index - 6) * 240 + 200,
  }))
  const { client, engine, pass } = await setup({ [alpha]: rss('Alpha', items) }, {}, (url) => {
    // The website takes a moment, and dates in the future count as now.
    if (url === alpha) pass(0.05)
    return undefined
  })
  const unread = async () =>
    (await client.call('articles.list', { view: 'unread' })).articles.map(({ title }) => title)
  const { id } = await client.call('feeds.add', { url: alpha })
  const first = await unread()
  expect(first).toHaveLength(6)
  await client.call('feeds.remove', { id })
  pass(day)
  await engine.prune()
  await client.call('feeds.add', { url: alpha })
  expect((await unread()).toSorted()).toEqual(first.toSorted())
})

test('a phone learns when a group of a server gives a feed back, but not when only the group changes', async () => {
  const pages = { [alpha]: rss('Alpha', daily) }
  const [server, phone] = [await setup(pages), await setup(pages, { kind: 'phone' })]
  const { engine } = server
  const owner = engine.client(
    await createUser(engine.system, { name: 'Ada', role: 'owner' }),
    'owner',
  )
  const { id } = await owner.call('accounts.invite', { name: 'Ben' })
  const ben = engine.client(id, 'member')
  const { id: feed } = await owner.call('feeds.add', { url: alpha })
  const passAll = async (minutes: number) => {
    for (const { pass } of [server, phone]) pass(minutes)
    const data = await phone.client.call('data.export', {})
    await phone.client.call('sync.exchange', { data: await ben.call('sync.exchange', { data }) })
  }
  const unread = () =>
    Promise.all(
      [ben, phone.client].map(
        async ({ call }) => (await call('articles.list', { view: 'unread' })).articles.length,
      ),
    )
  const group = { name: 'Office', members: [id], feeds: [feed] }
  const { id: office } = await owner.call('groups.save', group)
  await passAll(5)
  await phone.client.call('feeds.refresh', {})
  await passAll(20 * day)
  expect(await unread()).toEqual([8, 8])
  const { id: security } = await owner.call('groups.save', { ...group, name: 'Security' })
  await owner.call('groups.save', { ...group, id: office, members: [] })
  await passAll(5)
  expect((await ben.call('feeds.list', {})).folders).toMatchObject([{ name: 'Security' }])
  expect(await unread()).toEqual([8, 8])
  await owner.call('groups.save', { ...group, id: security, name: 'Security', members: [] })
  for (const { pass } of [server, phone]) pass(hour)
  await owner.call('groups.save', { ...group, id: security, name: 'Security' })
  await passAll(5)
  expect(await unread()).toEqual([5, 5])
})

test.each([
  ['when it went fast', false],
  ['when the server was updated only after that', true],
])(
  'a server and what syncs with it learn that a feed was followed again, also %s',
  async (_, isUpdated) => {
    const pages = { [alpha]: rss('Alpha', daily) }
    const server = await setup(pages)
    const [laptop, phone] = [
      await setup(pages, { kind: 'desktop' }),
      await setup(pages, { kind: 'phone' }),
    ]
    const all = [server, laptop, phone]
    const exchange = async ({ client }: typeof phone) => {
      const data = await client.call('data.export', {})
      const answer = await server.client.call('sync.exchange', { data })
      await client.call('sync.exchange', { data: answer })
    }
    const unread = async ({ client }: typeof phone) =>
      (await client.call('articles.list', { view: 'unread' })).articles.map(({ title }) => title)
    const { id } = await laptop.client.call('feeds.add', { url: alpha })
    for (const one of [laptop, phone]) await exchange(one)
    for (const { client } of [server, phone]) await client.call('feeds.refresh', {})
    for (const one of all) expect(await unread(one)).toHaveLength(8)
    for (const { pass } of all) pass(20 * day)
    await laptop.client.call('feeds.remove', { id })
    if (isUpdated) await exchange(laptop)
    laptop.pass(1)
    await laptop.client.call('feeds.add', { url: alpha })
    await exchange(laptop)
    // An older version of the server has kept nothing but the new date.
    if (isUpdated) await server.engine.system.db.run('UPDATE subscriptions SET removed_at = 0')
    for (const one of [laptop, phone]) await exchange(one)
    for (const one of all) expect(await unread(one)).toEqual(latest)
  },
)

test('a folder that was chosen on the second device is better than none on the first', async () => {
  const { device } = shared()
  const [phone, laptop] = [await device(), await device('desktop')]
  await phone.client.call('feeds.add', { url: alpha })
  for (const { pass } of [laptop, phone]) pass(day)
  await laptop.client.call('feeds.import', {
    opml: `<opml><body><outline text="Football"><outline text="My name" xmlUrl="${alpha}"/></outline></body></opml>`,
  })
  for (const one of [phone, laptop]) await one.connect()
  for (const one of [phone, laptop, phone]) await one.sync()
  for (const { client } of [laptop, phone]) {
    const { folders, feeds } = await client.call('feeds.list', {})
    expect(folders).toMatchObject([{ name: 'Football' }])
    expect(feeds).toMatchObject([{ title: 'My name', folderId: folders[0]?.id }])
  }
})

test('a computer that joins last brings its names and folders to all', async () => {
  const { device } = shared()
  const [laptop, phone, tablet] = [await device('desktop'), await device(), await device()]
  const { id: folderId } = await laptop.client.call('folders.add', { name: 'Football' })
  const { id } = await laptop.client.call('feeds.add', { url: alpha })
  laptop.pass(5)
  await laptop.client.call('feeds.update', { id, title: 'My name', folderId })
  for (const one of [phone, tablet]) {
    for (const { pass } of [laptop, phone, tablet]) pass(30 * day)
    await one.client.call('feeds.add', { url: alpha })
    await one.connect()
  }
  await phone.sync()
  await laptop.connect()
  for (const one of [phone, tablet, laptop]) {
    await one.sync()
    expect((await one.client.call('feeds.list', {})).feeds).toMatchObject([
      { title: 'My name', folderId },
    ])
  }
})

test('a new phone believes the computer and not the file of the old phone', async () => {
  const { device } = shared()
  const [old, laptop, fresh] = [await device(), await device('desktop'), await device()]
  const { id } = await old.client.call('feeds.add', { url: alpha })
  for (const one of [old, laptop]) await one.connect()
  for (const { pass } of [laptop, fresh]) pass(30 * day)
  await laptop.client.call('feeds.update', { id, title: 'My name' })
  await laptop.sync()
  await fresh.client.call('feeds.add', { url: alpha })
  await fresh.connect()
  await laptop.sync()
  for (const { client } of [laptop, fresh])
    expect((await client.call('feeds.list', {})).feeds[0]?.title).toBe('My name')
})

test('an export brings the names and folders of feeds that are followed already', async () => {
  const { device } = shared()
  const [old, fresh] = [await device(), await device()]
  const { id } = await old.client.call('feeds.add', { url: alpha })
  old.pass(5)
  await old.client.call('feeds.update', { id, title: 'My name' })
  const data = await old.client.call('data.export', {})
  fresh.pass(60 * day)
  await fresh.client.call('feeds.add', { url: alpha })
  await fresh.client.call('data.import', { data })
  expect((await fresh.client.call('feeds.list', {})).feeds[0]?.title).toBe('My name')
})

test('removing a folder leaves alone what another device did with its feeds', async () => {
  const { device } = shared()
  const [laptop, phone] = [await device('desktop'), await device()]
  const [news, tech] = [
    (await laptop.client.call('folders.add', { name: 'News' })).id,
    (await laptop.client.call('folders.add', { name: 'Tech' })).id,
  ]
  const [first, second] = [
    await laptop.client.call('feeds.add', { url: alpha, folderId: news }),
    await laptop.client.call('feeds.add', { url: beta, folderId: news }),
  ]
  await laptop.connect()
  await phone.connect()
  for (const { pass } of [laptop, phone]) pass(5)
  await phone.client.call('feeds.update', { id: first.id, folderId: tech, title: 'My name' })
  await phone.client.call('feeds.remove', { id: second.id })
  laptop.pass(3)
  await laptop.client.call('folders.remove', { id: news })
  for (const one of [laptop, phone, laptop, phone]) await one.sync()
  for (const { client } of [laptop, phone]) {
    const { folders, feeds } = await client.call('feeds.list', {})
    expect(folders.map(({ name }) => name)).toEqual(['Tech'])
    expect(feeds.map(({ id, folderId, title }) => ({ id, folderId, title }))).toEqual([
      { id: first.id, folderId: tech, title: 'My name' },
    ])
  }
})

test('a folder that was deleted by mistake comes back as it was, on every device', async () => {
  const { laptop, phone, rounds } = await pair()
  const { client } = laptop
  const [news, tech] = [
    (await client.call('folders.add', { name: 'News' })).id,
    (await client.call('folders.add', { name: 'Tech' })).id,
  ]
  const [feed] = (await client.call('feeds.list', {})).feeds
  await client.call('feeds.update', { id: feed?.id ?? '', folderId: news })
  await client.call('folders.update', { id: news, options: { onHome: false } })
  const listOf = async ({ client }: Device) => {
    const { folders, feeds } = await client.call('feeds.list', {})
    return [folders, feeds.map(({ folderId }) => folderId)]
  }
  const before = await listOf(laptop)
  const { feeds } = await client.call('folders.remove', { id: news })
  await rounds()
  expect(await listOf(phone)).toMatchObject([[{ id: tech }], [null]])
  await client.call('folders.restore', { id: news, feeds })
  await rounds()
  for (const one of [laptop, phone]) expect(await listOf(one)).toEqual(before)

  // Another one may have its name by now.
  await client.call('folders.remove', { id: news })
  await client.call('folders.update', { id: tech, name: 'news' })
  await expect(client.call('folders.restore', { id: news, feeds })).rejects.toThrow(
    'You already have a folder with this name.',
  )
})

test('a new order of the folders undoes neither a name nor a removal on another device', async () => {
  const { laptop, phone, rounds, passAll } = await pair()
  const ids: string[] = []
  for (const name of ['News', 'Old', 'Tech'])
    ids.push((await laptop.client.call('folders.add', { name })).id)
  const [news = '', old = '', tech = ''] = ids
  await rounds()
  passAll(5)
  await phone.client.call('folders.update', { id: news, name: 'World' })
  await phone.client.call('folders.remove', { id: old })
  passAll(5)
  await laptop.client.call('folders.sort', { ids: [tech, old, news] })
  await rounds()
  const names = async ({ client }: Device) =>
    (await client.call('feeds.list', {})).folders.map(({ name }) => name)
  expect([await names(laptop), await names(phone)]).toEqual([
    ['Tech', 'World'],
    ['Tech', 'World'],
  ])
  // An older version knows one time for all of it.
  const data = await laptop.client.call('data.export', {})
  const time = start + 10 * 60_000
  expect(data.folders.map(({ updatedAt }) => updatedAt)).toEqual([time, time, time])
  const folders = data.folders
    .filter(({ id }) => id === news)
    .map(({ id, options, deleted }) => ({ id, options, deleted, name: 'Europe', position: -1 }))
    .map((folder) => ({ ...folder, updatedAt: time + 1 }))
  await phone.client.call('data.import', { data: { ...data, folders } })
  expect(await names(phone)).toEqual(['Europe', 'Tech'])
})

test('a rule does not bookmark again what was removed on another device', async () => {
  const { laptop, phone, passAll } = await pair()
  await laptop.client.call('rules.save', {
    kind: 'save',
    name: 'Offers',
    spec: { terms: ['offer'] },
  })
  for (const one of [laptop, phone]) await one.sync()
  // Without a date, it is as new as the visit.
  const page = rss('Alpha', [{ title: 'New offer' }]).replace(/<pubDate>.*<\/pubDate>/, '')
  for (const { pages } of [laptop, phone]) pages[alpha] = page
  passAll(hour)
  await laptop.client.call('feeds.refresh', {})
  const id = await laptop.idOf('New offer')
  expect(await stateOf(laptop, id)).toMatchObject({ bookmarked: true })
  laptop.pass(1)
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: false })
  await laptop.sync()
  phone.pass(hour)
  // A visit to all feeds would look at the other devices, too.
  const { feeds } = await phone.client.call('feeds.list', {})
  for (const { id } of feeds) await phone.client.call('feeds.refresh', { id })
  expect(await stateOf(phone, id)).toMatchObject({ bookmarked: true })
  for (const one of [phone, laptop, phone]) await one.sync()
  for (const one of [laptop, phone])
    expect(await stateOf(one, id)).toMatchObject({ bookmarked: false })
})

test('a first visit that fails does not make the past of a feed unread later', async () => {
  const { device } = shared(stories)
  const [laptop, phone] = [await device('desktop'), await device()]
  await laptop.client.call('feeds.add', { url: alpha })
  await laptop.connect()
  const page = phone.pages[alpha]
  phone.pages[alpha] = ''
  await phone.connect()
  await phone.engine.tick()
  expect(await phone.client.call('feeds.list', {})).toMatchObject({
    feeds: [{ error: expect.any(String), fetchedAt: null }],
  })
  phone.pages[alpha] = page as string
  phone.pass(hour)
  await phone.engine.tick()
  expect(await phone.titles()).toHaveLength(12)
  expect(await phone.titles('unread')).toEqual(await laptop.titles('unread'))
})

test('what is still unread stays so when another device connects, and is unread there as well', async () => {
  const { device } = shared([])
  const [laptop, phone] = [await device('desktop'), await device()]
  await laptop.client.call('feeds.add', { url: alpha })
  // Three weeks with a story every other day.
  laptop.pages[alpha] = rss(
    'Alpha',
    stories.map(({ title, age }) => ({ title, age: age - 21 * 24 })),
  )
  for (const { pass } of [laptop, phone]) pass(21 * day)
  await laptop.client.call('feeds.refresh', {})
  await laptop.engine.tick()
  const unread = await laptop.titles('unread')
  expect(unread).toHaveLength(12)
  await laptop.connect()
  await phone.connect()
  await phone.engine.tick()
  for (const one of [phone, laptop, phone]) {
    one.pass(6)
    await one.engine.tick()
  }
  expect(await laptop.titles('unread')).toEqual(unread)
  expect(await phone.titles('unread')).toEqual(unread)
})

test('a server where others follow the feed already does not call the past unread', async () => {
  const { pages } = await shared(stories).device()
  const server = await setup(pages)
  const person = (name: string) =>
    createUser(server.engine.system, { name, password: 'a long password', role: 'member' })
  const [ada, grace] = [await person('ada'), await person('grace')]
  await server.engine.client(ada, 'member').call('feeds.add', { url: alpha })
  const phone = await setup(pages, { kind: 'phone' })
  await phone.client.call('feeds.add', { url: alpha })
  const unread = async ({ call }: typeof phone.client) =>
    (await call('articles.list', { view: 'unread' })).articles.length
  await server.engine
    .client(grace, 'member')
    .call('sync.exchange', { data: await phone.client.call('data.export', {}) })
  expect(await unread(server.engine.client(grace, 'member'))).toBe(await unread(phone.client))
})

test('a feed that one person follows again stays the same for the others on a server', async () => {
  const pages = { [alpha]: rss('Alpha', [{ title: 'One' }]) }
  const [server, phone] = [await setup(pages), await setup(pages, { kind: 'phone' })]
  const person = async (name: string) => {
    const id = await createUser(server.engine.system, { name, role: 'member' })
    return server.engine.client(id, 'member')
  }
  const [ada, grace] = [await person('ada'), await person('grace')]
  const sync = async () =>
    ada.call('sync.exchange', { data: await phone.client.call('data.export', {}) })
  const { id } = await phone.client.call('feeds.add', { url: alpha })
  await sync()
  await grace.call('feeds.add', { url: alpha })
  const spec = { terms: ['train'], maxPerDay: 5 }
  await grace.call('rules.save', { kind: 'alert', name: 'Trains', spec })
  await server.engine.tick()
  await phone.client.call('feeds.remove', { id })
  await sync()
  for (const { pass } of [server, phone]) pass(5 * hour)
  pages[alpha] = rss('Alpha', [{ title: 'A night train' }, { title: 'One' }])
  await phone.client.call('feeds.add', { url: alpha })
  await sync()
  await server.engine.tick()
  expect(await grace.call('notices.list', {})).toMatchObject([{ title: 'A night train' }])
})

test('the file of a broken device still counts, also when the first try fails', async () => {
  const { laptop, phone, storage, device } = await pair()
  phone.pass(1)
  await phone.sync()
  laptop.pass(2)
  await laptop.client.call('feeds.add', { url: beta })
  await laptop.client.call('articles.note', {
    id: await laptop.idOf('Three'),
    text: 'The last one',
  })
  await laptop.sync()
  // The laptop breaks, and the phone lies in a drawer.
  phone.pass(130 * day)
  await phone.sync()
  expect((await phone.client.call('feeds.list', {})).feeds).toHaveLength(2)

  const tablet = await device()
  tablet.pass(130 * day)
  const { http } = storage
  let isFirst = true
  storage.http = (url, options) => {
    if (options?.method || !isFirst) return http(url, options)
    isFirst = false
    return Promise.reject(new TypeError('fetch failed'))
  }
  await tablet.connect().catch(() => {})
  await tablet.connect()
  expect(JSON.stringify(await tablet.client.call('data.export', {}))).toContain('The last one')
})

test('hides what a new rule names, also when the app was closed while the rule arrived', async () => {
  const { laptop, phone } = await pair()
  await laptop.client.call('feeds.add', { url: beta })
  await laptop.client.call('articles.mark', { ids: [await laptop.idOf('Three')], bookmarked: true })
  await laptop.client.call('rules.save', { kind: 'mute', name: 'Twos', spec: { terms: ['two'] } })
  await laptop.sync()
  const { db } = phone.engine.system
  const { batch } = db
  const closeAt = async (step: string) => {
    db.batch = (statements) =>
      statements.some(({ sql }) => sql.includes(step))
        ? Promise.reject(new Error('closed'))
        : batch.call(db, statements)
    await phone.client.call('sync.now', {})
    db.batch = batch
  }
  await closeAt('INTO articles ')
  await closeAt('SET muted')
  await phone.sync()
  expect(await phone.titles()).toEqual(['Three', 'One'])
})

const writeSummary = (
  { engine }: Device,
  name: string,
  time: number,
  model: string | null = null,
) =>
  engine.system.db.run(
    `INSERT INTO summaries (id, user_id, kind, title, content, sources, model, articles, starts_at, ends_at, created_at)
        VALUES ('day', 'local', 'day', ?, ?, ?, ?, 1, 0, 1, ?)`,
    [
      name,
      `${name} [1]`,
      JSON.stringify([{ id: name, title: name, outlet: '', url: null }]),
      model,
      time,
    ],
  )

test('a filter also finds what an AI on another device calls an article, whichever comes first', async () => {
  const { laptop, phone, rounds, passAll } = await pair()
  const { feeds } = await laptop.client.call('feeds.list', {})
  const rule = (kind: 'mute' | 'alert', name: string, spec: object) =>
    laptop.client.call('rules.save', { kind, name, spec })
  await rule('mute', 'Quakes', { terms: ['quake'], fields: ['title'] })
  await rule('mute', 'Both words', { terms: ['five', 'shakes'], match: 'all' })
  await rule('alert', 'All of Alpha', { feeds: feeds.map(({ id }) => id) })
  await rounds()
  const write = async (name: string, title: string | null, excerpt = '', prompt = 'p') =>
    laptop.engine.system.db.run(
      `INSERT INTO ai_texts (user_id, article_id, title, excerpt, model, prompt, created_at) VALUES ('local', ?, ?, ?, 'm', ?, ?)`,
      [await laptop.idOf(name), title, excerpt, prompt, laptop.engine.system.now()],
    )
  await write('One', 'A quake')
  // Whoever opens and translates an article wants to read it, so it is hidden nowhere.
  await write('Two', 'Quake two', '', 'Rewrite the article in the language below.')
  await laptop.sync()
  await phone.sync()
  expect(await phone.titles()).toEqual(['Quake two'])
  // The phone looks at its feeds less often, so it has the title before the article.
  const names = ['One', 'Two', 'Four', 'Five']
  laptop.pages[alpha] = rss(
    'Alpha',
    names.map((title) => ({ title })),
  )
  passAll(2 * hour)
  await laptop.client.call('feeds.refresh', {})
  await write('Four', 'A quake')
  await write('Five', null, 'The ground shakes')
  await laptop.sync()
  await phone.sync()
  await phone.client.call('feeds.refresh', {})
  expect(await phone.titles()).toEqual(['Quake two'])
  // Nobody is told about what is hidden.
  expect(await phone.client.call('notices.list', {})).toEqual([])
})

test('a filter finds a title by an AI that arrives while its article is being stored', async () => {
  const { laptop, phone, rounds, passAll } = await pair()
  await laptop.client.call('rules.save', { kind: 'mute', name: 'Q', spec: { terms: ['quake'] } })
  await rounds()
  laptop.pages[alpha] = rss('Alpha', [{ title: 'One' }, { title: 'Four' }])
  passAll(2 * hour)
  await laptop.client.call('feeds.refresh', {})
  await laptop.engine.system.db.run(
    `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, created_at) VALUES ('local', ?, 'A quake', 'm', 'p', ?)`,
    [await laptop.idOf('Four'), laptop.engine.system.now()],
  )
  await laptop.sync()
  const { db } = phone.engine.system
  const { batch } = db
  db.batch = async (statements) => {
    if (statements.some(({ sql }) => sql.includes('INTO articles '))) {
      db.batch = batch
      await phone.sync()
    }
    return batch.call(db, statements)
  }
  await phone.client.call('feeds.refresh', {})
  expect(await phone.titles()).toEqual(['Two', 'One'])
})

/** What the AI of this device would have written now. */
async function writeTitle({ engine, idOf }: Device, name: string, title: string, prompt = 'p') {
  const { db, now } = engine.system
  await db.run(
    `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, created_at) VALUES ('local', ?, ?, 'm', ?, ?)`,
    [await idOf(name), title, prompt, now()],
  )
}

/** Two devices with an alert for quakes. */
async function pairWithAlert(spec: object = {}) {
  const both = await pair()
  const { laptop, phone, rounds, passAll } = both
  const rule = (kind: 'alert' | 'mute' | 'save', name: string, spec: object) =>
    laptop.client.call('rules.save', { kind, name, spec })
  await rule('alert', 'Quakes', { terms: ['quake'], ...spec })
  await rounds()
  return {
    ...both,
    rule,
    /** The websites have these as well from now on. */
    publish(...titles: string[]) {
      const all = ['One', 'Two', ...titles].map((title) => ({ title }))
      laptop.pages[alpha] = rss('Alpha', all)
      passAll(2 * hour)
    },
    /** What the phone has under Alerts after its next round. */
    alerts: async () => {
      await phone.engine.tick()
      const alerts = await phone.client.call('notices.list', {})
      return alerts.map(({ title, status }) => `${title}: ${status}`).sort()
    },
  }
}

test('an alert rings on every device for a word that only the AI of one has written', async () => {
  const { laptop, phone, rounds, passAll, rule, publish, alerts } = await pairWithAlert()
  await rule('save', 'Quakes to read', { terms: ['quake'] })
  await rounds()
  publish('Four', 'Five')
  // The article is on the phone before its title.
  for (const { client } of [phone, laptop]) await client.call('feeds.refresh', {})
  expect(await alerts()).toEqual([])
  await writeTitle(laptop, 'Four', 'A quake in the north')
  // Whoever opens and translates an article knows what is in it.
  await writeTitle(laptop, 'Five', 'Quake two', 'Rewrite the article in the language below.')
  await rounds()
  const topics: string[] = []
  const stop = phone.client.subscribe((event) => {
    if (event.type === 'changed') topics.push(...event.topics)
  })
  expect(await alerts()).toEqual(['A quake in the north: new'])
  // An open window shows it at once.
  expect(topics).toContain('notices')
  stop()

  // The title is there before the article.
  publish('Four', 'Five', 'Six', 'Seven')
  await laptop.client.call('feeds.refresh', {})
  await laptop.client.call('articles.mark', { ids: [await laptop.idOf('Seven')], read: true })
  await writeTitle(laptop, 'Six', 'A quake in the south')
  await writeTitle(laptop, 'Seven', 'A quake that was read')
  await rounds()
  expect(await phone.titles()).not.toContain('A quake in the south')
  const all = [
    'A quake in the north: new',
    'A quake in the south: new',
    'A quake that was read: seen',
  ]
  expect(await alerts()).toEqual(all)
  // A bookmark comes from the other device by itself, or was removed there.
  expect((await phone.client.call('articles.list', { view: 'bookmarks' })).articles).toEqual([])

  // Nothing rings twice, also when the devices tell each other everything once more.
  passAll(25 * hour)
  await rounds()
  expect(await alerts()).toEqual(all)
  // Neither does what an AI was asked about and found not to be meant.
  await phone.engine.system.db.run("UPDATE notices SET status = 'rejected'")
  expect(await alerts()).toEqual([])
})

test('an alert for a title by an AI elsewhere keeps to the filters and to the daily maximum', async () => {
  const { laptop, phone, rounds, rule, publish, alerts } = await pairWithAlert({ maxPerDay: 1 })
  publish('Four', 'Five', 'Six')
  for (const { client } of [phone, laptop]) await client.call('feeds.refresh', {})
  await writeTitle(laptop, 'Four', 'A quake in Japan')
  await writeTitle(laptop, 'Five', 'A quake at the coast')
  await writeTitle(laptop, 'Six', 'A quake in the hills')
  await rule('mute', 'Japan', { terms: ['japan'] })
  await rounds()
  const found = (await alerts()).map((alert) => alert.split(': '))
  expect(found.map(([title]) => title)).toEqual(['A quake at the coast', 'A quake in the hills'])
  expect(found.map(([, status]) => status).sort()).toEqual(['held', 'new'])
})

test('an alert is silent about a title by an AI when the article is no news', async () => {
  const { device, laptop, phone, rounds, passAll, publish, alerts } = await pairWithAlert()
  const tablet = await device()
  await tablet.client.call('feeds.add', { url: alpha })
  await writeTitle(laptop, 'One', 'A quake from before the feed was added')
  await rounds()
  expect(await alerts()).toEqual([])

  // It has been on the phone for days before the devices sync again.
  publish('Four')
  for (const { client } of [phone, laptop]) await client.call('feeds.refresh', {})
  await writeTitle(laptop, 'Four', 'A quake of the week')
  passAll(2.5 * day)
  await rounds()
  expect(await alerts()).toEqual([])

  // A backup brings back what was there.
  tablet.pass(2 * hour)
  await tablet.client.call('feeds.refresh', {})
  expect(await tablet.titles()).toContain('Four')
  await tablet.client.call('data.import', { data: await laptop.client.call('data.export', {}) })
  await tablet.engine.tick()
  expect(await tablet.titles()).toContain('A quake of the week')
  expect(await tablet.client.call('notices.list', {})).toEqual([])
})

test('an alert is silent about a title by an AI when the article is here only as a bookmark', async () => {
  const { device, laptop, phone, rounds, passAll, publish, alerts } = await pairWithAlert()
  // The phone never had this one.
  laptop.pages[alpha] = rss('Alpha', [{ title: 'Old', age: 24 }])
  passAll(2 * hour)
  await laptop.client.call('feeds.refresh', {})
  publish()
  await laptop.client.call('articles.mark', { ids: [await laptop.idOf('Old')], bookmarked: true })
  await writeTitle(laptop, 'Old', 'A quake of the day')
  await rounds()
  expect(await alerts()).toEqual([])
  expect(await phone.titles()).toContain('A quake of the day')

  // Neither had the tablet, which does not reach the website either.
  const tablet = await device()
  tablet.pass(4 * hour)
  delete (laptop.pages as Partial<typeof laptop.pages>)[alpha]
  await tablet.connect()
  await tablet.engine.tick()
  expect(await tablet.titles()).toEqual(['A quake of the day'])
  expect(await tablet.client.call('notices.list', {})).toEqual([])
})

test('an alert is silent about a title by an AI that is older than the alert or not wanted', async () => {
  const { laptop, phone, rounds, passAll, rule, publish, alerts } = await pairWithAlert()
  publish('Four', 'Five')
  for (const { client } of [phone, laptop]) await client.call('feeds.refresh', {})
  await writeTitle(laptop, 'Four', 'A flood')
  await writeTitle(laptop, 'Five', 'A quake')
  passAll(5)
  await rule('alert', 'Floods', { terms: ['flood'] })
  await rounds()
  // Whoever wants the original title is not told about the other one.
  await phone.client.call('articles.showOriginal', {
    id: await phone.idOf('A quake'),
    original: true,
  })
  expect(await alerts()).toEqual([])
})

test('an alert for a title by an AI elsewhere waits for a filter that is still on its way', async () => {
  const { laptop, phone, rounds, passAll, rule, publish, alerts } = await pairWithAlert()
  publish('Four')
  for (const { client } of [phone, laptop]) await client.call('feeds.refresh', {})
  await rounds()
  // The large file has the filter, and the small one, which is read first, has the title.
  await rule('mute', 'Japan', { terms: ['japan'] })
  passAll(25 * hour)
  await laptop.sync()
  passAll(5)
  await writeTitle(laptop, 'Four', 'A quake in Japan')
  await laptop.sync()
  const { db } = phone.engine.system
  const { batch } = db
  let goOn = () => {}
  const isHeld = new Promise<void>((done) => {
    goOn = done
  })
  let isStored = false
  db.batch = async (statements) => {
    await batch.call(db, statements)
    if (isStored || !statements.some(({ sql }) => sql.includes('INTO ai_texts '))) return
    isStored = true
    await isHeld
  }
  // A short round does not wait for a slow storage.
  vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true })
  onTestFinished(() => void vi.useRealTimers())
  const round = phone.engine.tick(true)
  await expect.poll(() => isStored).toBe(true)
  await vi.advanceTimersByTimeAsync(20_000)
  await round
  expect(await phone.titles()).toContain('A quake in Japan')
  expect(await phone.client.call('notices.list', {})).toEqual([])
  goOn()
  await expect.poll(() => phone.titles()).not.toContain('A quake in Japan')
  expect(await alerts()).toEqual([])
})

test('an alert is silent about a title by an AI elsewhere when the app was closed before a filter hid it', async () => {
  const { laptop, phone, rounds, rule, publish, alerts } = await pairWithAlert()
  await rule('mute', 'Japan', { terms: ['japan'] })
  publish('Four')
  for (const { client } of [phone, laptop]) await client.call('feeds.refresh', {})
  await rounds()
  await writeTitle(laptop, 'Four', 'A quake in Japan')
  await laptop.sync()
  const { db } = phone.engine.system
  const { batch } = db
  db.batch = async (statements) => {
    await batch.call(db, statements)
    if (!statements.some(({ sql }) => sql.includes('INTO ai_texts '))) return
    db.batch = batch
    throw new Error('The app was closed')
  }
  await phone.client.call('sync.now', {})
  expect(await phone.titles()).toContain('A quake in Japan')
  expect(await alerts()).toEqual([])
  expect(await phone.titles()).not.toContain('A quake in Japan')
})

test('an alert keeps to its daily maximum while articles are being stored', async () => {
  const { laptop, phone, publish, alerts } = await pairWithAlert({ maxPerDay: 1 })
  publish('Four')
  for (const { client } of [phone, laptop]) await client.call('feeds.refresh', {})
  await writeTitle(laptop, 'Four', 'A quake in the north')
  for (const one of [laptop, phone]) await one.sync()
  publish('Four', 'Quake at sea')
  const { db } = phone.engine.system
  const { batch } = db
  let hearing: Promise<void> | undefined
  db.batch = async (statements) => {
    if (!hearing && statements.some(({ sql }) => sql.includes('INTO articles '))) {
      hearing = alertAboutTitles(forUser(phone.engine.system, 'local'))
      await new Promise((done) => setTimeout(done, 50))
    }
    return batch.call(db, statements)
  }
  await phone.client.call('feeds.refresh', {})
  await hearing
  expect(await alerts()).toEqual(['A quake in the north: held', 'Quake at sea: new'])
})

test('a device that was away for most of a year learns what was removed', async () => {
  const { laptop, phone, passAll } = await pair()
  const id = await laptop.idOf('One')
  await laptop.client.call('articles.note', { id, text: 'A private thought' })
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  await laptop.client.call('feeds.add', { url: beta })
  await writeSummary(laptop, 'Private', laptop.engine.system.now())
  for (const one of [laptop, phone]) await one.sync()
  passAll(1)
  await laptop.client.call('summaries.remove', { id: 'day' })
  await laptop.client.call('articles.note', { id, text: '' })
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: false })
  await laptop.client.call('feeds.remove', {
    id: (await laptop.client.call('feeds.list', {})).feeds.find(({ url }) => url === beta)
      ?.id as string,
  })
  for (let month = 0; month < 10; month++) {
    passAll(30 * day)
    await laptop.engine.prune()
    await laptop.sync()
  }
  for (const one of [phone, laptop, phone]) await one.sync()
  for (const { client } of [laptop, phone]) {
    expect((await client.call('feeds.list', {})).feeds.map(({ url }) => url)).toEqual([alpha])
    const text = JSON.stringify(await client.call('data.export', {}))
    expect(text).not.toContain('A private thought')
    expect(JSON.parse(text).bookmarks).toEqual([])
    expect(await client.call('summaries.list', {})).toEqual([])
  }
})

test.each(['laptop', 'phone'])(
  'folders of the same name become one without undoing anything, when the older one is on the %s',
  async (older) => {
    const { device } = shared()
    const [laptop, phone] = [await device('desktop'), await device()]
    const folder = async ({ client }: Device) =>
      (await client.call('folders.add', { name: 'News' })).id
    // Ids begin with the time.
    if (older === 'phone') laptop.pass(1)
    const news = await folder(laptop)
    const [first, second] = [
      await laptop.client.call('feeds.add', { url: alpha, folderId: news }),
      await laptop.client.call('feeds.add', { url: beta, folderId: news }),
    ]
    await laptop.connect()
    if (older === 'laptop') phone.pass(1)
    const own = await folder(phone)
    for (const { pass } of [laptop, phone]) pass(5)
    // Two changes that the phone does not know yet when it joins.
    await laptop.client.call('feeds.remove', { id: second.id })
    await laptop.client.call('feeds.update', { id: first.id, title: 'My name' })
    await phone.client.call('rules.save', {
      kind: 'mute',
      name: 'Football',
      spec: { terms: ['football'], folders: [own] },
    })
    await phone.connect()
    for (const one of [laptop, phone, laptop, phone]) {
      one.pass(6)
      await one.engine.tick()
    }
    for (const one of [laptop, phone]) {
      const { folders, feeds } = await one.client.call('feeds.list', {})
      expect(folders).toHaveLength(1)
      expect(feeds.map(({ url, title, folderId }) => ({ url, title, folderId }))).toEqual([
        { url: alpha, title: 'My name', folderId: folders[0]?.id },
      ])
      one.pages[alpha] = rss('Alpha', [{ title: 'Football today', age: -1 }, { title: 'One' }])
      one.pass(2 * hour)
      await one.engine.tick()
      expect(await one.titles()).not.toContain('Football today')
      expect(await one.client.call('rules.list', {})).toMatchObject([
        { spec: { folders: [folders[0]?.id] } },
      ])
    }
  },
)

test.each(['laptop', 'phone'])(
  'a new name survives when another device joins the folder with its own, and the older one is on the %s',
  async (older) => {
    const { device } = shared()
    const [laptop, phone] = [await device('desktop'), await device()]
    const folder = async ({ client }: Device, url: string) => {
      const { id } = await client.call('folders.add', { name: 'News' })
      await client.call('feeds.add', { url, folderId: id })
      return id
    }
    if (older === 'phone') laptop.pass(1)
    const news = await folder(laptop, alpha)
    await laptop.connect()
    if (older === 'laptop') phone.pass(1)
    await folder(phone, beta)
    for (const { pass } of [laptop, phone]) pass(5)
    // The phone does not know it yet when it joins.
    await laptop.client.call('folders.update', { id: news, name: 'World' })
    for (const { pass } of [laptop, phone]) pass(5)
    await phone.connect()
    for (const one of [laptop, phone, laptop, phone]) {
      one.pass(6)
      await one.engine.tick()
    }
    for (const { client } of [laptop, phone]) {
      const { folders, feeds } = await client.call('feeds.list', {})
      expect(folders).toMatchObject([{ name: 'World', options: {} }])
      expect(feeds.map(({ folderId }) => folderId)).toEqual([folders[0]?.id, folders[0]?.id])
    }
  },
)

test('a choice on one device keeps the others of the same group', async () => {
  const { laptop, phone, storage, rounds, passAll } = await pair()
  await laptop.client.call('settings.update', {
    ai: { instructions: 'Old', summaries: false },
    digests: { topics: [], at: '07:00' },
  })
  await rounds()
  passAll(5)
  await laptop.client.call('settings.update', {
    ai: { instructions: 'Short, please' },
    digests: { topics: ['Space'] },
  })
  passAll(5)
  await phone.client.call('settings.update', { ai: { summaries: true }, digests: { at: '08:00' } })
  await rounds()
  for (const { client } of [laptop, phone])
    expect(await client.call('settings.get', {})).toMatchObject({
      ai: { instructions: 'Short, please', summaries: true, titles: 'clickbait' },
      digests: { topics: ['Space'], at: '08:00' },
    })
  storage.log.length = 0
  passAll(5)
  await rounds()
  expect(storage.log.filter((line) => !line.startsWith('PROPFIND'))).toEqual([])
  passAll(5)
  await laptop.client.call('settings.update', { digests: { topics: [] } })
  await rounds()
  expect((await phone.client.call('settings.get', {})).digests.topics).toEqual([])
})

test('messages on one device are its own choice, and browser push is one for all', async () => {
  const { laptop, phone, rounds, passAll } = await pair()
  const choose = async ({ client }: Device, channels: ('app' | 'push')[]) => {
    passAll(5)
    await client.call('settings.update', { notifications: { channels } })
    await rounds()
  }
  const chosen = () =>
    Promise.all(
      [laptop, phone].map(async ({ client }) =>
        (await client.call('settings.get', {})).notifications.channels.toSorted(),
      ),
    )
  await choose(laptop, [])
  expect(await chosen()).toEqual([[], ['app']])
  await choose(phone, ['app', 'push'])
  expect(await chosen()).toEqual([['push'], ['app', 'push']])
  await choose(phone, ['push'])
  await choose(laptop, ['app'])
  expect(await chosen()).toEqual([['app'], []])
})

test('the folder for Markdown and the time zone stay on their device', async () => {
  const { laptop, phone, storage, rounds, passAll } = await pair()
  const change = async ({ client }: Device, folder: string, timeZone: string, tags?: string[]) =>
    client.call('settings.update', { markdown: { folder, tags }, timeZone })
  await change(laptop, '/home/ada/Vault', 'Europe/Berlin', ['news'])
  await rounds()
  passAll(5)
  await change(phone, 'content://vault', 'America/New_York')
  await rounds()
  passAll(5)
  await rounds()
  const here = async ({ client }: Device) => {
    const { markdown, timeZone } = await client.call('settings.get', {})
    return [markdown.folder, markdown.tags, timeZone]
  }
  expect(await here(laptop)).toEqual(['/home/ada/Vault', ['news'], 'Europe/Berlin'])
  expect(await here(phone)).toEqual(['content://vault', ['news'], 'America/New_York'])
  expect([...storage.files.values()].map(({ text }) => text).join()).not.toMatch(/Vault|content:/)
  storage.log.length = 0
  passAll(5)
  await rounds()
  expect(storage.log.filter((line) => !line.startsWith('PROPFIND'))).toEqual([])
})

test('goes on after the clock was ahead for a while', async () => {
  const { laptop, storage } = await pair()
  laptop.pass(6 + 3 * day)
  await laptop.engine.tick()
  laptop.pass(-3 * day)
  storage.log.length = 0
  laptop.requests.length = 0
  await laptop.engine.tick()
  expect(storage.log.length).toBeGreaterThan(0)
  expect(laptop.requests.map(({ url }) => url)).toContain(alpha)
})

test('the later daily summary comes with its own sources', async () => {
  const { laptop, phone, rounds } = await pair()
  const now = laptop.engine.system.now()
  await writeSummary(laptop, 'Early', now - 2)
  await writeSummary(phone, 'Late', now - 1)
  await rounds()
  for (const { client } of [laptop, phone])
    expect(await client.call('summaries.get', { id: 'day' })).toMatchObject({
      title: 'Late',
      content: 'Late [1]',
      sources: [{ title: 'Late' }],
    })
})

test('what an AI wrote stays when a device without one puts together the same summary later', async () => {
  const { laptop, phone, rounds } = await pair()
  const now = laptop.engine.system.now()
  await writeSummary(laptop, 'By an AI', now - 2, 'large')
  await writeSummary(phone, 'A list', now - 1)
  await rounds()
  for (const { client } of [laptop, phone])
    expect(await client.call('summaries.list', {})).toMatchObject([{ title: 'By an AI' }])
  // An older version only looks at the time.
  const [sent] = (await laptop.client.call('data.export', {})).summaries
  expect(sent?.createdAt).toBeGreaterThan(now - 1)
})

test('what a backup brings back also comes back on the other device', async () => {
  const { laptop, phone, rounds, passAll } = await pair()
  const id = await laptop.idOf('One')
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  await laptop.client.call('articles.note', { id, text: 'Remember this' })
  await rounds()
  const data = await laptop.client.call('data.export', {})
  passAll(5)
  await phone.client.call('articles.mark', { ids: [id], bookmarked: false })
  await phone.client.call('articles.note', { id, text: '' })
  await rounds()
  expect(await stateOf(laptop, id)).toMatchObject({ bookmarked: false, noteText: '' })
  await laptop.client.call('data.import', { data })
  await rounds()
  for (const device of [laptop, phone])
    expect(await stateOf(device, id)).toMatchObject({ bookmarked: true, noteText: 'Remember this' })
})

test('takes a backup from the first days', async () => {
  const { device } = shared()
  const [old, fresh] = [await device(), await device()]
  await old.client.call('feeds.add', { url: alpha })
  const id = await old.idOf('One')
  await old.client.call('articles.mark', { ids: [id], bookmarked: true, read: true })
  const data = await old.client.call('data.export', {})
  const { id: folderId } = await fresh.client.call('folders.add', { name: 'News' })
  await fresh.client.call('feeds.add', { url: alpha, folderId })
  await fresh.client.call('data.import', {
    data: {
      ...data,
      feeds: data.feeds.map(({ folderChangedAt, titleChangedAt, optionsChangedAt, ...one }) => ({
        ...one,
        updatedAt: one.updatedAt + 5000,
      })),
      marks: data.marks.map((mark) => mark.slice(0, 7)),
      settings: [{ key: 'ai', value: { instructions: 'Short, please' }, updatedAt: 1 }],
    },
  })
  expect(await stateOf(fresh, id)).toMatchObject({ read: true, bookmarked: true })
  expect((await fresh.client.call('feeds.list', {})).feeds).toMatchObject([{ folderId }])
  expect((await fresh.client.call('settings.get', {})).ai).toMatchObject({
    instructions: 'Short, please',
    titles: 'clickbait',
  })
})

test('opens as before after a file that was made to break it', async () => {
  const device = await shared().device()
  const data = await device.client.call('data.export', {})
  const settings = ['constructor', 'toString', 'theme'].map((key) => ({
    key,
    value: 'station',
    updatedAt: data.savedAt,
  }))
  await device.client.call('data.import', { data: { ...data, settings } })
  expect(await device.client.call('settings.get', {})).toMatchObject({ theme: 'station' })
  // No calendar knows this time, and the page that shows it would stay empty.
  const late = settings.map((setting) => ({ ...setting, updatedAt: Number.MAX_SAFE_INTEGER }))
  await expect(
    device.client.call('data.import', { data: { ...data, settings: late } }),
  ).rejects.toThrow()
})

test('an update keeps settings and feeds, also when a device with the new version was first', async () => {
  const db = openNodeDb(':memory:')
  // As the version left it that had a single row for a group of settings.
  const step = migrations.findIndex((statements) => statements.join().includes('json_each'))
  for (const sql of migrations.slice(0, step).flat()) await db.run(sql)
  await db.run('CREATE TABLE schema_version (version INTEGER NOT NULL)')
  await db.run('INSERT INTO schema_version (version) VALUES (?)', [step])
  const rows = {
    ai: [{ language: 'German', instructions: 'Say "please"', summaries: true }, 5],
    'ai.language': ['English', 9],
    'ai.summaries': [false, 3],
    digests: [{ topics: ['Space', 'Sea'] }, 5],
  }
  for (const [key, [value, time]] of Object.entries(rows))
    await db.run(
      "INSERT INTO settings (user_id, key, value, updated_at) VALUES ('local', ?, ?, ?)",
      [key, JSON.stringify(value), time as number],
    )
  await db.run("INSERT INTO feeds (id, url, fetch_url, title) VALUES ('a', ?, ?, 'Alpha')", [
    alpha,
    alpha,
  ])
  await db.run(
    `INSERT INTO subscriptions (user_id, feed_id, title, added_at, updated_at) VALUES ('local', 'a', 'My name', ?, ?)`,
    [start - 90 * day * 60_000, start - 80 * day * 60_000],
  )
  const { http, host } = (await setup()).engine.system
  const engine = await createEngine({ db, http, host })
  expect(await engine.client().call('settings.get', {})).toMatchObject({
    ai: { language: 'English', instructions: 'Say "please"', summaries: true, titles: 'clickbait' },
    digests: { topics: ['Space', 'Sea'], at: '07:00' },
  })
  expect((await engine.client().call('data.export', {})).feeds).toMatchObject([
    {
      title: 'My name',
      titleChangedAt: start - 80 * day * 60_000,
      folderChangedAt: 0,
      optionsChangedAt: 0,
    },
  ])
})

test('two devices that change the same thing at the same moment come to the same result', async () => {
  const { laptop, phone, rounds, passAll } = await pair()
  const { id } = await laptop.client.call('rules.save', {
    kind: 'mute',
    name: 'Trains',
    spec: { terms: ['train'] },
  })
  await rounds()
  const one = await laptop.idOf('One')
  const two = await laptop.idOf('Two')
  passAll(5)
  await laptop.client.call('settings.update', { theme: 'station', digests: { daily: false } })
  await phone.client.call('settings.update', { theme: 'archive', digests: { daily: true } })
  await laptop.client.call('articles.mark', { ids: [one], read: true, bookmarked: true })
  await phone.client.call('articles.mark', { ids: [one], read: false, bookmarked: false })
  await laptop.client.call('articles.mark', { ids: [two], read: false })
  await phone.client.call('articles.mark', { ids: [two], read: true })
  await laptop.client.call('rules.save', { id, kind: 'mute', name: 'A', spec: { terms: ['a'] } })
  await phone.client.call('rules.save', { id, kind: 'mute', name: 'B', spec: { terms: ['b'] } })
  await rounds()
  const all = async (device: Device) => {
    const { theme, digests } = await device.client.call('settings.get', {})
    const rules = await device.client.call('rules.list', {})
    return {
      ...{ theme, daily: digests.daily },
      rules: rules.map(({ name, spec }) => [name, spec.terms]),
      one: await stateOf(device, one),
      two: await stateOf(device, two),
    }
  }
  const result = await all(laptop)
  expect(await all(phone)).toEqual(result)
  expect(result).toMatchObject({
    theme: 'station',
    one: { read: true, bookmarked: true },
    two: { read: true },
  })
  // Then nobody corrects the other any more.
  laptop.requests.length = 0
  phone.requests.length = 0
  await rounds()
  expect(
    [...laptop.requests, ...phone.requests].filter(({ body }) => body && body.length > 200),
  ).toEqual([])
})

test('a clock that is ahead does not keep two other devices apart', async () => {
  const { device, laptop, phone, rounds, passAll } = await pair()
  const tablet = await device()
  tablet.pass(hour)
  await tablet.connect()
  await tablet.client.call('settings.update', { theme: 'airship' })
  await tablet.sync()
  await rounds()
  passAll(5)
  await laptop.client.call('settings.update', { theme: 'station' })
  passAll(5)
  await phone.client.call('settings.update', { theme: 'archive' })
  for (let round = 0; round < 3; round++)
    for (const one of [laptop, phone, tablet]) await one.sync()
  const themes = [laptop, phone, tablet].map(
    async ({ client }) => (await client.call('settings.get', {})).theme,
  )
  expect(new Set(await Promise.all(themes)).size).toBe(1)
})
