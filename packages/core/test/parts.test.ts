import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { createUser } from '../src/accounts.ts'
import { forUser } from '../src/context.ts'
import type { Http } from '../src/index.ts'
import { nextMoment } from '../src/moments.ts'
import { namesOf } from '../src/parts.ts'
import { filesSince } from '../src/saving.ts'
import type { Snapshot } from '../src/snapshot.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { createWebdav } from './services.ts'
import { fakeAi, rss, setup, start } from './setup.ts'

const feed = 'https://alpha.example/feed'
const pages = {
  [feed]: rss(
    'Alpha',
    ['One', 'Two', 'Three', 'Four'].map((title, index) => ({ title, age: index + 1 })),
  ),
}
/** The feed is short, so a server that comes later never sees the other articles. */
const later = { [feed]: rss('Alpha', [{ title: 'One' }]) }
const day = 24 * 60
type Device = Awaited<ReturnType<typeof setup>>
type Pair = Awaited<ReturnType<typeof inStorage>>

const idOf = async ({ client }: Device, name: string) =>
  (await client.call('articles.list', {})).articles.find(({ title }) => title === name)
    ?.id as string
const unread = async ({ client }: Device) =>
  (await client.call('articles.list', { view: 'unread' })).articles.map(({ title }) => title)
const bookmarks = async ({ client }: Device) =>
  (await client.call('articles.list', { view: 'bookmarks' })).articles.map(({ title }) => title)
const read = async (device: Device, name: string) =>
  device.client.call('articles.mark', { ids: [await idOf(device, name)], read: true })
const sync = async ({ client }: Device) =>
  expect(await client.call('sync.now', {})).toMatchObject({ error: undefined })
/** How many entries it has, leaving out empty lists. */
const sizes = (snapshot: Snapshot) =>
  Object.fromEntries(
    Object.entries(snapshot).flatMap(([list, entries]) =>
      Array.isArray(entries) && entries.length > 0 ? [[list, entries.length]] : [],
    ),
  )

const place = {
  kind: 'webdav',
  user: 'ada',
  password: 'app password',
  url: 'https://cloud.example/dav',
} as const

/** Two devices that meet in a storage and have everything of each other. `refuses` looks at what is sent there. */
async function inStorage(refuses = (_: string): boolean => false) {
  const storage = createWebdav()
  const http = (...[url, options]: Parameters<Http>) =>
    options?.method === 'PUT' && refuses(options.body ?? '')
      ? Promise.resolve({ ok: false, status: 507, url, text: '', headers: new Headers() })
      : storage.http(url, options)
  const device = () => setup({ ...pages }, { kind: 'phone' }, http)
  const [laptop, phone] = [await device(), await device()]
  await laptop.client.call('feeds.add', { url: feed })
  for (const { client } of [laptop, phone]) await client.call('sync.connect', place)
  await phone.engine.tick()
  for (const one of [laptop, phone, laptop, phone]) await sync(one)
  const pass = (minutes: number) => {
    for (const one of [laptop, phone]) one.pass(minutes)
  }
  /** What a round of a device writes. */
  const written = async (device: Device) => {
    const before = new Map([...storage.files].map(([name, { version }]) => [name, version]))
    await sync(device)
    return [...storage.files]
      .filter(([name, { version }]) => before.get(name) !== version)
      .map(([name, { text }]) => ({
        name: name.replace(/-[a-z0-9]+?(new|b\d{6})?\.json/, (_, part = 'large') =>
          part === 'new' ? ' small' : ` ${part}`,
        ),
        has: sizes(JSON.parse(text)),
      }))
  }
  return { storage, device, place, laptop, phone, pass, written }
}

test('writes only what changed, and everything once a day', async () => {
  const { laptop, phone, pass, written } = await inStorage()
  for (const one of [laptop, phone]) expect(await written(one)).toEqual([])
  pass(5)
  await read(laptop, 'One')
  expect(await written(laptop)).toEqual([{ name: 'flugpost small', has: { marks: 1 } }])
  // The file of the laptop has it already, so the phone does not write it as well.
  expect(await written(phone)).toEqual([])
  expect(await unread(phone)).toEqual(['Two', 'Three', 'Four'])
  pass(5)
  await read(laptop, 'Two')
  await laptop.client.call('settings.update', { theme: 'station' })
  await read(phone, 'Three')
  expect(await written(laptop)).toEqual([
    { name: 'flugpost small', has: { settings: 1, marks: 2 } },
  ])
  expect(await written(phone)).toEqual([{ name: 'flugpost small', has: { marks: 1 } }])
  expect(await written(laptop)).toEqual([])
  for (const one of [laptop, phone]) expect(await unread(one)).toEqual(['Four'])

  // Each has everything once a day, also a device where nobody does anything.
  const all = { feeds: 1, settings: 1, marks: 3 }
  pass(day)
  for (const one of [laptop, phone])
    expect(await written(one)).toEqual([{ name: 'flugpost large', has: all }])
  // Without any news, there is no reason to write it again.
  for (let days = 0; days < 3; days++) {
    pass(day)
    for (const one of [laptop, phone]) expect(await written(one)).toEqual([])
  }
  await read(laptop, 'Four')
  expect(await written(laptop)).toEqual([{ name: 'flugpost small', has: { marks: 1 } }])
  await sync(phone)
  expect(await unread(phone)).toEqual([])
})

test('does not read each minute what a storage has seen, which is a megabyte for some', async () => {
  const { laptop, pass, written } = await inStorage()
  const { db } = laptop.engine.system
  const { all } = db
  let seen = ''
  db.all = async (...query) => {
    const rows = await all.call(db, ...query)
    seen += JSON.stringify(rows)
    return rows as never[]
  }
  pass(1)
  await laptop.engine.tick()
  expect(seen).toContain('told')
  expect(seen).not.toContain('names')
  // It is still known when something goes there.
  pass(5)
  await read(laptop, 'One')
  expect(await written(laptop)).toEqual([{ name: 'flugpost small', has: { marks: 1 } }])
})

test('a new device gets everything from all files of the others', async () => {
  const { laptop, device, place, pass } = await inStorage()
  pass(5)
  await laptop.client.call('articles.note', { id: await idOf(laptop, 'Two'), text: 'Remember' })
  await sync(laptop)
  const tablet = await device()
  await tablet.client.call('sync.connect', place)
  await tablet.engine.tick()
  const id = await idOf(tablet, 'Two')
  expect((await tablet.client.call('articles.get', { id })).noteText).toBe('Remember')
})

test('goes on after the clock was ahead, and after someone deleted the files', async () => {
  const { storage, laptop, phone, pass, written } = await inStorage()
  laptop.pass(60 * day)
  await read(laptop, 'One')
  await sync(laptop)
  laptop.pass(-60 * day)
  pass(5)
  await read(laptop, 'Two')
  await sync(laptop)
  await sync(phone)
  expect(await unread(phone)).toEqual(['Three', 'Four'])

  storage.files.clear()
  pass(5)
  expect((await written(laptop)).map(({ name }) => name)).toEqual(['flugpost large'])
})

