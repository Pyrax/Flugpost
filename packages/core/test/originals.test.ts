import { expect, test } from 'vitest'
import { createEngine, type Http } from '../src/index.ts'
import { migrations } from '../src/schema.ts'
import type { Snapshot } from '../src/snapshot.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { createWebdav } from './services.ts'
import { fakeAi, rss, setup, start } from './setup.ts'

const feed = 'https://alpha.example/feed'
const pages = { [feed]: rss('Alpha', [{ title: 'You will not believe this' }]) }
const day = 24 * 60

/** A phone and a computer with the same feed. Only the AI of one of them writes something. */
async function devices(kind: 'storage' | 'server', isOlderServer = false) {
  const storage = createWebdav()
  const server = await setup(pages)
  const service: Http = async (url, options) => {
    if (!url.startsWith('https://news.example/')) return storage.http(url, options) as never
    const { data, ...input } = JSON.parse(options?.body ?? '')
    const known = ({ originals, ...rest }: Snapshot) =>
      isOlderServer ? rest : { ...rest, originals }
    const answer = await server.client.call('sync.exchange', { data: known(data), ...input })
    return {
      ok: true,
      status: 200,
      url,
      text: JSON.stringify(known(answer)),
      headers: new Headers(),
    }
  }
  const device = async () => {
    const { fetch } = fakeAi(({ messages: [{ content }, question] }) =>
      content.includes('You prepare news')
        ? JSON.stringify([{ id: JSON.parse(question.content)[0].id, title: 'It rains' }])
        : '{"text": "In short, it rains."}',
    )
    const one = await setup({ ...pages }, { kind: 'phone', fetch }, (url, options) =>
      /news|cloud/.test(new URL(url).host) ? service(url, options) : undefined,
    )
    const { client, engine, pass, pages: own } = one
    await client.call('feeds.add', { url: feed })
    await client.call('settings.update', { digests: { daily: false } })
    await client.call(
      'sync.connect',
      kind === 'server'
        ? { kind, url: 'https://news.example', token: 'the key of this device' }
        : {
            kind: 'webdav',
            url: 'https://cloud.example/dav',
            user: 'ada',
            password: 'app password',
          },
    )
    const [article] = (await client.call('articles.list', {})).articles
    const id = article?.id as string
    return {
      client,
      engine,
      pass,
      pages: own,
      id,
      sync: async () =>
        expect(await client.call('sync.now', {})).toMatchObject({ error: undefined }),
      /** Its AI reads the news. */
      write: async () => {
        await client.call('ai.connect', { provider: 'custom', baseUrl: 'https://ai.example/v1' })
        await engine.tick()
      },
      choose: (original: boolean) => client.call('articles.showOriginal', { id, original }),
      state: async () => {
        const { articles } = await client.call('articles.list', {})
        const { change, original } = await client.call('articles.get', { id })
        return [articles[0]?.title, change?.hidden, original]
      },
    }
  }
  const [phone, computer] = [await device(), await device()]
  const rounds = async () => {
    for (const one of [phone, computer, phone, computer]) await one.sync()
  }
  const passAll = (minutes: number) => {
    for (const { pass } of [server, phone, computer]) pass(minutes)
  }
  return { storage, server, device, phone, computer, rounds, passAll }
}

const clickbait = 'You will not believe this'

test.each(['storage', 'server'] as const)(
  'the choice of an original title counts on all devices, and the later one wins, with a %s',
  async (kind) => {
    const { phone, computer, rounds, passAll, server } = await devices(kind)
    await phone.write()
    await rounds()
    expect(await computer.state()).toEqual(['It rains', false, undefined])
    passAll(5)
    await phone.choose(true)
    await rounds()
    for (const one of [phone, computer]) expect(await one.state()).toEqual([clickbait, true, true])

    // The clock of the computer is wrong, and what someone does there is still the later one.
    computer.pass(-10 * day)
    await computer.choose(false)
    await rounds()
    for (const one of [phone, computer])
      expect(await one.state()).toEqual(['It rains', false, false])
    if (kind === 'server')
      expect((await server.client.call('data.export', {})).originals).toEqual([
        [phone.id, 0, start + 5 * 60_000 + 1],
      ])

    // Without a word about it, nothing goes back and forth.
    passAll(5)
    await rounds()
    for (const one of [phone, computer])
      expect(await one.state()).toEqual(['It rains', false, false])
  },
)

test('an AI that writes a title after the choice arrived does not show it', async () => {
  const { phone, computer, rounds, passAll } = await devices('storage')
  await phone.choose(true)
  await rounds()
  expect(await computer.state()).toEqual([clickbait, undefined, true])
  await computer.write()
  expect(await computer.state()).toEqual([clickbait, true, true])
  await rounds()
  expect(await phone.state()).toEqual([clickbait, true, true])
  // It was no reading either.
  for (const { client } of [phone, computer])
    expect((await client.call('articles.list', { view: 'unread' })).articles).toHaveLength(1)

  passAll(5)
  await phone.choose(false)
  await rounds()
  for (const one of [phone, computer]) expect(await one.state()).toEqual(['It rains', false, false])
})

