import { expect, test } from 'vitest'
import { createUser } from '../src/accounts.ts'
import { createWebdav } from './services.ts'
import { type Item, rss, setup } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const hour = 60
const day = 24 * hour

const story = (text: string): Item => ({ title: 'Storm', guid: 'storm', text: `<p>${text}</p>` })
const first = 'The storm has reached the coast and 12 people were injured.'
const second = 'The storm has reached the coast and 15 people were injured.'

type Engine = Awaited<ReturnType<typeof setup>>

const idOf = async ({ client }: Engine, name = 'Storm') =>
  (await client.call('articles.list', { limit: 100 })).articles.find(({ title }) => title === name)
    ?.id as string

/** The older ones first, as their texts or titles. */
const versionsOf = async (
  { client }: Engine,
  id: string,
  key: 'title' | 'content' | 'whole' = 'content',
) =>
  (await client.call('articles.versions', { id })).versions
    .map((version) => version[key]?.replace(/<[^>]+>/g, ''))
    .reverse()

/** Follows a feed with these articles. */
async function follow(items: Item[]) {
  const one = await setup({ [alpha]: rss('Alpha', items) })
  await one.client.call('feeds.add', { url: alpha })
  const visit = async (next: Item[], minutes = day) => {
    one.pages[alpha] = rss('Alpha', next)
    one.pass(minutes)
    await one.engine.tick()
  }
  return { ...one, visit }
}

test('keeps every version of an article that its feed edits', async () => {
  const one = await follow([story(first)])
  const { client, engine, visit, pass } = one
  const id = await idOf(one)
  const row = async () => (await client.call('articles.list', {})).articles[0]
  expect(await row()).toMatchObject({ editedAt: null, editedSinceRead: false })
  const begin = engine.system.now()
  await client.call('articles.track', { id, seconds: 5 })

  await visit([story(second)])
  const editedAt = engine.system.now()
  expect(await row()).toMatchObject({ editedAt, editedSinceRead: true })
  await visit([{ ...story(second), title: 'Heavy storm' }])
  expect(await versionsOf(one, id)).toEqual([first, second, second])
  expect(await versionsOf(one, id, 'title')).toEqual(['Storm', 'Storm', 'Heavy storm'])
  const { versions, openedAt } = await client.call('articles.versions', { id })
  expect(versions.map(({ at }) => at)).toEqual([engine.system.now(), editedAt, begin])
  expect(openedAt).toBe(begin)

  // Whoever has read it again knows about it.
  pass(1)
  await client.call('articles.track', { id, seconds: 5 })
  expect(await row()).toMatchObject({ editedAt: editedAt + day * 60_000, editedSinceRead: false })

  // A live blog changes all day long. Its beginning and the newest versions stay.
  for (let count = 16; count < 40; count++)
    await visit([story(second.replace('15', String(count)))], day)
  const texts = await versionsOf(one, id)
  expect(texts).toHaveLength(13)
  expect(texts[0]).toBe(first)
  expect(texts.at(-1)).toContain('39 people')
  expect(texts.at(-2)).toContain('38 people')
})