test('keeps to its files in a folder, which has no versions, and after choosing the place again', async () => {
  const disk = new Map<string, string>()
  const files = {
    read: async (_: string, name: string) => disk.get(name),
    write: async (_: string, name: string, text: string) => {
      disk.set(name, text)
    },
    list: async () => [...disk.keys()],
  }
  const laptop = await setup(pages, { kind: 'desktop', files })
  await laptop.client.call('feeds.add', { url: feed })
  const place = { kind: 'folder', folder: '/home/ada/Sync' } as const
  for (let round = 0; round < 12; round++) {
    if (round % 6 === 0) await laptop.client.call('sync.connect', place)
    laptop.pass(5)
    await laptop.client.call('articles.mark', {
      ids: [await idOf(laptop, 'One')],
      read: !(round % 2),
    })
    await sync(laptop)
  }
  expect(disk.size).toBe(2)
  const [mark] = [...disk.values()].map((text) => JSON.parse(text).marks).findLast(Boolean)
  expect(mark[1]).toBe(0)
})

test('an upload whose answer got lost counts from when it arrived', async () => {
  const { storage, laptop, phone, pass, written } = await inStorage()
  pass(day)
  await read(laptop, 'One')
  storage.losesAnswer = true
  await laptop.client.call('sync.now', {})
  storage.losesAnswer = false
  pass(5)
  expect(await written(laptop)).toEqual([])
  await read(laptop, 'Two')
  expect(await written(laptop)).toEqual([{ name: 'flugpost small', has: { marks: 1 } }])
  await sync(phone)
  expect(await unread(phone)).toEqual(['Three', 'Four'])
})

test('what a rule bookmarks reaches a device that comes too late for the article', async () => {
  for (const { laptop, phone, pass } of [await inStorage(), await withServer()]) {
    const rule = { kind: 'save', name: 'Keep', spec: { terms: ['harbour'] } } as const
    await laptop.client.call('rules.save', rule)
    for (const one of [laptop, phone]) await sync(one)
    pass(3 * 60)
    laptop.pages[feed] = rss('Alpha', [{ title: 'A new harbour' }])
    await laptop.client.call('feeds.refresh', {})
    for (const one of [laptop, phone]) await sync(one)
    expect(await bookmarks(phone)).toEqual(['A new harbour'])
  }
})

test('a bookmark brings its feed along, because a new device reads the latest file first', async () => {
  const { laptop, device, place, pass } = await inStorage()
  pass(5)
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  await sync(laptop)
  const tablet = await device()
  // The feed has other articles by now.
  tablet.pages[feed] = rss('Alpha', [])
  tablet.pass(10)
  await tablet.client.call('sync.connect', place)
  expect(await bookmarks(tablet)).toEqual(['Two'])
})

test('the texts of bookmarks travel once, and not every day', async () => {
  const { storage, laptop, phone, device, place, pass, written } = await inStorage()
  const [one, two] = [await idOf(laptop, 'One'), await idOf(laptop, 'Two')]
  await laptop.client.call('articles.mark', { ids: [one, two], bookmarked: true })
  pass(day)
  const names = async (device: Device) => (await written(device)).map(({ name }) => name)
  expect((await names(laptop)).toSorted()).toEqual(['flugpost b202612', 'flugpost large'])
  await sync(phone)
  for (let days = 0; days < 3; days++) {
    pass(day)
    // It was read, which changes the large file but none of the bookmarks.
    await laptop.client.call('articles.mark', { ids: [one], read: days % 2 === 0 })
    expect(await written(laptop)).toEqual([{ name: 'flugpost large', has: { feeds: 1, marks: 2 } }])
    await sync(phone)
  }
  const tablet = await device()
  tablet.pages[feed] = rss('Alpha', [])
  tablet.pass(5 * day)
  await tablet.client.call('sync.connect', place)
  expect((await bookmarks(tablet)).toSorted()).toEqual(['One', 'Two'])

  // Whatever is no bookmark any more leaves the file, and does not come back from there.
  await laptop.client.call('articles.mark', { ids: [one, two], bookmarked: false })
  await sync(laptop)
  pass(day)
  expect(await written(laptop)).toEqual([
    { name: 'flugpost large', has: { feeds: 1, marks: 2 } },
    { name: 'flugpost b202612', has: {} },
  ])
  for (let round = 0; round < 2; round++) for (const one of [phone, laptop]) await sync(one)
  expect(await bookmarks(phone)).toEqual([])
  pass(day)
  tablet.pass(5 * day)
  for (const one of [phone, tablet]) await sync(one)
  expect(await bookmarks(tablet)).toEqual([])
  expect([...storage.files.values()].some(({ text }) => text.includes('Two.'))).toBe(false)
})

test('a translation of an old bookmark reaches a new device, by sync and in an export', async () => {
  const { laptop, device, place, pass, written } = await inStorage()
  const id = await idOf(laptop, 'Two')
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  pass(day)
  expect(await written(laptop)).toHaveLength(2)
  await laptop.engine.system.db.run(
    `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, content, content_model, content_prompt, created_at)
      VALUES ('local', ?, 'Zwei', 'm', 'p', 'Der ganze Text.', 'm', 'p', ?)`,
    [id, laptop.engine.system.now()],
  )
  pass(day)
  const names = (await written(laptop)).map(({ name }) => name)
  expect(names).toContain('flugpost b202612')
  pass(100 * day)
  // It is with the bookmark. The large file no longer has it, and nothing is sent twice.
  expect((await written(laptop)).map(({ name, has }) => [name, has.aiTexts])).toEqual([
    ['flugpost large', undefined],
  ])

  const [tablet, other] = [await device(), await device()]
  for (const { client, pages: web, pass } of [tablet, other]) {
    web[feed] = rss('Alpha', [])
    pass(103 * day)
    if (client === tablet.client) await client.call('sync.connect', place)
    else await client.call('data.import', { data: await laptop.client.call('data.export', {}) })
    const { title, change } = await client.call('articles.get', { id })
    expect([title, change?.content]).toEqual(['Zwei', 'Der ganze Text.'])
  }
})

test('a bookmark is not sent back because an AI wrote about it', async () => {
  const { laptop, phone, pass, written } = await inStorage()
  const id = await idOf(laptop, 'Two')
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  await laptop.engine.system.db.run(
    `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, created_at) VALUES ('local', ?, 'Zwei', 'm', 'p', 1)`,
    [id],
  )
  pass(day)
  await sync(phone)
  expect((await written(laptop)).map(({ name }) => name)).toContain('flugpost b202612')
  pass(5)
  expect(await written(phone)).toEqual([])
  expect((await phone.client.call('articles.get', { id })).title).toBe('Zwei')
})

