import { expect, test } from 'vitest'
import { createUser } from '../src/accounts.ts'
import { hashId } from '../src/id.ts'
import { createWebdav } from './services.ts'
import { type Item, rss, setup, start } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const hour = 60
const day = 24 * hour

const story = (text: string): Item => ({ title: 'Storm', guid: 'storm', text: `<p>${text}</p>` })
const first = 'The storm has reached the coast and 12 people were injured.'
const second = 'The storm has reached the coast and 15 people were injured.'

const saved = (count: number): Item => ({
  title: 'Harbour',
  text: `<p>There are ${count} ships.</p>`,
})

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
  const { versions, knownAt } = await client.call('articles.versions', { id })
  expect(versions.map(({ at }) => at)).toEqual([engine.system.now(), editedAt, begin])
  expect(knownAt).toBe(begin)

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
  const last = { title: 'Storm', text: `<div>${body.replaceAll('.', '&hellip;')}</div>` }
  await one.visit([last])
  // An older version of the app left invisible hyphens in the title, and counted each part of a word.
  await one.engine.system.db.run("UPDATE articles SET title = 'St\u00adorm', words = 130")
  await one.visit([last, { title: 'Another one', age: 9 }])
  expect(await versionsOf(one, id)).toHaveLength(1)
  expect(await one.client.call('articles.get', { id })).toMatchObject({
    title: 'Storm',
    editedAt: null,
    full: false,
  })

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
  `<html><body><article>${`<p>${text} ${sentence.repeat(3)}</p>`.repeat(Math.floor(repeat))}${repeat % 1 ? `<p>${text}</p>` : ''}</article></body></html>`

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
  one.pass(hour)
  pages[link] = page('Sixteen people were injured.')
  expect((await load()).content).toContain('Fifteen')
  expect((await load(true)).content).toContain('Sixteen')
  expect(await last()).toHaveLength(3)
  // The same page again is no new version, and one that now asks for money takes nothing away.
  await load(true)
  pages[link] = page('Subscribe to read on.', 2)
  expect(await load(true)).toMatchObject({ full: true, isLess: true })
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

test('a feed that sends only the beginning from now on takes nothing away', async () => {
  const long = (text: string) => `<p>${text}</p>${`<p>${sentence}</p>`.repeat(12)}`
  const one = await follow([{ ...story(''), text: long(first) }])
  const { client, pages, visit } = one
  const id = await idOf(one)
  await visit([{ ...story(''), text: long(second) }])
  await visit([story(second)])
  const now = await client.call('articles.get', { id })
  expect(now).toMatchObject({ full: true, stale: true, teaser: `<p>${second}</p>` })
  expect(now.content).toContain('harbour')
  // What it says is the same as before, and an edit on the website is noticed.
  expect((await client.call('articles.versions', { id })).versions).toHaveLength(2)
  pages[link] = page(second.replace('15', '19'))
  expect(await client.call('articles.loadFull', { id })).toMatchObject({ isEdited: true })
  const texts = await versionsOf(one, id, 'whole')
  expect(texts.at(-1)).toContain('19 people')
  expect(texts.at(-2)).toContain('15 people')
})

test('a feed that begins to send whole texts has edited nothing', async () => {
  const one = await follow([story(first)])
  const id = await idOf(one)
  one.pages[link] = page(first)
  const { content } = await one.client.call('articles.loadFull', { id })
  await one.visit([{ ...story(''), text: content }])
  expect((await one.client.call('articles.get', { id })).editedAt).toBeNull()
})

test('a website that shows less than before takes nothing away', async () => {
  const one = await follow([story(first)])
  const { client, pages } = one
  const id = await idOf(one)
  const load = async (repeat: number, end = '') => {
    pages[link] = page('Twelve people were injured.', repeat).replace(
      '</p></article>',
      `${end}</p></article>`,
    )
    return client.call('articles.loadFull', { id, again: true })
  }
  const { content } = await load(4)
  // It asks for money after the beginning.
  expect(await load(2, '…')).toMatchObject({ content, isLess: true, editedAt: null })
  // Someone has removed the end.
  expect((await load(2.5)).editedAt).toBe(start)
  const { versions } = await client.call('articles.versions', { id })
  expect(versions.map(({ whole }) => whole === content)).toContain(true)
})

