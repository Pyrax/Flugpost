import { expect, test } from 'vitest'
import type { Http } from '../src/index.ts'
import type { Snapshot } from '../src/snapshot.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { createWebdav } from './services.ts'
import { rss, setup } from './setup.ts'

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

/** Two devices that meet in a storage and have everything of each other. */
async function inStorage() {
  const storage = createWebdav()
  const place = {
    kind: 'webdav',
    user: 'ada',
    password: 'app password',
    url: 'https://cloud.example/dav',
  } as const
  const device = () => setup({ ...pages }, { kind: 'phone' }, storage.http)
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
        name: name.replace(/-[a-z0-9]+?(new)?\.json/, (_, small) => (small ? ' small' : ' large')),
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

test('a new device gets everything from both files of the others', async () => {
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

test('keeps to its two files in a folder, which has no versions, and after choosing the place again', async () => {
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

/** A server and devices that sync with it. `older` is one that only knows how to answer with everything. */
async function withServer(older = false, serverPages = pages) {
  const server = await setup(serverPages)
  const requests: { data: Snapshot; seen?: string[]; answer: Snapshot }[] = []
  /** What happens on a device while it waits for an answer. */
  const meanwhile: (() => Promise<unknown>)[] = []
  const service: Http = async (url, { body = '' } = {}) => {
    const { data, seen } = JSON.parse(body)
    const answer = await server.client.call('sync.exchange', older ? { data } : { data, seen })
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
  return { server, laptop, phone, pass, traffic, meanwhile }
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
  const { laptop, phone, pass } = await withServer()
  await laptop.client.call('articles.mark', { ids: [await idOf(laptop, 'Two')], bookmarked: true })
  for (const one of [laptop, phone]) await sync(one)
  const { db } = phone.engine.system
  await db.run(
    "DELETE FROM articles_fts WHERE rowid = (SELECT n FROM articles WHERE title = 'Two')",
  )
  const found = async () =>
    (await phone.client.call('articles.list', { query: 'Two' })).articles.length
  expect(await found()).toBe(0)
  pass(day)
  await sync(phone)
  expect(await found()).toBe(1)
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