test('old summaries leave the large file, and a new device still gets them', async () => {
  const { laptop, phone, device, place, pass, written } = await inStorage()
  const { id } = await laptop.client.call('summaries.create', { period: 'day' })
  const summaries = async () =>
    (await written(laptop)).map(({ name, has }) => [name, has.summaries ?? 0])
  pass(day)
  expect(await summaries()).toEqual([['flugpost large', 1]])
  pass(200 * day)
  expect(await summaries()).toEqual([
    ['flugpost large', 0],
    ['flugpost b202612', 1],
  ])
  pass(day)
  expect(await summaries()).toEqual([])
  const tablet = await device()
  tablet.pass(202 * day)
  await tablet.client.call('sync.connect', place)
  expect(await tablet.client.call('summaries.list', {})).toMatchObject([{ id }])

  // Whoever deletes it does not get it back from there.
  await sync(phone)
  await laptop.client.call('summaries.remove', { id })
  pass(day)
  expect(await summaries()).toContainEqual(['flugpost b202612', 0])
  for (const one of [phone, laptop, phone]) await sync(one)
  expect(await phone.client.call('summaries.list', {})).toEqual([])
})

test('a device that has just joined reads no text of a bookmark that it already told', async () => {
  const { laptop, device, place, pass } = await inStorage()
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  pass(5 * day)
  await sync(laptop)
  const tablet = await device()
  tablet.pages[feed] = rss('Alpha', [])
  tablet.pass(5 * day)
  await tablet.client.call('sync.connect', place)
  expect(await bookmarks(tablet)).toEqual(['Two'])
  const { db } = tablet.engine.system
  const { all } = db
  let texts = 0
  db.all = async (sql, params) => {
    const rows = await all.call(db, sql, params)
    texts += JSON.stringify(rows).split('<p>Two.</p>').length - 1
    return rows as never
  }
  tablet.pass(5)
  await sync(tablet)
  expect(texts).toBe(0)
})

test('the file of a month that arrived without an answer is not sent again', async () => {
  const { storage, laptop, pass, written } = await inStorage()
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  pass(day)
  storage.losesAnswer = true
  await laptop.client.call('sync.now', {})
  storage.losesAnswer = false
  expect((await written(laptop)).map(({ name }) => name)).toEqual(['flugpost large'])
})

/** A storage in which a laptop keeps bookmarks from twelve months, and a phone whose connection or app may end. */
async function withMonths() {
  const storage = createWebdav()
  const titles = Array.from({ length: 12 }, (_, month) => `From month ${month}`)
  const items = titles.map((title, month) => ({ title, age: 1 + month * 31 * 24 }))
  const laptop = await setup({ [feed]: rss('Alpha', items) }, { kind: 'phone' }, storage.http)
  await laptop.client.call('feeds.add', { url: feed })
  for (const title of titles)
    await laptop.client.call('articles.mark', {
      ids: [await idOf(laptop, title)],
      bookmarked: true,
    })
  const file = join(mkdtempSync(join(tmpdir(), 'flugpost-')), 'data.db')
  /** How many more requests are answered, and what happens to the others. */
  const network = {
    left: Number.POSITIVE_INFINITY,
    end: (): Promise<never> => new Promise(() => {}),
  }
  const phone = () =>
    setup(
      { [feed]: rss('Alpha', []) },
      { kind: 'phone' },
      (url, options) => (network.left-- > 0 ? storage.http(url, options) : network.end()),
      openNodeDb(file),
    )
  return { storage, laptop, phone, network, titles }
}

test('what has arrived stays when the app ends in the middle of a round', async () => {
  const { storage, laptop, phone, network, titles } = await withMonths()
  await (await phone()).client.call('sync.connect', place)
  await laptop.client.call('sync.connect', place)
  const before = storage.log.length
  for (let opened = 1; opened <= 3; opened++) {
    const { client, engine, pass } = await phone()
    pass(opened * 5)
    const isClosed = new Promise<never>((_, close) => {
      network.end = () => {
        close(new Error('closed'))
        return new Promise(() => {})
      }
    })
    network.left = 7
    await Promise.race([client.call('sync.now', {}), isClosed]).catch(() => {})
    // What each file repeats is only noted once, or it would soon be more than Cloudflare takes for one value.
    const [row] = await engine.system.db.all<{ names: string }>(
      "SELECT value ->> '$.told.names' AS names FROM settings WHERE key = 'device:sync'",
    )
    const names: string[] = JSON.parse(row?.names ?? '[]')
    expect(names).toEqual([...new Set(names)])
  }
  network.left = Number.POSITIVE_INFINITY
  const last = await phone()
  expect((await bookmarks(last)).toSorted()).toEqual(titles.toSorted())
  const months = storage.log.slice(before).filter((line) => /^GET .*b\d{6}\.json$/.test(line))
  // Only the one at which the app ended is asked for again.
  expect(months.length).toBeLessThanOrEqual(titles.length + 2)
  // They are in the storage, so the phone does not tell of them as well.
  last.pass(20)
  await sync(last)
  expect([...storage.files.keys()].filter((name) => name.endsWith('new.json'))).toEqual([])
})

test('a bookmark that was removed and saved again comes back on a device that has deleted its article', async () => {
  const { laptop, phone, pass } = await inStorage()
  await phone.client.call('articles.mark', { ids: [await idOf(phone, 'Two')], bookmarked: true })
  await sync(phone)
  await sync(laptop)
  pass(500 * day)
  // A feed keeps its latest ten, however old they are.
  const news = Array.from({ length: 12 }, (_, i) => ({ title: `New ${i}`, age: i - 500 * 24 }))
  for (const { pages, client } of [laptop, phone]) {
    pages[feed] = rss('Alpha', news)
    await client.call('feeds.refresh', {})
  }
  for (const one of [phone, laptop, phone]) await sync(one)
  const id = await idOf(phone, 'Two')
  await phone.client.call('articles.mark', { ids: [id], bookmarked: false })
  pass(5)
  await sync(phone)
  await sync(laptop)
  // It stays for a day, because someone may still have it on the screen.
  pass(day)
  await laptop.engine.prune()
  expect(await laptop.engine.system.db.all('SELECT id FROM articles WHERE id = ?', [id])).toEqual(
    [],
  )
  pass(60)
  await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
  // The laptop only comes back after the phone has told everything anew.
  pass(2 * day)
  for (const one of [phone, laptop]) await sync(one)
  expect(await bookmarks(laptop)).toEqual(['Two'])
})

test('the text of a note that was deleted leaves the storage within a day', async () => {
  const { storage, laptop, phone, pass } = await inStorage()
  const id = await idOf(phone, 'Two')
  await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
  await phone.client.call('articles.note', { id, text: 'Secret thought' })
  const isThere = () => [...storage.files.values()].some(({ text }) => text.includes('Secret'))
  for (let days = 0; days < 3; days++) {
    for (const one of [phone, laptop]) await sync(one)
    pass(day)
  }
  expect(isThere()).toBe(true)
  await phone.client.call('articles.note', { id, text: '' })
  pass(day)
  for (const one of [phone, laptop]) await sync(one)
  // The small file stays as it was until there is something new.
  pass(5)
  await read(phone, 'One')
  await sync(phone)
  expect(isThere()).toBe(false)
  expect(await bookmarks(laptop)).toEqual(['Two'])
})