test('what another version of the app reads differently is no edit, but what the feed calls one is', async () => {
  const other = (name: string, text: string): Item => ({ title: name, text: `<p>${text}</p>` })
  const one = await follow([story(first), other('Tide', first)])
  const { client, engine, visit } = one
  const edited = async () =>
    (await client.call('articles.list', {})).articles
      .filter(({ editedAt }) => editedAt)
      .map(({ title }) => title)
  // As if the app had an update since.
  await engine.system.db.run("UPDATE feeds SET print = '0:'")
  // An article that comes with a new date was published again.
  await visit([story(second), { ...other('Tide', second), age: -30 }])
  expect(await edited()).toEqual(['Tide'])
  expect(await versionsOf(one, await idOf(one))).toEqual([second])
  await visit([story(first), { ...other('Tide', second), age: -30 }])
  expect((await edited()).sort()).toEqual(['Storm', 'Tide'])
})

test('a bookmark that was edited while nobody followed its feed says so afterwards', async () => {
  const { client, pages, pass } = await follow([story(first)])
  const { articles } = await client.call('articles.list', {})
  const { id = '', feedId = '' } = articles[0] ?? {}
  await client.call('articles.mark', { ids: [id], bookmarked: true })
  await client.call('feeds.remove', { id: feedId })
  pages[alpha] = rss('Alpha', [story(second)])
  pass(hour)
  await client.call('feeds.add', { url: alpha })
  expect((await client.call('articles.versions', { id })).versions).toHaveLength(2)
})

test('looks at once what an update of the app reads differently, and misses no edit later', async () => {
  let page = rss('Alpha', [story(first)])
  const one = await setup({}, {}, (url, options) => {
    if (url !== alpha) return undefined
    const [etag, isSame] = [hashId(page), options?.headers?.['If-None-Match'] === hashId(page)]
    const headers = new Headers({ etag })
    const answer = { ok: !isSame, status: isSame ? 304 : 200, url, text: isSame ? '' : page }
    return Promise.resolve({ ...answer, headers })
  })
  const { client, engine, pass } = one
  await client.call('feeds.add', { url: alpha })
  // As the first versions of the app have stored it.
  await engine.system.db.run('UPDATE feeds SET print = substr(print, 3)')
  await engine.system.db.run("UPDATE articles SET excerpt = 'By Ada'")
  pass(day)
  await engine.tick()
  expect((await client.call('articles.list', {})).articles[0]?.excerpt).toMatch(first.slice(0, 20))
  page = rss('Alpha', [story(second)])
  pass(day)
  await engine.tick()
  expect(await versionsOf(one, await idOf(one))).toEqual([first, second])
})

test('a feed that gives all titles another form has edited nothing', async () => {
  const titles = (extra: string) =>
    Array.from({ length: 8 }, (_, index) => ({ title: `${extra}Part ${index}`, guid: `${index}` }))
  const one = await follow(titles(''))
  await one.visit(titles('News: '))
  expect(await versionsOf(one, await idOf(one, 'News: Part 3'))).toHaveLength(1)
})

const place = {
  kind: 'webdav',
  user: 'ada',
  password: 'app password',
  url: 'https://cloud.example/dav',
} as const

const ownServer = {
  kind: 'server',
  url: 'https://news.example',
  token: 'the key of this device',
} as const

/** How a server answers its devices, and how many texts went in both directions with each round. */
function serving(server: Engine) {
  const counts: number[][] = []
  const http: NonNullable<Parameters<typeof setup>[2]> = (url, options) => {
    if (!url.endsWith('/sync.exchange')) return undefined
    const input = JSON.parse(options?.body ?? '{}')
    return server.client.call('sync.exchange', input).then((answer) => {
      counts.push(
        [input.data, answer].map(
          ({ versions = [], bookmarks }) => versions.length + bookmarks.length,
        ),
      )
      const text = JSON.stringify(answer)
      return { ok: true, status: 200, url, text, headers: new Headers() }
    })
  }
  return { counts, http }
}

/**
 * Devices that share a storage or a server, each with a web of its own, because each sees a feed at another time.
 */
async function shared(items: Item[], server?: Engine) {
  const storage = createWebdav()
  const { counts, http } = server ? serving(server) : { counts: [], http: storage.http }
  const device = async () => {
    const one = await setup({ [alpha]: rss('Alpha', items) }, { kind: 'phone' }, http)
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
  for (const one of [laptop, phone])
    await one.client.call('sync.connect', server ? ownServer : place)
  return { storage, counts, device, laptop, phone }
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
})