test('dates, counters, links and small signs are no edit', async () => {
  const body = `${first} It moves on to the north, and the trains will not run before the weekend.`
  const text = (extra: string) => ({ title: 'Storm', text: `<p>${body}</p>${extra}` })
  const one = await follow([text('<p>Comments: 3</p><p><a href="https://a.example/1">Read on</a>')])
  const id = await idOf(one)
  for (const extra of [
    '<p>Comments: 41</p><p><a href="https://a.example/1">Read on</a></p>',
    '<p>Comments: 41</p><p><a href="https://a.example/2?utm_source=x">Another story</a></p>',
    '<p>Updated: 24 December 2026, 10:14</p><p>Comments: 52</p><img src="https://a.example/ad.png">',
  ])
    await one.visit([text(extra)])
  await one.visit([{ title: 'Storm', text: `<div>${body.replaceAll('.', '&hellip;')}</div>` }])
  expect(await versionsOf(one, id)).toHaveLength(1)
  expect((await one.client.call('articles.list', {})).articles[0]?.editedAt).toBeNull()

  // Neither is a feed that has another form from one day to the next.
  const many = (note: string) =>
    Array.from({ length: 8 }, (_, index) => ({
      title: `Part ${index}`,
      text: `<p>Part ${index} is about something else than the others.</p><p>${note}</p>`,
    }))
  await one.visit(many('It was written by our people at the coast.'))
  await one.visit(many('Support our work with a subscription, it costs less than one coffee.'))
  const part = await idOf(one, 'Part 3')
  expect(await versionsOf(one, part)).toHaveLength(1)
  expect((await one.client.call('articles.get', { id: part })).content).toContain('subscription')
})

const link = 'https://site.example/storm'
const sentence = 'The water stands high in the streets, and the harbour is closed until tomorrow. '
const page = (text: string, repeat = 9) =>
  `<html><body><article>${`<p>${text} ${sentence.repeat(3)}</p>`.repeat(repeat)}</article></body></html>`

test('asks the website again after an edit, and keeps the whole text from before', async () => {
  const one = await follow([story(first)])
  const { client, pages, visit } = one
  const id = await idOf(one)
  pages[link] = page('Twelve people were injured.')
  await client.call('articles.loadFull', { id })
  const load = (again = false) => client.call('articles.loadFull', { id, again })
  const last = async () => (await versionsOf(one, id, 'whole')).map((text) => text?.slice(0, 27))

  // The words of the feed are the same, and its later date says that the page may have changed.
  await visit([{ ...story(first), age: -20 }])
  expect(await client.call('articles.get', { id })).toMatchObject({ full: true, stale: true })
  pages[link] = page('Fifteen people were injured.')
  expect(await load()).toMatchObject({ full: true, stale: false })
  expect(await last()).toEqual(['Twelve people were injured.', 'Fifteen people were injured'])
  expect(await client.call('articles.get', { id })).toMatchObject({ full: true, stale: false })

  // Without a sign from the feed, only someone who asks for it goes there again.
  pages[link] = page('Sixteen people were injured.')
  expect((await load()).content).toContain('Fifteen')
  expect((await load(true)).content).toContain('Sixteen')
  expect(await last()).toHaveLength(3)
  // The same page again is no new version, and one that now asks for money takes nothing away.
  await load(true)
  pages[link] = page('Subscribe to read on.', 2)
  expect(await load(true)).toMatchObject({ full: true })
  expect((await client.call('articles.get', { id })).content).toContain('Sixteen')
  expect(await last()).toHaveLength(3)

  // An edit in the feed ends the time of the whole text as well.
  await visit([story(second)])
  expect(await client.call('articles.get', { id })).toMatchObject({ full: false })
  expect(await last()).toEqual([
    'Twelve people were injured.',
    'Fifteen people were injured',
    'Sixteen people were injured',
    undefined,
  ])
})

const place = {
  kind: 'webdav',
  user: 'ada',
  password: 'app password',
  url: 'https://cloud.example/dav',
} as const

/** Devices that share a storage, each with a web of its own, because each sees a feed at another time. */
async function shared(items: Item[]) {
  const storage = createWebdav()
  const device = async () => {
    const one = await setup({ [alpha]: rss('Alpha', items) }, { kind: 'phone' }, storage.http)
    return {
      ...one,
      sync: async () =>
        expect(await one.client.call('sync.now', {})).toMatchObject({ error: undefined }),
      visit: async (next: Item[]) => {
        one.pages[alpha] = rss('Alpha', next)
        one.pass(day)
        await one.engine.tick()
      },
    }
  }
  const [laptop, phone] = [await device(), await device()]
  await laptop.client.call('feeds.add', { url: alpha })
  for (const one of [laptop, phone]) await one.client.call('sync.connect', place)
  return { storage, laptop, phone }
}