test('a feed that someone left does not come back with its bookmarks', async () => {
  const { laptop, device, place, pass, written } = await inStorage()
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  pass(day)
  await sync(laptop)
  const { feeds } = await laptop.client.call('feeds.list', {})
  await laptop.client.call('feeds.remove', { id: feeds[0]?.id as string })
  pass(day)
  expect(await written(laptop)).toHaveLength(2)
  const tablet = await device()
  tablet.pass(2 * day + 5)
  await tablet.client.call('sync.connect', place)
  expect(await bookmarks(tablet)).toEqual(['Two'])
  expect((await tablet.client.call('feeds.list', {})).feeds).toEqual([])
})

test('a copy of a database gets files of its own, also for the bookmarks', async () => {
  const { storage, laptop, phone, pass } = await inStorage()
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  pass(day)
  await sync(laptop)
  const file = join(mkdtempSync(join(tmpdir(), 'flugpost-')), 'data.db')
  await laptop.engine.system.db.run('VACUUM INTO ?', [file])
  const copy = await setup({ ...pages }, { kind: 'phone' }, storage.http, openNodeDb(file))
  copy.pass(day + 5)
  pass(5)
  await copy.client.call('articles.mark', { ids: [await idOf(copy, 'Three')], bookmarked: true })
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Four')], bookmarked: true })
  for (let days = 0; days < 3; days++) {
    for (const one of [laptop, copy, phone]) await sync(one)
    for (const { pass } of [laptop, copy, phone]) pass(day)
  }
  for (const one of [laptop, copy, phone])
    expect((await bookmarks(one)).toSorted()).toEqual(['Four', 'Three', 'Two'])
  expect([...storage.files.keys()].filter((name) => name.endsWith('b202612.json'))).toHaveLength(3)
})

test('a device keeps its files when a new version of the app describes them in another way', async () => {
  const { storage, laptop, phone, pass } = await inStorage()
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  pass(day)
  await sync(laptop)
  const names = [...storage.files.keys()].toSorted()
  // The answer to the last upload got lost, so the device reads its own files again.
  const { db } = laptop.engine.system
  const [row] = await db.all<{ value: string }>(
    "SELECT value FROM settings WHERE key = 'device:sync'",
  )
  const state = JSON.parse(row?.value ?? '')
  const months = Object.keys(state.prints).filter((name) => name.endsWith('b202612.json'))
  expect(months).toHaveLength(1)
  for (const name of months) state.prints[name] = ['another']
  await db.run("UPDATE settings SET value = ? WHERE key = 'device:sync'", [
    JSON.stringify({ ...state, seen: {} }),
  ])
  for (let days = 0; days < 2; days++) {
    for (const one of [laptop, phone]) await sync(one)
    pass(day)
  }
  expect([...storage.files.keys()].filter((name) => name.endsWith('b202612.json'))).toHaveLength(2)
  expect([...storage.files.keys()]).toEqual(expect.arrayContaining(names))
})

test('a storage that refuses the large file is not asked every five minutes, and still gets the news', async () => {
  let sent = 0
  let isRefused = false
  const { laptop, phone, pass } = await inStorage((body) => {
    if (body.includes('"isPart":true')) return false
    if (isRefused) sent++
    return isRefused
  })
  pass(day)
  isRefused = true
  await read(laptop, 'One')
  for (let minutes = 0; minutes < 65; minutes += 5) {
    await laptop.engine.tick()
    // Someone turns to another window, see handOver in desktop.ts.
    await laptop.client.call('sync.now', { isAsked: false })
    pass(5)
  }
  expect(sent).toBe(3)
  expect(await laptop.client.call('sync.state', {})).toMatchObject({ isFull: true })
  // The phone cannot send its own large file either.
  await phone.client.call('sync.now', {})
  expect(await unread(phone)).toEqual(['Two', 'Three', 'Four'])
  // Someone made room and does not want to wait.
  isRefused = false
  await sync(laptop)
  expect(await laptop.client.call('sync.state', {})).not.toHaveProperty('isFull', true)
})

test('sends what was done while the clock was behind', async () => {
  const { laptop, phone, pass } = await inStorage()
  laptop.pass(-5 * 60)
  await read(laptop, 'One')
  laptop.pass(5 * 60)
  pass(5)
  for (const one of [laptop, phone]) await sync(one)
  expect(await unread(phone)).toEqual(['Two', 'Three', 'Four'])
})

test('what two devices change at the same time stays in the files', async () => {
  const { storage, laptop, phone, pass } = await inStorage()
  const id = await idOf(laptop, 'One')
  const both = () => Promise.all([sync(laptop), sync(phone)])
  pass(5)
  await read(laptop, 'One')
  await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
  for (let round = 0; round < 3; round++) await both()
  pass(5)
  await read(laptop, 'Two')
  await read(phone, 'Three')
  await both()
  const marks = [...storage.files.values()].flatMap(({ text }) => JSON.parse(text).marks)
  expect(marks.some(([article, isRead, at]) => article === id && isRead && at)).toBe(true)
})

test('a new storage counts when the connection breaks on the way, and the next round goes on from there', async () => {
  const { storage, laptop, phone, network, titles } = await withMonths()
  await laptop.client.call('sync.connect', place)
  network.end = () => Promise.reject(new TypeError('fetch failed'))
  const { client, pass } = await phone()
  // Nothing says yet that this is the right place.
  network.left = 1
  await expect(client.call('sync.connect', place)).rejects.toThrow('could not be reached')
  expect((await client.call('sync.state', {})).kind).toBeUndefined()
  network.left = 9
  expect((await client.call('sync.connect', place)).error).toContain('could not be reached')
  network.left = Number.POSITIVE_INFINITY
  const before = storage.log.length
  pass(5)
  expect((await client.call('sync.now', {})).error).toBeUndefined()
  // The laptop has 13 files, and 8 of them had arrived.
  expect(storage.log.slice(before).filter((line) => line.startsWith('GET'))).toHaveLength(5)
  expect((await client.call('data.export', {})).bookmarks).toHaveLength(titles.length)

  // A place that only shows its files is of no use.
  const other = await setup({}, { kind: 'phone' }, storage.http)
  storage.trouble = { status: 403, text: '', method: 'PUT' }
  await expect(other.client.call('sync.connect', place)).rejects.toThrow('may not write')
})

/** A server and devices that sync with it. `older` is one that only knows how to answer with everything. */
async function withServer(older = false, serverPages = pages) {
  const server = await setup(serverPages)
  const requests: { data: Snapshot; seen?: string[]; answer: Snapshot }[] = []
  /** What happens on a device while it waits for an answer. */
  const meanwhile: (() => Promise<unknown>)[] = []
  const service: Http = async (url, { body = '' } = {}) => {
    const input = JSON.parse(body)
    const { data, seen } = input
    const answer = await server.client.call('sync.exchange', older ? { data } : input)
    requests.push({ data, seen, answer })
    await meanwhile.pop()?.()
    return { ok: true, status: 200, url, text: JSON.stringify(answer), headers: new Headers() }
  }
  const device = async () => {
    const one = await setup({ ...pages }, { kind: 'phone' }, (url, options) =>
      url.startsWith('https://news.example/') ? service(url, options) : undefined,
    )
    await one.client.call('sync.connect', {
      kind: 'server',
      url: 'https://news.example',
      token: 'the key of this device',
    })
    await one.engine.tick()
    return one
  }
  await server.client.call('feeds.add', { url: feed })
  const [laptop, phone] = [await device(), await device()]
  for (const one of [laptop, phone, laptop, phone]) await sync(one)
  /** What a round of a device sends and gets. */
  const traffic = async (device: Device) => {
    await sync(device)
    const { data, answer } = requests.at(-1) ?? {}
    return { sent: data && sizes(data), got: answer && sizes(answer) }
  }
  const pass = (minutes: number) => {
    for (const one of [server, laptop, phone]) one.pass(minutes)
  }
  return { server, laptop, phone, pass, traffic, meanwhile, requests, service }
}