test('versions that an older app has stored are the same as those that another device sends', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  await laptop.sync()
  await phone.sync()
  await phone.engine.tick()
  await phone.client.call('articles.track', { id, seconds: 5 })
  await laptop.visit([story(second)])
  // It had another rule for what is an edit.
  await laptop.engine.system.db.run("UPDATE versions SET print = 'title text '")
  await phone.visit([story(second)])
  await phone.sync()
  await laptop.sync()
  expect(await versionsOf(laptop, id)).toEqual([first, second])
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

  // From now on, the phone notices edits by itself.
  const third = second.replace('15', '19')
  await phone.visit([story(third)])
  expect(await versionsOf(phone, id)).toEqual([first, second, third])
})

const edited = async ({ client }: Engine, id: string) =>
  (await client.call('articles.get', { id })).editedSinceRead

test('an edit counts from when the first device saw it, and as read on all of them', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  await phone.sync()
  await phone.engine.tick()
  await laptop.client.call('articles.track', { id })
  await laptop.visit([story(second)])
  expect(await edited(laptop, id)).toBe(true)
  laptop.pass(hour)
  await laptop.client.call('articles.track', { id })
  await laptop.sync()

  // The phone was off, and gets the edit long after someone has read it.
  phone.pass(day)
  await phone.sync()
  await phone.visit([story(second)])
  expect(await edited(phone, id)).toBe(false)
  expect((await phone.client.call('articles.get', { id })).editedAt).toBe(start + day * 60_000)
  expect(await versionsOf(phone, id)).toEqual([first, second])

  // The website takes its edit back. Both devices know in which order that was.
  await laptop.visit([story(second)])
  await laptop.visit([story(first)])
  await laptop.sync()
  await phone.sync()
  for (const one of [laptop, phone]) {
    expect(await versionsOf(one, id)).toEqual([first, second, first])
    expect(await edited(one, id)).toBe(true)
  }
  expect((await phone.client.call('articles.versions', { id })).isBehind).toBe(true)
  await phone.visit([story(first)])
  expect((await phone.client.call('articles.versions', { id })).isBehind).toBe(false)

  // What both devices have is stored once.
  await laptop.sync()
  const rows = await laptop.engine.system.db.all('SELECT * FROM versions WHERE content IS NOT NULL')
  expect(rows).toHaveLength(2)
})

test('the other device hears at once that the edit of an article from long ago was read', async () => {
  const { laptop, phone } = await shared([story(first)])
  const all = async () => {
    for (const one of [laptop, phone, laptop, phone]) await one.sync()
  }
  const id = await idOf(laptop)
  await laptop.client.call('articles.mark', { ids: [id], read: true })
  await laptop.client.call('articles.track', { id })
  await all()
  for (const text of [first, first, first, second])
    for (const one of [laptop, phone]) await one.visit([story(text)])
  await all()
  expect([await edited(laptop, id), await edited(phone, id)]).toEqual([true, true])
  // It is read already, so only its reading is news, a short time after everything was synced.
  await laptop.client.call('articles.track', { id })
  await all()
  expect(await edited(phone, id)).toBe(false)
})

test('reading an old text without a connection leaves the edit unread', async () => {
  const one = await follow([story(first)])
  const id = await idOf(one)
  const { textAt } = await one.client.call('articles.get', { id })
  await one.visit([story(second)])
  await one.client.call('articles.track', { id, textAt })
  expect(await edited(one, id)).toBe(true)
  await one.client.call('articles.track', { id })
  expect(await edited(one, id)).toBe(false)
  const { versions, knownAt } = await one.client.call('articles.versions', { id })
  expect(knownAt).toBe(versions[1]?.at)
})

test('a text that comes back counts from when the first device noticed it', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  const both = [laptop, phone]
  await phone.sync()
  await phone.engine.tick()
  for (const one of both) await one.visit([story(second)])
  await laptop.visit([story(first)])
  await laptop.client.call('articles.track', { id })
  phone.pass(2 * day)
  await phone.visit([story(first)])
  for (const one of [...both, ...both]) await one.sync()
  for (const one of both) {
    expect(await versionsOf(one, id)).toEqual([first, second, first])
    expect(await edited(one, id)).toBe(false)
  }
})

test('a device notices that a text came back which only another one had before', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  phone.pages[alpha] = rss('Alpha', [story(second)])
  phone.pass(hour)
  await phone.sync()
  await phone.engine.tick()
  await phone.client.call('articles.track', { id })
  await phone.visit([story(first)])
  laptop.pass(2 * day)
  for (const one of [phone, laptop, phone]) await one.sync()
  for (const one of [laptop, phone]) {
    expect(await versionsOf(one, id)).toEqual([first, second, first])
    expect(await edited(one, id)).toBe(true)
    expect((await one.client.call('articles.versions', { id })).isBehind).toBe(false)
  }
})

