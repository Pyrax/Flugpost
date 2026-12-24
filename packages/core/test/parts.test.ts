import { expect, test } from 'vitest'
import type { Http } from '../src/index.ts'
import type { Snapshot } from '../src/snapshot.ts'
import { createWebdav } from './services.ts'
import { rss, setup } from './setup.ts'

const feed = 'https://alpha.example/feed'
const pages = {
  [feed]: rss(
    'Alpha',
    ['One', 'Two', 'Three', 'Four'].map((title, index) => ({ title, age: index + 1 })),
  ),
}
const day = 24 * 60
type Device = Awaited<ReturnType<typeof setup>>

const idOf = async ({ client }: Device, name: string) =>
  (await client.call('articles.list', {})).articles.find(({ title }) => title === name)
    ?.id as string
const unread = async ({ client }: Device) =>
  (await client.call('articles.list', { view: 'unread' })).articles.map(({ title }) => title)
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
  const device = () => setup(pages, { kind: 'phone' }, storage.http)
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

  // Without any news, there is no reason to write everything again.
  pass(day)
  for (const one of [laptop, phone]) expect(await written(one)).toEqual([])
  await read(laptop, 'Four')
  expect(await written(laptop)).toEqual([
    { name: 'flugpost large', has: { feeds: 1, settings: 1, marks: 4 } },
  ])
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

/** A server and devices that sync with it. `older` is one that only knows how to answer with everything. */
async function withServer(older = false) {
  const server = await setup(pages)
  const requests: { data: Snapshot; known?: string[]; answer: Snapshot }[] = []
  const service: Http = async (url, { body = '' } = {}) => {
    const { data, known } = JSON.parse(body)
    const answer = await server.client.call('sync.exchange', older ? { data } : { data, known })
    requests.push({ data, known, answer })
    return { ok: true, status: 200, url, text: JSON.stringify(answer), headers: new Headers() }
  }
  const device = async () => {
    const one = await setup(pages, { kind: 'phone' }, (url, options) =>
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
  return { server, laptop, phone, pass, traffic }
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