test('exchanges only what changed with a server', async () => {
  const { server, laptop, phone, pass, traffic } = await withServer()
  for (const one of [laptop, phone]) expect(await traffic(one)).toEqual({ sent: {}, got: {} })
  pass(5)
  await read(laptop, 'One')
  await read(server, 'Two')
  expect(await traffic(laptop)).toEqual({ sent: { marks: 1 }, got: { marks: 1 } })
  expect(await traffic(phone)).toEqual({ sent: {}, got: { marks: 2 } })
  expect(await traffic(laptop)).toEqual({ sent: {}, got: {} })
  for (const one of [server, laptop, phone]) expect(await unread(one)).toEqual(['Three', 'Four'])
  pass(day)
  expect((await traffic(phone)).sent).toMatchObject({ feeds: 1, marks: 2 })
  expect(await traffic(phone)).toEqual({ sent: {}, got: {} })
})

test.each([
  { name: 'a server', older: false },
  { name: 'an older server', older: true },
])('$name gets the text of a bookmark only once', async ({ older }) => {
  const { server, laptop, phone, pass, requests } = await withServer(older, later)
  for (const [device, title] of [
    [phone, 'Three'],
    [phone, 'Four'],
    [laptop, 'Two'],
  ] as const)
    await device.client.call('articles.mark', {
      ids: [await idOf(device, title)],
      bookmarked: true,
    })
  // Nobody syncs until it is time for everything again.
  pass(day)
  const texts = async (device: Device) => {
    const before = requests.length
    await sync(device)
    return requests.slice(before).map(({ data, answer }) => ({
      sent: data.bookmarks.map(({ title }) => title),
      got: answer.bookmarks.map(({ title }) => title),
    }))
  }
  const all = ['Four', 'Three', 'Two']
  if (!older) {
    // What changed lately goes first, and then nothing is missing any more.
    expect(await texts(phone)).toEqual([
      { sent: ['Four', 'Three'], got: [] },
      { sent: [], got: [] },
    ])
    expect(await texts(laptop)).toEqual([
      { sent: ['Two'], got: ['Four', 'Three'] },
      { sent: [], got: [] },
    ])
  }
  for (const one of [phone, laptop, phone]) await sync(one)
  for (const one of [phone, laptop, server]) expect((await bookmarks(one)).toSorted()).toEqual(all)
  // An older server does not say what is new in its answer, so a device tells that once more.
  pass(5 * day)
  if (older) for (const one of [phone, laptop]) await sync(one)
  pass(5 * day)
  for (const one of [phone, laptop])
    expect(await texts(one)).toEqual([
      { sent: [], got: older ? all : [] },
      { sent: [], got: older ? all : [] },
    ])

  // Whoever has lost some gets them again, and nothing else.
  const lose = async ({ engine }: Device, title: string) => {
    const { db } = engine.system
    await db.run(
      'DELETE FROM marks WHERE article_id IN (SELECT id FROM articles WHERE title = ?)',
      [title],
    )
    await db.run('DELETE FROM articles WHERE title = ?', [title])
  }
  await lose(server, 'Two')
  await lose(phone, 'Three')
  pass(5 * day)
  expect((await texts(phone)).slice(1)).toEqual([
    { sent: [], got: older ? ['Four', 'Three'] : ['Three'] },
    { sent: ['Two'], got: older ? all : [] },
  ])
  for (const one of [phone, laptop, server]) expect((await bookmarks(one)).toSorted()).toEqual(all)
})

test('a whole text takes the place of a teaser on the server, but not where others read it as well', async () => {
  const { server, laptop, phone, pass, requests } = await withServer()
  const long = `<p>${'The harbour is closed until the storm is over. '.repeat(40)}</p>`
  const save = async (title: string) => {
    const id = await idOf(phone, title)
    for (const { client } of [laptop, phone])
      await client.call('articles.mark', { ids: [id], bookmarked: true })
    // The person opens it a few days later, and only then the phone loads the whole article.
    for (let round = 0; round < 2; round++) {
      for (const one of [laptop, phone]) await sync(one)
      pass(5 * day)
    }
    await sync(phone)
    await phone.engine.system.db.run(
      'UPDATE articles SET full_content = ?, words = 360 WHERE id = ?',
      [long, id],
    )
  }
  const sent = async () => {
    const before = requests.length
    pass(day)
    await sync(phone)
    return requests.slice(before).flatMap(({ data }) => data.bookmarks.map(({ title }) => title))
  }
  await save('Two')
  expect(await sent()).toEqual(['Two'])
  expect(await sent()).toEqual([])
  pass(day)
  await sync(laptop)
  for (const { client } of [server, laptop]) {
    const { articles } = await client.call('articles.list', { query: 'storm' })
    expect(articles.map(({ title }) => title)).toEqual(['Two'])
  }
  for (const name of ['Ada', 'Ben'])
    await createUser(server.engine.system, { name, role: 'member' })
  await save('Three')
  expect(await sent()).toEqual([])
})

const whole = `<html><body><article>${'<p>The harbour is closed until the storm is over, and nobody knows when that will be.</p>'.repeat(20)}</article></body></html>`

test('the whole text of an old bookmark travels with the next round, and only once', async () => {
  const found = async ({ client }: Device) =>
    (await client.call('articles.list', { query: 'storm' })).articles.map(({ title }) => title)
  /** A year ago, both devices saved it and have told each other everything since. */
  const save = async ({ laptop, phone, pass }: Pick<Pair, 'laptop' | 'phone' | 'pass'>) => {
    const id = await idOf(phone, 'Two')
    await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
    for (let round = 0; round < 3; round++) {
      for (const one of [laptop, phone]) await sync(one)
      pass(round < 2 ? 365 * day : 5)
    }
    phone.pages['https://site.example/Two'] = whole
    await phone.client.call('articles.loadFull', { id })
  }

  const storage = await inStorage()
  await save(storage)
  expect(await storage.written(storage.phone)).toEqual([
    { name: 'flugpost small', has: { bookmarks: 1, feeds: 1 } },
  ])
  await sync(storage.laptop)
  expect(await found(storage.laptop)).toEqual(['Two'])
  for (let round = 0; round < 4; round++) {
    storage.pass(5)
    for (const one of [storage.laptop, storage.phone])
      expect(await storage.written(one)).toEqual([])
  }

  const online = await withServer()
  await save(online)
  const { laptop, phone, server, traffic, pass } = online
  const text = { bookmarks: 1, feeds: 1 }
  expect(await traffic(phone)).toEqual({ sent: text, got: {} })
  expect(await found(server)).toEqual(['Two'])
  expect(await traffic(laptop)).toEqual({ sent: {}, got: text })
  expect(await found(laptop)).toEqual(['Two'])
  for (let round = 0; round < 4; round++) {
    pass(5)
    for (const one of [laptop, phone]) expect(await traffic(one)).toEqual({ sent: {}, got: {} })
  }
})