test('only who has read the new text knows about the edit', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  await phone.sync()
  await phone.engine.tick()
  await laptop.visit([story(second)])
  // On the phone, the old text is read after the laptop noticed the edit.
  phone.pass(day + hour)
  await phone.client.call('articles.track', { id, seconds: 5 })
  const rounds = async () => {
    for (const one of [laptop, phone, laptop, phone, laptop, phone]) await one.sync()
    return [await edited(laptop, id), await edited(phone, id)]
  }
  expect(await rounds()).toEqual([true, true])
  // Whoever marks it in a list has not read it.
  for (const [one, read] of [[phone, false] as const, [laptop, true] as const]) {
    one.pass(day)
    await one.client.call('articles.mark', { ids: [id], read })
    expect(await rounds()).toEqual([true, true])
  }
  // The phone can show the newest text without having it.
  const { versions, isBehind } = await phone.client.call('articles.versions', { id })
  expect(isBehind).toBe(true)
  phone.pass(day)
  await phone.client.call('articles.track', { id, textAt: versions[0]?.at })
  expect(await rounds()).toEqual([false, false])
  const { knownAt } = await laptop.client.call('articles.versions', { id })
  expect(knownAt).toBe(versions[1]?.at)
})

test('versions may come before the article itself', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  await laptop.visit([story(second)])
  await laptop.client.call('articles.track', { id })
  await laptop.sync()
  phone.pages[alpha] = rss('Alpha', [story(second.replace('15', '19'))])
  phone.pass(2 * day)
  await phone.sync()
  await phone.engine.tick()
  expect(await versionsOf(phone, id)).toHaveLength(3)
  expect(await edited(phone, id)).toBe(true)
})

test('a device that gets the versions before the mark still knows of the edit', async () => {
  const { laptop, storage } = await shared([story(first)])
  const id = await idOf(laptop)
  await laptop.client.call('articles.track', { id, seconds: 5 })
  // The mark is in the large file, and the versions only in the small one, which is read first.
  laptop.pass(3 * day)
  await laptop.sync()
  laptop.pages[alpha] = rss('Alpha', [story(second)])
  laptop.pass(5 * hour)
  await laptop.engine.tick()
  await laptop.sync()
  const files = [...storage.files.values()].map(({ text }) => JSON.parse(text))
  const counts = files.map(({ marks, versions }) => `${marks.length} ${versions.length}`)
  expect(counts.sort()).toEqual(['0 0', '0 2', '1 0'])

  const tablet = await setup(
    { [alpha]: rss('Alpha', [story(second)]) },
    { kind: 'phone' },
    storage.http,
  )
  tablet.pass(4 * day)
  await tablet.client.call('feeds.add', { url: alpha })
  await tablet.client.call('sync.connect', place)
  await tablet.client.call('sync.now', {})
  expect(await versionsOf(tablet, id)).toEqual([first, second])
  expect((await tablet.client.call('articles.get', { id })).editedSinceRead).toBe(true)
})

test('a page that is loaded before the feed brings the edit makes no version of its own', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  const load = (one: Engine, text: string) => {
    one.pages[link] = page(text)
    return one.client.call('articles.loadFull', { id, again: true })
  }
  await phone.sync()
  await phone.engine.tick()
  await load(laptop, 'Twelve people were injured.')
  await laptop.client.call('articles.track', { id })
  await laptop.visit([story(second)])
  await load(laptop, 'Fifteen people were injured.')
  await laptop.sync()
  phone.pass(day + hour)
  await phone.sync()
  await load(phone, 'Fifteen people were injured.')
  await phone.visit([story(second)])
  for (const one of [phone, laptop, phone]) await one.sync()
  for (const one of [laptop, phone]) {
    expect(await versionsOf(one, id)).toEqual([first, second])
    const [newest] = (await one.client.call('articles.versions', { id })).versions
    expect(newest?.at).toBe(start + day * 60_000)
  }
})