test('a device shows the versions that only another one has fetched', async () => {
  const other = (text: string): Item => ({ title: 'Harbour', text: `<p>${text}</p>` })
  const { laptop, phone, storage } = await shared([story(first), other('The harbour is closed.')])
  const id = await idOf(laptop)
  await laptop.client.call('articles.track', { id, seconds: 5 })
  const news = [story(second), other('The harbour is open for small ships again.')]
  // The phone sees the feed for the first time after the edit.
  phone.pages[alpha] = rss('Alpha', news)
  phone.pass(day)
  await laptop.visit(news)
  await phone.engine.tick()
  await laptop.sync()
  await phone.sync()
  expect(await versionsOf(phone, id)).toEqual([first, second])
  expect(await versionsOf(laptop, id)).toEqual([first, second])
  const times = async ({ client }: Engine) =>
    (await client.call('articles.versions', { id })).versions.map(({ at }) => at)
  expect((await times(phone)).at(-1)).toBe((await times(laptop)).at(-1))
  expect((await phone.client.call('articles.get', { id })).editedSinceRead).toBe(true)
  // Nobody has opened this one, so no device sends it to the others.
  expect(await versionsOf(laptop, await idOf(laptop, 'Harbour'))).toHaveLength(2)
  expect(await versionsOf(phone, await idOf(phone, 'Harbour'))).toHaveLength(1)

  // Then all is known everywhere, and nothing is sent any more.
  for (const one of [laptop, phone, laptop, phone]) await one.sync()
  const state = () => [...storage.files.values()].map(({ version }) => version)
  const before = state()
  for (const one of [laptop, phone, laptop, phone]) {
    one.pass(5)
    await one.sync()
  }
  expect(state()).toEqual(before)
  expect(before).toHaveLength(2)
})

test('a bookmark from another device is no edit once the feed brings it here', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  await laptop.sync()
  phone.pages[alpha] = rss('Alpha', [])
  await phone.sync()
  await phone.engine.tick()
  expect(await versionsOf(phone, id)).toEqual([first])
  await phone.visit([story(second)])
  expect(await versionsOf(phone, id)).toEqual([second])

  // The laptop kept what the phone never had. It stays with the bookmark on both.
  await laptop.visit([story(second)])
  for (const one of [laptop, phone]) await one.sync()
  expect(await versionsOf(phone, id)).toEqual([first, second])
})

test('versions from the device of one person stay out of sight for others on a server', async () => {
  const { laptop, storage } = await shared([story(first)])
  const id = await idOf(laptop)
  await laptop.client.call('articles.track', { id, seconds: 5 })
  await laptop.visit([story(second)])
  await laptop.sync()

  const server = await setup({ [alpha]: rss('Alpha', [story(second)]) }, {}, storage.http)
  const [ada = '', grace = ''] = await Promise.all(
    ['Ada', 'Grace'].map((name) =>
      createUser(server.engine.system, {
        name,
        password: 'a long password',
        role: name === 'Ada' ? 'member' : 'owner',
      }),
    ),
  )
  const seen = async (person: string) => {
    const client = server.engine.client(person, 'member')
    const { versions } = await client.call('articles.versions', { id })
    const { articles } = await client.call('articles.list', {})
    return { count: versions.length, edited: articles[0]?.editedSinceRead }
  }
  for (const person of [ada, grace])
    await server.engine.client(person, 'member').call('feeds.add', { url: alpha })
  await server.engine.client(ada, 'member').call('sync.connect', place)
  expect(await seen(ada)).toEqual({ count: 2, edited: true })
  expect(await seen(grace)).toEqual({ count: 1, edited: false })

  await server.client.call('accounts.remove', { id: ada })
  const left = await server.engine.system.db.all('SELECT * FROM versions')
  expect(left).toEqual([])
})