test('whoever has an article written anew after that wants to see it, everywhere', async () => {
  const { device, phone, computer, rounds, passAll } = await devices('storage')
  await phone.write()
  await rounds()
  passAll(5)
  await phone.choose(true)
  passAll(5)
  // The computer has not heard of the choice yet.
  await computer.write()
  await computer.client.call('articles.rewrite', { id: computer.id, style: 'shorten' })
  await rounds()
  for (const one of [phone, computer]) expect(await one.state()).toEqual(['It rains', false, false])
  passAll(5)
  await computer.choose(true)
  await rounds()
  for (const one of [phone, computer]) expect(await one.state()).toEqual([clickbait, true, true])
  // The article may be a bookmark from long ago, so the choice does not end after some months.
  passAll(200 * day)
  await rounds()
  expect((await (await device()).state()).at(-1)).toBe(true)
})

test('gets along with a server and with files that know nothing of the choice', async () => {
  const { phone, computer, server, rounds, passAll } = await devices('server', true)
  await phone.write()
  await rounds()
  passAll(5)
  await phone.choose(true)
  await rounds()
  expect(await phone.state()).toEqual([clickbait, true, true])
  expect(await computer.state()).toEqual(['It rains', false, undefined])

  // An older version shows what someone had an AI write, and that has no choice in it.
  passAll(5)
  await server.engine.system.db.run(
    `UPDATE ai_texts SET content = 'In short, it rains.', content_model = 'm', content_prompt = 'p', created_at = ?`,
    [server.engine.system.now()],
  )
  await rounds()
  expect(await phone.state()).toEqual(['It rains', false, false])
  // Older versions refuse a mark with more in it than they know.
  const { marks } = await phone.client.call('data.export', {})
  expect(marks.every((mark) => mark.length <= 9)).toBe(true)
})

test('a choice from long ago does not make an old article new on another device', async () => {
  const titles = Array.from({ length: 9 }, (_, index) => `Post ${index + 1}`)
  // A small blog has the posts of many months in its feed.
  const blog = rss(
    'Alpha',
    titles.map((title, index) => ({ title, age: 24 * 30 * (index + 1) })),
  )
  const storage = createWebdav()
  const device = async () => {
    const one = await setup({ [feed]: blog }, { kind: 'phone' }, storage.http)
    one.pass(150 * day)
    return one
  }
  const { client: phone } = await device()
  await phone.call('feeds.add', { url: feed })
  const last = (await phone.call('articles.list', {})).articles.at(-1)
  await phone.call('articles.showOriginal', { id: last?.id ?? '', original: true })
  const place = { url: 'https://cloud.example/dav', user: 'ada', password: 'app password' }
  await phone.call('sync.connect', { kind: 'webdav', ...place })
  const { client: tablet, engine } = await device()
  await tablet.call('sync.connect', { kind: 'webdav', ...place })
  await engine.tick()
  expect(await tablet.call('articles.get', { id: last?.id ?? '' })).toMatchObject({
    title: 'Post 9',
    original: true,
  })
  const { articles } = await tablet.call('articles.list', { view: 'unread' })
  expect(articles.map(({ title }) => title)).toEqual(titles.slice(0, 5))
})

test('the choice goes along when a feed gets another address', async () => {
  const { phone, rounds } = await devices('storage')
  await phone.write()
  await phone.choose(true)
  await rounds()
  const { client, engine, pages: web } = phone
  const url = 'https://beta.example/feed'
  web[url] = web[feed] ?? ''
  const { feeds } = await client.call('feeds.list', {})
  await client.call('feeds.replace', { id: feeds[0]?.id ?? '', url })
  await engine.tick()
  const [article] = (await client.call('articles.list', {})).articles
  expect(article?.id).not.toBe(phone.id)
  expect(await client.call('articles.get', { id: article?.id ?? '' })).toMatchObject({
    title: clickbait,
    original: true,
    change: { title: 'It rains', hidden: true },
  })
})

test('an update keeps the original titles that someone chose before', async () => {
  const db = openNodeDb(':memory:')
  const step = migrations.findIndex((statements) =>
    statements.join().includes('original_changed_at'),
  )
  for (const sql of migrations.slice(0, step).flat()) await db.run(sql)
  await db.run('CREATE TABLE schema_version (version INTEGER NOT NULL)')
  await db.run('INSERT INTO schema_version (version) VALUES (?)', [step])
  for (const [id, hidden] of [
    ['a', 1],
    ['b', 0],
  ] as const)
    await db.run(
      `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, hidden, created_at)
        VALUES ('local', ?, 'By AI', 'm', 'p', ?, 5)`,
      [id, hidden],
    )
  await db.run(
    "INSERT INTO marks (user_id, article_id, read, updated_at) VALUES ('local', 'a', 1, 9)",
  )
  const { http, host } = (await setup()).engine.system
  const engine = await createEngine({ db, http, host })
  expect((await engine.client().call('data.export', {})).originals).toEqual([['a', 1, 6]])
  expect(await db.all('SELECT read, updated_at, original FROM marks')).toEqual([
    { read: 1, updated_at: 9, original: 1 },
  ])
})