test('a device with only a bookmark knows its whole text among the versions', async () => {
  const { laptop, phone } = await shared([story(first)])
  const id = await idOf(laptop)
  const load = (one: Engine, again = false) => one.client.call('articles.loadFull', { id, again })
  const [before, after] = ['Twelve people were injured.', 'Fifteen people were injured.']
  laptop.pages[link] = page(before)
  phone.pages[alpha] = rss('Alpha', [])
  await load(laptop)
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  await laptop.visit([{ ...story(second), title: 'Heavy storm' }])
  laptop.pass(5)
  await laptop.sync()
  phone.pass(day + 10)
  await phone.sync()
  await laptop.sync()

  // The bookmark has the new title, but the whole text is still the one from before the edit.
  const texts = async (one: Engine) => {
    const { versions } = await one.client.call('articles.versions', { id })
    return versions.map(({ title, content, whole }) =>
      [title, content, whole].map((text) => text?.replace(/<[^>]+>/g, '').slice(0, first.length)),
    )
  }
  const older = ['Storm', first, expect.stringContaining(before)]
  for (const one of [laptop, phone])
    expect(await texts(one)).toEqual([['Heavy storm', second, undefined], older])
  expect(await laptop.client.call('articles.versions', { id })).toMatchObject({ isBehind: false })
  expect(await phone.client.call('articles.versions', { id })).toMatchObject({ isBehind: true })

  // Whichever device loads the new one, it belongs to the edit from the feed.
  phone.pages[link] = page(after)
  await load(phone, true)
  phone.pass(5)
  await phone.sync()
  for (const loads of [false, true]) {
    laptop.pages[link] = page(after)
    if (loads) await load(laptop)
    laptop.pass(day)
    for (const one of [laptop, phone]) await one.sync()
    for (const one of loads ? [laptop, phone] : [phone])
      expect(await texts(one)).toEqual([
        ['Heavy storm', second, expect.stringContaining(after)],
        older,
      ])
  }
})

test('an edit of only the title counts where the feed sends the whole article', async () => {
  const whole = page('Twelve people were injured.').replace(/<.?(html|body|article)>/g, '')
  const { laptop, phone } = await shared([{ ...story(''), text: whole }])
  const id = await idOf(laptop)
  laptop.pages[link] = page('Twelve people were injured.')
  await laptop.client.call('articles.loadFull', { id })
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  await laptop.visit([{ ...story(''), title: 'Heavy storm', text: whole }])
  await laptop.sync()
  phone.pages[alpha] = rss('Alpha', [])
  phone.pass(2 * day)
  await phone.sync()
  for (const one of [laptop, phone])
    expect(await versionsOf(one, id, 'title')).toEqual(['Storm', 'Heavy storm'])
})

test('a very long article leaves room for the versions of others', async () => {
  const blog = (count: number): Item => ({
    title: 'Blog',
    text: `<p>Now ${count} ships are on their way to the harbour in the north.</p>${`<p>${sentence}</p>`.repeat(1000)}`,
  })
  const { laptop, phone } = await shared([blog(1), story(first)])
  const [id, long] = [await idOf(laptop), await idOf(laptop, 'Blog')]
  for (const opened of [id, long]) await laptop.client.call('articles.track', { id: opened })
  for (let count = 2; count < 10; count++) await laptop.visit([blog(count), story(second)])
  await laptop.sync()
  phone.pass(20 * day)
  await phone.sync()
  await phone.visit([blog(9), story(second)])
  expect(await versionsOf(phone, id)).toEqual([first, second])
  // Only the first one and the latest at the time of each round travel, and the last visit came between two rounds.
  const texts = (await versionsOf(phone, long)).map((text) => text?.slice(0, 5))
  expect([texts[0], texts.at(-1)]).toEqual(['Now 1', 'Now 9'])
  expect(texts.length).toBeLessThan(4)
})

test('a server and a device tell each other every version only once', async () => {
  const server = await setup()
  const { counts, http } = serving(server)
  const phone = await setup({ [alpha]: rss('Alpha', [story(first)]) }, { kind: 'phone' }, http)
  await phone.client.call('feeds.add', { url: alpha })
  const id = await idOf(phone)
  await phone.client.call('articles.track', { id })
  await phone.client.call('sync.connect', ownServer)
  const visit = async (text: string) => {
    phone.pages[alpha] = rss('Alpha', [story(text)])
    for (const one of [phone, server]) one.pass(day)
    // The first round of a day sends everything anyway.
    await phone.client.call('sync.now', {})
    counts.length = 0
    await phone.engine.tick()
    for (let round = 0; round < 3; round++) await phone.client.call('sync.now', {})
  }
  for (const text of [second, first]) {
    await visit(text)
    expect(counts.length).toBeGreaterThan(2)
    expect(counts.filter((count) => count.join() !== '0,0')).toEqual([[2, 0]])
  }
  // The edit of an old bookmark does not send its text around once more.
  await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
  await visit(second)
  for (const one of [phone, server]) one.pass(5 * day)
  await visit(second.replace('15', '17'))
  expect(counts.filter((count) => count.join() !== '0,0')).toEqual([[3, 0]])
})