test('the whole texts that a folder needs of all bookmarks wait for the files of the months', async () => {
  const { laptop, phone, pass, written } = await inStorage()
  const saved = ['One', 'Two', 'Three']
  const ids = await Promise.all(saved.map((title) => idOf(laptop, title)))
  await laptop.client.call('articles.mark', { ids, bookmarked: true })
  for (const title of saved) laptop.pages[`https://site.example/${title}`] = whole
  for (const minutes of [0, 5 * day, 5]) {
    pass(minutes)
    for (const one of [laptop, phone]) await sync(one)
  }
  const { files } = await filesSince(forUser(laptop.engine.system, 'local'), 0, 100)
  expect(files.every(({ content }) => content.includes('storm'))).toBe(true)
  // Otherwise every change of this day would send all of them again.
  expect(await written(laptop)).toEqual([])
  pass(day)
  expect((await written(laptop)).map(({ name }) => name)).toEqual(['flugpost b202612'])
  await sync(phone)
  const { articles } = await phone.client.call('articles.list', { query: 'storm' })
  expect(articles).toHaveLength(3)
})

test('a server also takes the whole text of an article that its feed no longer had', async () => {
  const { server, laptop, phone, pass } = await withServer(false, later)
  const { db } = server.engine.system
  for (const name of ['Ada', 'Ben'])
    await createUser(server.engine.system, { name, role: 'member' })
  const saved = ['Two', 'Three']
  const ids = await Promise.all(saved.map((title) => idOf(phone, title)))
  await phone.client.call('articles.mark', { ids, bookmarked: true })
  const round = async (minutes = 0) => {
    for (const one of [phone, laptop]) await sync(one)
    pass(minutes)
  }
  await round(5 * day)
  await round(5)
  const load = async (index: number) => {
    phone.pages[`https://site.example/${saved[index]}`] = whole
    await phone.client.call('articles.loadFull', { id: ids[index] as string })
  }
  const found = async () =>
    Promise.all(
      [server, laptop].map(async ({ client }) =>
        (await client.call('articles.list', { query: 'storm' })).articles
          .map(({ title }) => title)
          .sort(),
      ),
    )
  await load(0)
  await round()
  expect(await found()).toEqual([['Two'], ['Two']])

  // The texts also stay when the feed brings the articles after all, as long as nobody else reads them. And the other
  // devices hear of the last one, although a filter hides the article at once.
  await db.run('DELETE FROM users')
  await server.client.call('rules.save', {
    kind: 'mute',
    name: 'Three',
    spec: { terms: ['three'] },
  })
  await load(1)
  await sync(phone)
  server.pages[feed] = pages[feed] as string
  pass(60)
  await server.engine.tick()
  const [copies] = await db.all<{ count: number }>(
    "SELECT count(*) AS count FROM articles WHERE id LIKE '%~%'",
  )
  expect(copies).toEqual({ count: 0 })
  await sync(laptop)
  expect(await found()).toEqual([
    ['Three', 'Two'],
    ['Three', 'Two'],
  ])
  expect(await idOf(server, 'Two')).toBe(ids[0])
})

test('a whole text from before an edit and a bookmark reaches a server that has only the new teaser', async () => {
  const { server, laptop, phone, pass } = await withServer(false, later)
  const id = await idOf(phone, 'Four')
  phone.pages['https://site.example/Four'] = whole
  await phone.client.call('articles.loadFull', { id })
  const edited = rss('Alpha', [{ title: 'One' }, { title: 'Four', text: 'A new teaser.', age: 4 }])
  pass(5 * day)
  for (const one of [phone, laptop, server]) {
    one.pages[feed] = edited
    await one.engine.tick()
  }
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  await sync(laptop)
  for (const minutes of [day, 5, 5, day, 5]) {
    pass(minutes)
    for (const one of [phone, laptop]) await sync(one)
  }
  for (const { client } of [server, laptop]) {
    const { articles } = await client.call('articles.list', { query: 'storm' })
    expect(articles).toMatchObject([{ title: 'Four' }])
  }
})

test('devices get more texts than one answer holds, and none of them twice', async () => {
  const { server, laptop, pass, requests, service, meanwhile } = await withServer()
  const { db } = server.engine.system
  const count = async ({ client }: Device) =>
    (await client.call('data.export', {})).bookmarks.length
  /** The bookmarks that went in either direction since the last time. */
  const texts = () =>
    requests.splice(0).flatMap(({ data, answer }) => [...data.bookmarks, ...answer.bookmarks])
  const { feeds } = await server.client.call('feeds.list', {})
  const saved = Array.from({ length: 60 }, (_, index) => `saved-${index}`)
  await db.run(
    `INSERT INTO articles (id, feed_id, guid, title, excerpt, content, words, published_at, fetched_at, story_id)
      SELECT value, ?, value, value, '', ?, 9000, ?, ?, value FROM json_each(?)`,
    [feeds[0]?.id as string, 'harbour '.repeat(5000), start, start, JSON.stringify(saved)],
  )
  await db.run(
    "INSERT INTO articles_fts (rowid, title, excerpt, content) SELECT n, title, '', '' FROM articles WHERE id LIKE 'saved-%'",
  )
  await server.client.call('articles.mark', { ids: saved, bookmarked: true })
  // For a device that was there before, it is news.
  pass(5)
  const isLost = () => Promise.reject(new TypeError('fetch failed'))
  texts()
  meanwhile.push(isLost, async () => {})
  expect((await laptop.client.call('sync.now', {})).error).toContain('could not be reached')
  expect(texts()).toHaveLength(60)
  // The second answer got lost, and only that one is needed again.
  await sync(laptop)
  expect(texts()).toHaveLength(10)
  expect(await count(laptop)).toBe(60)

  let left = 1
  const phone = await setup({ ...pages }, { kind: 'phone' }, (url, options) => {
    if (!url.startsWith('https://news.example/')) return undefined
    return left-- > 0 ? service(url, options) : Promise.reject(new TypeError('fetch failed'))
  })
  const token = 'the key of this device'
  const place = { kind: 'server', url: 'https://news.example', token } as const
  // The connection breaks after the first answer. What was in it stays, and so does the place.
  expect((await phone.client.call('sync.connect', place)).error).toContain('could not be reached')
  expect(await count(phone)).toBe(50)
  left = Number.POSITIVE_INFINITY
  phone.pass(20)
  texts()
  for (let round = 0; round < 3; round++) {
    await sync(phone)
    pass(day)
    phone.pass(day)
  }
  expect(await count(phone)).toBe(60)
  expect(texts()).toHaveLength(10)
})

test('a server that lost something gets it back within a day', async () => {
  const { server, laptop, pass } = await withServer()
  pass(5)
  await read(laptop, 'One')
  await sync(laptop)
  await server.engine.system.db.run('DELETE FROM marks')
  pass(day)
  await sync(laptop)
  expect(await unread(server)).toEqual(['Two', 'Three', 'Four'])
})

test('gets along with a server that always answers with everything', async () => {
  const { server, laptop, phone, pass, traffic } = await withServer(true)
  pass(5)
  await read(laptop, 'One')
  expect(await traffic(laptop)).toMatchObject({ sent: { marks: 1 }, got: { feeds: 1, marks: 1 } })
  expect(await traffic(laptop)).toMatchObject({ sent: {}, got: { feeds: 1, marks: 1 } })
  await sync(phone)
  for (const one of [server, phone]) expect(await unread(one)).toEqual(['Two', 'Three', 'Four'])
})

/** What an AI wrote about an article some days ago. */
const writeAbout = (device: Device, id: string, days = 0) =>
  device.engine.system.db.run(
    `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, created_at) VALUES ('local', ?, 'Better', 'small', 'p', ?)`,
    [id, device.engine.system.now() - days * day * 60_000],
  )

test('an AI text on a server goes along with a bookmark that comes later', async () => {
  const { server, phone, pass } = await withServer(false, later)
  const id = await idOf(phone, 'Four')
  await writeAbout(phone, id)
  await sync(phone)
  pass(5)
  await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
  await sync(phone)
  expect(await bookmarks(server)).toEqual(['Better'])
})

test('what is added to an older AI text reaches the others at once', async () => {
  const { server, laptop, phone, pass } = await withServer()
  const id = await idOf(server, 'One')
  await writeAbout(server, id, 5)
  pass(day)
  for (const one of [laptop, phone]) await sync(one)
  const write = (title: string, content: string) =>
    phone.engine.system.db.run(
      `UPDATE ai_texts SET title = ?, content = ?, content_model = 'm', content_prompt = 'p', created_at = ?`,
      [title, content, phone.engine.system.now()],
    )
  await write('Better', 'Shorter')
  for (const one of [phone, laptop]) await sync(one)
  const texts = () => laptop.engine.system.db.all('SELECT title, content FROM ai_texts')
  expect(await texts()).toMatchObject([{ content: 'Shorter' }])
  // Whoever asks for another version later wants to see that one everywhere.
  pass(5)
  await write('Neu', 'Translated')
  for (const one of [phone, laptop, phone]) await sync(one)
  expect(await texts()).toEqual([{ title: 'Neu', content: 'Translated' }])
})

test('puts no more into one value than Cloudflare takes, however much someone has read', async () => {
  // It takes 2 MB. A third of it, with a third of the articles, keeps this test short.
  const most = 2_000_000 / 3
  const db = openNodeDb(':memory:')
  const check = (params: unknown[] = []) => {
    if (params.some((value) => String(value).length > most)) throw new Error('TOOBIG')
  }
  const strict: ReturnType<typeof openNodeDb> = {
    close: () => db.close(),
    all: async (sql, params) => {
      check(params)
      return db.all(sql, params)
    },
    run: async (sql, params) => {
      check(params)
      return db.run(sql, params)
    },
    batch: async (statements) => {
      for (const { params } of statements) check(params)
      return db.batch(statements)
    },
  }
  const server = await setup({}, {}, undefined, strict)
  const empty = await server.client.call('data.export', {})
  const marks = Array.from({ length: 30_000 }, (_, index) => [
    `${index}`.padStart(22, 'a'),
    1,
    null,
    null,
    0,
    server.engine.system.now(),
    null,
  ])
  const answer = await server.client.call('sync.exchange', { data: { ...empty, marks } })
  expect(answer.marks).toHaveLength(30_000)
})

test('a server that went back to a backup gets a bookmark again', async () => {
  const { server, phone, pass } = await withServer(false, later)
  const id = await idOf(phone, 'Four')
  await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
  await sync(phone)
  const { db } = server.engine.system
  await db.batch([
    { sql: 'DELETE FROM marks' },
    { sql: "DELETE FROM articles WHERE id LIKE '%~%'" },
  ])
  // This brings the mark alone, because the phone knows that the server had the rest.
  pass(5)
  await read(phone, 'Four')
  await sync(phone)
  pass(day)
  await sync(phone)
  expect(await bookmarks(server)).toEqual(['Four'])
})

test('finishes a bookmark that is not in the search index because the app was closed', async () => {
  const { server, laptop, phone, pass } = await withServer()
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  for (const one of [laptop, phone]) await sync(one)
  const { db } = phone.engine.system
  const missIt = () =>
    db.run("DELETE FROM articles_fts WHERE rowid = (SELECT n FROM articles WHERE title = 'Two')")
  await missIt()
  const found = async () =>
    (await phone.client.call('articles.list', { query: 'Two' })).articles.length
  expect(await found()).toBe(0)
  pass(day)
  await sync(phone)
  expect(await found()).toBe(1)

  // It is still the only one that can give it to a server that lost it.
  await missIt()
  await server.engine.system.db.run('DELETE FROM marks')
  await server.engine.system.db.run("DELETE FROM articles WHERE title = 'Two'")
  pass(5 * day)
  await sync(phone)
  expect(await bookmarks(server)).toEqual(['Two'])
})

test('a backup that is restored during a round reaches the others with the next one', async () => {
  const { server, phone, pass, meanwhile } = await withServer()
  await read(phone, 'Two')
  const data = await phone.client.call('data.export', {})
  // The other devices have heard of this long ago.
  for (const { engine } of [server, phone]) await engine.system.db.run('DELETE FROM marks')
  pass(3 * day)
  for (let round = 0; round < 2; round++) await sync(phone)
  pass(5)
  meanwhile.push(() => phone.client.call('data.import', { data }))
  await sync(phone)
  expect(await unread(server)).toContain('Two')
  await sync(phone)
  expect(await unread(server)).not.toContain('Two')
})

/** An administrator puts back the database of a server as it was when this was called. */
async function backupOf(server: Device) {
  const file = join(mkdtempSync(join(tmpdir(), 'flugpost-')), 'backup.db')
  await server.engine.system.db.run('VACUUM INTO ?', [file])
  return async () => {
    const minutes = (server.engine.system.now() - start) / 60_000
    Object.assign(server, await setup(server.pages, {}, undefined, openNodeDb(file)))
    server.pass(minutes)
  }
}