test('the whole text of an old edit reaches the other devices with the next round, and only once', async () => {
  for (const server of [undefined, await setup({ [alpha]: rss('Alpha', [story(first)]) })]) {
    const { laptop, phone, device, storage, counts } = await shared(
      [story(first), saved(1)],
      server,
    )
    const devices = [laptop, phone]
    const all = [...devices, ...(server ? [server] : [])]
    const round = async (minutes: number) => {
      for (const one of all) one.pass(minutes)
      for (const one of devices) await one.sync()
    }
    const visit = async (items: Item[]) => {
      for (const one of all) {
        one.pages[alpha] = rss('Alpha', items)
        await one.engine.tick()
      }
    }
    await round(0)
    await visit([story(first), saved(1)])
    const [id, kept] = [await idOf(laptop), await idOf(laptop, 'Harbour')]
    await laptop.client.call('articles.mark', { ids: [kept], bookmarked: true })
    // All have fetched the edits, and have told each other everything since.
    for (let week = 0; week < 6; week++) {
      await round(7 * day)
      await visit([story(second), saved(2)])
      for (const one of devices) await one.client.call('articles.track', { id })
    }
    await round(0)
    laptop.pages[link] = page(second)
    laptop.pages['https://site.example/Harbour'] = page('Two ships are here.')
    for (const one of [id, kept]) await laptop.client.call('articles.loadFull', { id: one })
    await round(5)
    const whole = expect.stringContaining(sentence.trim())
    for (const one of [id, kept])
      expect(await versionsOf(phone, one, 'whole')).toEqual([undefined, whole])
    // Nobody keeps the first one, so its text stays among the versions.
    const read = async (id: string) => (await phone.client.call('articles.get', { id })).content
    expect(await read(kept)).toEqual(whole)
    expect(await read(id)).not.toEqual(whole)

    const state = () => [...storage.files.values()].map(({ version }) => version)
    const before = state()
    counts.length = 0
    for (let next = 0; next < 4; next++) await round(5)
    expect(state()).toEqual(before)
    expect(counts.filter((count) => count.join() !== '0,0')).toEqual([])

    // Whoever was away in the meantime gets it as well.
    await round(3 * day)
    const tablet = await device()
    tablet.pass(45 * day)
    await tablet.client.call('sync.connect', server ? ownServer : place)
    await tablet.sync()
    await tablet.engine.tick()
    expect(await versionsOf(tablet, id, 'whole')).toEqual([undefined, whole])
  }
})

test('what someone brought with a bookmark never becomes a version for others', async () => {
  const { laptop } = await shared([story(first)])
  const id = await idOf(laptop)
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  const file = await laptop.client.call('data.export', {})
  const bookmark = file.bookmarks[0]
  if (bookmark) bookmark.title = 'Eve was here'

  const server = await setup({ [link]: page('Only for Eve.') })
  const [eve = '', grace = ''] = await Promise.all(
    ['Eve', 'Grace'].map((name) =>
      createUser(server.engine.system, { name, password: 'a long password', role: 'member' }),
    ),
  )
  const [forEve, forGrace] = [eve, grace].map((person) => server.engine.client(person, 'member'))
  await forEve?.call('data.import', { data: file })
  const copy = (await forEve?.call('articles.list', { view: 'bookmarks' }))?.articles[0]?.id ?? ''
  await forEve?.call('articles.loadFull', { id: copy })
  server.pages[link] = page('Another text for Eve.')
  server.pass(hour)
  expect(
    (await forEve?.call('articles.loadFull', { id: copy, again: true }))?.editedAt,
  ).toBeTruthy()

  server.pages[alpha] = rss('Alpha', [story(first)])
  await forGrace?.call('feeds.add', { url: alpha })
  server.pages[alpha] = rss('Alpha', [story(second)])
  server.pass(day)
  await server.engine.tick()
  const seen = await forGrace?.call('articles.versions', { id })
  expect(seen?.versions.map(({ title }) => title)).toEqual(['Storm', 'Storm'])
})