test('tells everything again, and only once, when the server was restored from a backup', async () => {
  const { server, laptop, phone, pass, traffic } = await withServer()
  const id = await idOf(phone, 'Four')
  await server.client.call('articles.mark', { ids: [id], bookmarked: true })
  for (const one of [laptop, phone]) await sync(one)
  const restore = await backupOf(server)
  pass(3 * 60)
  await read(phone, 'One')
  await phone.client.call('articles.mark', { ids: [await idOf(phone, 'Two')], bookmarked: true })
  await phone.client.call('articles.mark', { ids: [id], bookmarked: false })
  // Only the laptop hears of what was done on the server itself.
  await read(server, 'Three')
  for (const one of [phone, laptop]) await sync(one)
  await restore()
  expect(await unread(server)).toEqual(['One', 'Two', 'Three', 'Four'])

  // The laptop is first, and brings as many news as the server had before.
  pass(5)
  expect((await traffic(laptop)).sent).toMatchObject({ feeds: 1, marks: 4 })
  pass(5)
  expect((await traffic(phone)).sent).toMatchObject({ feeds: 1, marks: 4 })
  for (const one of [server, laptop, phone]) {
    expect(await unread(one)).toEqual(['Two', 'Four'])
    // What was removed since stays away.
    expect(await bookmarks(one)).toEqual(['Two'])
  }
  for (const one of [laptop, phone, laptop, phone]) {
    pass(5)
    expect(await traffic(one)).toEqual({ sent: {}, got: {} })
  }
})

test('a phone whose connection breaks tells a restored server everything with the next round', async () => {
  const { server, phone, pass, meanwhile, traffic } = await withServer()
  const restore = await backupOf(server)
  await read(phone, 'One')
  await sync(phone)
  await restore()
  const isLost = () => Promise.reject(new TypeError('fetch failed'))
  pass(5)
  // The first answer arrives, and the one to everything does not.
  meanwhile.push(isLost, async () => {})
  expect((await phone.client.call('sync.now', {})).error).toContain('could not be reached')
  pass(5)
  expect((await traffic(phone)).sent).toMatchObject({ feeds: 1, marks: 1 })
  pass(5)
  expect(await traffic(phone)).toEqual({ sent: {}, got: {} })
  expect(await unread(server)).toEqual(['Two', 'Three', 'Four'])
})

test('a round that broke off knows how much the server had heard by then', async () => {
  const { server, phone, pass, meanwhile, requests } = await withServer()
  const restore = await backupOf(server)
  await phone.client.call('articles.mark', { ids: [await idOf(phone, 'One')], bookmarked: true })
  pass(5)
  meanwhile.push(
    () => Promise.reject(new TypeError('fetch failed')),
    // The first answer has no room for all texts, and the one with the rest gets lost.
    async () => Object.assign(requests.at(-1)?.answer ?? {}, { more: ['a text'] }),
  )
  expect((await phone.client.call('sync.now', {})).error).toContain('could not be reached')
  expect(await bookmarks(server)).toEqual(['One'])
  await restore()
  pass(5)
  await sync(phone)
  expect(await bookmarks(server)).toEqual(['One'])
})

test.each(['without an AI', 'with an AI'])(
  'a phone %s gets what is new from a server that has no room left',
  async (kind) => {
    const { server, phone, pass } = await withServer()
    if (kind === 'with an AI') {
      Object.assign(
        phone.engine.system.host,
        fakeAi(() => '[]'),
      )
      const connection = { provider: 'custom', baseUrl: 'https://ai.example/v1' }
      await phone.client.call('ai.connect', connection)
      await sync(phone)
    }
    await read(server, 'One')
    const full = () => Promise.reject(new Error('database or disk is full'))
    const { db } = server.engine.system
    const { run, batch } = db
    // As on a server that got its last update when there was no room any more.
    await run("DELETE FROM settings WHERE key = 'device:id'")
    Object.assign(db, { run: full, batch: full })
    pass(120)
    await sync(phone)
    expect(await unread(phone)).toEqual(['Two', 'Three', 'Four'])
    Object.assign(db, { run, batch })
    await read(phone, 'Two')
    await sync(phone)
    expect(await unread(server)).toEqual(['Three', 'Four'])
  },
)

test('sends a feed that was followed again only once to a device that does not know when it was removed', async () => {
  const { server, pass, requests } = await withServer()
  const { client } = server
  const [followed] = (await client.call('feeds.list', {})).feeds
  await client.call('feeds.remove', { id: followed?.id ?? '' })
  pass(5)
  await client.call('feeds.add', { url: feed })
  // What a device says that has nothing new.
  const { data } = requests.at(-1) ?? {}
  const ask = (seen: string[]) => client.call('sync.exchange', { data, seen })
  const got = await ask([])
  expect(got.feeds).toMatchObject([{ url: feed, removedAt: expect.any(Number) }])
  const feeds = got.feeds.map(({ removedAt: _, ...rest }) => rest)
  for (const known of [got, { ...got, feeds }])
    expect((await ask(namesOf(known))).feeds).toEqual([])
})

test('takes no server for a restored one that only has another clock or hears much from others', async () => {
  const { server, laptop, phone, pass, traffic } = await withServer()
  // Nobody has changed anything since this backup.
  await (await backupOf(server))()
  for (const minutes of [5, -3 * 60, 6 * 60]) {
    server.pass(minutes)
    await read(server, minutes < 0 ? 'One' : 'Two')
    for (const one of [laptop, phone]) {
      expect((await traffic(one)).sent).toEqual({})
      expect(await traffic(one)).toEqual({ sent: {}, got: {} })
    }
  }
  const context = forUser(server.engine.system, 'local')
  for (let others = 0; others < 290; others++) await nextMoment(context, undefined, true)
  pass(5)
  await read(phone, 'Three')
  expect(await traffic(phone)).toEqual({ sent: { marks: 1 }, got: {} })
  // The list does not grow for ever.
  for (let others = 0; others < 20; others++) await nextMoment(context, undefined, true)
  const { db } = server.engine.system
  expect(
    await db.all(
      "SELECT json_array_length(value) AS count FROM settings WHERE key = 'device:moments'",
    ),
  ).toEqual([{ count: 300 }])
})

test('a storage that was put back to an older state has everything again after a round of each device', async () => {
  const { storage, laptop, phone, device, place, pass } = await inStorage()
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  const states: (typeof storage.files)[] = []
  for (const title of ['One', 'Two', 'Three', 'Four']) {
    for (const one of [laptop, phone]) await sync(one)
    states.push(new Map([...storage.files].map(([name, file]) => [name, { ...file }])))
    pass(title === 'Two' ? day : 5)
    await read(title === 'Three' ? phone : laptop, title)
  }
  for (const one of [laptop, phone]) await sync(one)
  for (const state of states) {
    storage.files.clear()
    // A storage gives a file that comes back another version.
    for (const [name, file] of state) storage.files.set(name, { ...file, version: Math.random() })
    pass(5)
    for (const one of [laptop, phone]) await sync(one)
    const tablet = await device()
    tablet.pages[feed] = rss('Alpha', [])
    tablet.pass((laptop.engine.system.now() - start) / 60_000)
    await tablet.client.call('sync.connect', place)
    expect(await bookmarks(tablet)).toEqual(['Two'])
    const { marks } = await tablet.client.call('data.export', {})
    expect(marks.filter(([, read]) => read)).toHaveLength(4)
  }
})
