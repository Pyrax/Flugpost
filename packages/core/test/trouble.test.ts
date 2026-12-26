import { mkdtempSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { expect, test, vi } from 'vitest'
import { createEngine, type Db, UserError, type Value } from '../src/index.ts'
import { placeKey, stateKey } from '../src/places.ts'
import { rescue } from '../src/rescue.ts'
import { migrations } from '../src/schema.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { stopIn, stopOf } from '../src/stop.ts'
import { rss, setup, start } from './setup.ts'

const midnight = Date.UTC(2026, 11, 24)
const rowsWritten = 'Exceeded allowed rows written in Durable Objects free tier.'
const url = 'https://alpha.example/feed'

test('knows the limit of Cloudflare from every other problem', () => {
  const limit = { kind: 'limit', until: midnight }
  expect(stopOf(new Error(rowsWritten), start)).toEqual(limit)
  // The page of Cloudflare itself, for people and for programs.
  const page = `<html><title>Access denied | news.example used Cloudflare to restrict access</title>
    <h1><span>Error</span> <span>1027</span></h1><p>This website has been temporarily rate limited</p></html>`
  expect(stopIn(page, start)).toEqual(limit)
  expect(stopIn('error code: 1027', start)).toEqual(limit)
  const until = midnight - 5
  expect(stopIn(JSON.stringify({ stopped: { kind: 'limit', until } }), start)).toEqual({
    kind: 'limit',
    until,
  })
  for (const other of [
    '<h1>Error 1015</h1><p>You are being rate limited</p>',
    '<h1>502 Bad Gateway</h1><p>Request 10271027</p>',
    // What an AI or a website said is not about this server.
    JSON.stringify({ error: 'The AI answered: error code: 1027' }),
    JSON.stringify({ error: rowsWritten }),
    '',
  ])
    expect(stopIn(other, start)).toBeUndefined()
  expect(stopOf(new UserError(rowsWritten), start)).toBeUndefined()
  expect(stopOf(new Error('Too many requests. Try again tomorrow.'), start)).toBeUndefined()
})

test('says that the device is full, lets people read, and goes on by itself when there is room', async () => {
  const text = `<p>${'A long story. '.repeat(3000)}</p>`
  const old = Array.from({ length: 40 }, (_, at) => ({ title: `Old ${at}`, age: 48 + at, text }))
  const pages = { [url]: rss('Alpha', old) }
  const db = openNodeDb(':memory:')
  const { client, engine, pass } = await setup(pages, { kind: 'phone' }, undefined, db)
  const topics: string[] = []
  client.subscribe((event) => event.type === 'changed' && topics.push(...event.topics))
  await client.call('feeds.add', { url })
  const { articles } = await client.call('articles.list', { limit: 100 })
  await client.call('articles.mark', { ids: articles.map(({ id }) => id), read: true })
  pages[url] = rss('Alpha', [{ title: 'New', text: text.repeat(10), age: -24 * 20 }, ...old])
  expect(await client.call('storage.state', {})).toEqual({})

  const [size] = await db.all<{ page_count: number }>('PRAGMA page_count')
  await db.all(`PRAGMA max_page_count = ${size?.page_count}`)
  pass(20 * 24 * 60)
  await expect(engine.tick()).rejects.toThrow('disk is full')
  expect(topics.filter((topic) => topic === 'storage')).toHaveLength(1)
  expect(await client.call('storage.state', {})).toEqual({ kind: 'full' })
  const [first] = articles
  expect((await client.call('articles.get', { id: first?.id ?? '' })).title).toBe('Old 0')

  // What was read long ago makes room here, and the next round does not wait any longer.
  const { deleted, isFull } = await client.call('storage.tidy', {})
  expect(deleted).toBeGreaterThan(20)
  expect(isFull).toBe(false)
  expect(topics.filter((topic) => topic === 'storage')).toHaveLength(2)
  expect(await client.call('storage.state', {})).toEqual({})
  await engine.tick()
  expect((await client.call('articles.list', {})).articles[0]?.title).toBe('New')
})

test('says when a server on Cloudflare goes on, and only for as long as it lasts', async () => {
  const db = openNodeDb(':memory:')
  let isOver = false
  const write = async <T>(work: () => Promise<T>) => {
    if (isOver) throw new Error(rowsWritten)
    return work()
  }
  const { client, pass } = await setup({ [url]: rss('Alpha', [{ title: 'One' }]) }, {}, undefined, {
    ...db,
    run: (sql: string, params?: Value[]) => write(() => db.run(sql, params)),
    batch: (statements) => write(() => db.batch(statements)),
  })
  await client.call('feeds.add', { url })
  const [article] = (await client.call('articles.list', {})).articles
  const mark = () => client.call('articles.mark', { ids: [article?.id ?? ''], read: true })
  isOver = true
  await expect(mark()).rejects.toThrow('Exceeded allowed')
  expect(await client.call('storage.state', {})).toEqual({ kind: 'limit', until: midnight })
  expect((await client.call('articles.get', { id: article?.id ?? '' })).title).toBe('One')
  pass(12 * 60)
  expect(await client.call('storage.state', {})).toEqual({})
  isOver = false
  await mark()
  expect(await client.call('storage.state', {})).toEqual({})
})

test('tells an app when its server on Cloudflare goes on, and does not ask it every few minutes', async () => {
  const server = await setup()
  /** What stands in the way of its answers. */
  let trouble: { status: number; text: string } | undefined
  let asked = 0
  const { client, engine, pass } = await setup({}, { kind: 'phone' }, async (to, { body } = {}) => {
    asked++
    const answer = async () =>
      JSON.stringify(await server.client.call('sync.exchange', JSON.parse(body ?? '')))
    const { status, text } = trouble ?? { status: 200, text: await answer() }
    return { ok: !trouble, status, url: to, text, headers: new Headers() }
  })
  const place = { kind: 'server', url: 'https://news.example', token: 'the key of it' } as const
  await client.call('sync.connect', place)
  expect((await client.call('sync.state', {})).error).toBeUndefined()

  // Two ways to say the same: the server while it still runs, and Cloudflare in its place.
  for (const text of [
    JSON.stringify({ error: 'No.', stopped: { kind: 'limit', until: midnight } }),
    '<title>news.example</title><h1>Error 1027</h1>',
  ]) {
    trouble = { status: 503, text }
    pass(61)
    asked = 0
    await engine.tick()
    const { error, limitedUntil, signedOut } = await client.call('sync.state', {})
    const time = new Date(midnight).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
    expect(error).toContain(`Syncing goes on at ${time}`)
    expect({ limitedUntil, signedOut }).toEqual({ limitedUntil: midnight })
    expect(asked).toBe(1)
    for (let round = 0; round < 5; round++) {
      pass(10)
      await engine.tick()
    }
    // The app was closed and opened again.
    await (await createEngine(engine.system)).tick()
    expect(asked).toBe(1)
  }
  // It may have been another problem of the server.
  trouble = { status: 500, text: JSON.stringify({ error: 'The server had a problem.' }) }
  pass(61)
  await engine.tick()
  const state = await client.call('sync.state', {})
  expect(state.error).toBe('The server answered with error 500.')
  expect(state.limitedUntil).toBeUndefined()
  trouble = undefined
  pass(6)
  await engine.tick()
  expect((await client.call('sync.state', {})).error).toBeUndefined()
})

test('asks its server at the limit once an hour, also after a stranger had answered in its place', async () => {
  const server = await setup()
  const until = start + 11 * 3_600_000
  let answers: 'the server' | 'a stranger' | 'the limit' = 'the server'
  let asked = 0
  const { client, engine, pass } = await setup({}, { kind: 'phone' }, async (to, options = {}) => {
    const answer = (status: number, text = '', headers = {}) => ({
      ok: status === 200,
      status,
      url: to,
      text,
      headers: new Headers(headers),
    })
    const hasKey = Boolean(options.headers?.Authorization)
    if (answers === 'a stranger')
      return answer(401, '', { 'WWW-Authenticate': 'Basic realm="Printer"' })
    if (!hasKey) return answer(401, '{"error":"Sign in."}')
    asked++
    if (answers === 'the limit')
      return answer(503, JSON.stringify({ stopped: { kind: 'limit', until } }))
    const input = JSON.parse(options.body ?? '')
    return answer(200, JSON.stringify(await server.client.call('sync.exchange', input)))
  })
  await client.call('sync.connect', {
    kind: 'server',
    url: 'http://192.168.1.5',
    token: 'the key of it',
  })
  const wait = async (rounds: number) => {
    for (let round = 0; round < rounds; round++) {
      pass(5)
      await engine.tick()
    }
  }
  await wait(2)
  answers = 'a stranger'
  await wait(6)
  answers = 'the limit'
  await wait(2)
  asked = 0
  await wait(4 * 12)
  expect(asked).toBeGreaterThan(2)
  expect(asked).toBeLessThan(6)
})

/** Real damage in a real file. */
const folder = mkdtempSync(join(tmpdir(), 'flugpost-'))
const whole = join(folder, 'whole.db')
const page = 4096
let files = 0
let making: ReturnType<typeof make> | undefined

/** The number of the first page of each table and index. */
async function make(): Promise<Map<string, number>> {
  const db = openNodeDb(whole)
  const items = Array.from({ length: 300 }, (_, at) => ({
    title: `Article ${at}`,
    text: `<p>Lighthouse ${at}. ${'More of it. '.repeat(90)}</p>`,
  }))
  const pages = { [url]: rss('Alpha', items), 'https://beta.example/feed': rss('Beta', items) }
  const { client } = await setup(pages, { kind: 'phone' }, undefined, db)
  await client.call('folders.add', { name: 'Sea' })
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  const { articles } = await client.call('articles.list', { limit: 200 })
  const ids = articles.map(({ id }) => id)
  await client.call('articles.mark', { ids, read: true })
  await client.call('articles.mark', { ids: ids.slice(0, 3), bookmarked: true })
  await client.call('articles.note', { id: String(ids[0]), text: 'Ask the harbormaster.' })
  await db.all('PRAGMA wal_checkpoint(TRUNCATE)')
  const tables = await db.all<{ name: string; rootpage: number }>(
    'SELECT name, rootpage FROM sqlite_schema WHERE rootpage > 0',
  )
  return new Map(tables.map(({ name, rootpage }) => [name, rootpage]))
}

/**
 * A copy with some of its pages full of nonsense: the first ones of these tables and indexes, or those at these parts of
 * the file. `share` cuts off the rest.
 */
async function broken(places: (string | number)[], share = 1): Promise<string> {
  making ??= make()
  const roots = await making
  const bytes = readFileSync(whole)
  const count = bytes.length / page
  for (const place of places) {
    const at = typeof place === 'number' ? Math.round(place * count) : (roots.get(place) ?? 0) - 1
    bytes.fill(0xa5, at * page, (at + 1) * page)
  }
  const file = join(folder, `${++files}.db`)
  writeFileSync(file, bytes.subarray(0, Math.round(count * share) * page))
  return file
}

/** Newer versions of Node keep some of SQLite from its users. The app on a device does not. */
function openNew(path: string): Db {
  const db = new DatabaseSync(path, { defensive: false } as object)
  // No power goes in a test. Waiting for the disk after each step took longer than a test may on a busy computer.
  db.exec('PRAGMA synchronous = OFF')
  const all = (sql: string, params: Value[] = []) => db.prepare(sql).all(...params)
  return {
    all: async <T>(sql: string, params?: Value[]) => all(sql, params) as T[],
    run: async (sql, params) => void all(sql, params),
    batch: async (statements) => {
      db.exec('BEGIN')
      try {
        for (const { sql, params } of statements) all(sql, params)
        db.exec('COMMIT')
      } catch (error) {
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    },
  }
}

/** Rescues it into a new database, and opens Flugpost with that. */
async function bringBack(file: string) {
  const db = openNew(join(folder, `new-${++files}.db`))
  const before = readFileSync(file)
  const rescued = await rescue(db, file)
  expect(readFileSync(file).equals(before)).toBe(true)
  const [check] = await db.all<{ quick_check: string }>('PRAGMA quick_check')
  expect(check?.quick_check).toBe('ok')
  // It also counts whether the numbers of unread articles are right.
  const { client } = await setup({}, { kind: 'phone' }, undefined, db)
  const search = await client.call('articles.list', { query: 'lighthouse', limit: 200 })
  return { rescued, client, found: search.articles.length, db }
}

test('lets a backup read along again after it was alone with its database on a full disk', async () => {
  const file = join(folder, 'alone.db')
  // There is no place for what several programs share.
  vi.spyOn(DatabaseSync.prototype, 'exec').mockImplementationOnce(() => {
    throw new Error('disk I/O error')
  })
  const db = openNodeDb(file)
  expect(await db.all('PRAGMA locking_mode')).toEqual([{ locking_mode: 'exclusive' }])
  expect(() => openNodeDb(file)).toThrow('locked')
  await db.batch([{ sql: 'CREATE TABLE a (n INTEGER)' }, { sql: 'INSERT INTO a VALUES (1)' }])
  const backup = openNodeDb(file)
  expect(await backup.all('SELECT n FROM a')).toEqual([{ n: 1 }])
  backup.close()
  expect(await db.all('SELECT n FROM a')).toEqual([{ n: 1 }])
  db.close()
})

test('brings everything back when only an index is damaged', async () => {
  const file = await broken(['articles_by_date', 'marks_by_article'])
  const { rescued, client, found } = await bringBack(file)
  const all = { feeds: 2, articles: 600, bookmarks: 3, isWhole: true, syncs: false }
  expect(rescued).toEqual(all)
  expect(found).toBe(200)
  const { folders, unread } = await client.call('feeds.list', {})
  expect(folders.map(({ name }) => name)).toEqual(['Sea'])
  expect(unread).toBe(400)
  const noted = await client.call('articles.list', { query: 'harbormaster' })
  expect(noted.articles).toHaveLength(1)
})

test('says that something is missing when a page is as it was some time before', async () => {
  // The power went before all pages were stored. SQLite reads the old ones without an error, and here they have as many
  // rows as the new ones.
  const file = await broken([])
  const before = readFileSync(file)
  const old = new DatabaseSync(file)
  old.exec(`DELETE FROM marks WHERE rowid = (SELECT max(rowid) - 1 FROM marks);
    INSERT INTO marks (user_id, article_id, bookmarked_at, updated_at)
    SELECT 'local', id, 1, 1 FROM articles WHERE id NOT IN (SELECT article_id FROM marks) LIMIT 1`)
  old.exec('PRAGMA journal_mode = DELETE')
  old.close()
  const after = readFileSync(file)
  const root = (((await making)?.get('marks') ?? 0) - 1) * page
  // The last page of the table is where its first page points to.
  const table = (after.readUInt32BE(root + 8) - 1) * page
  let indexes = 0
  for (let at = page; at < after.length; at += page) {
    const isIndex = after[at] === 0x0a
    const isSame = before.compare(after, at, at + page, at, at + page) === 0
    if (isSame || !(isIndex || at === table)) continue
    if (isIndex) indexes++
    const mixed = Buffer.from(after)
    before.copy(mixed, at, at, at + page)
    writeFileSync(file, mixed)
    const rescued = await rescue(openNew(join(folder, `new-${++files}.db`)), file)
    // An old page of one index alone loses nothing.
    expect(rescued).toMatchObject({ bookmarks: isIndex ? 4 : 3, isWhole: isIndex })
  }
  expect(indexes).toBeGreaterThan(1)
})

test('keeps the rest of a file with a hole in the middle, and visits its feeds as if for the first time', async () => {
  const file = await broken([0.5])
  const old = new DatabaseSync(file)
  old.exec("INSERT INTO mail_pictures VALUES ('mail-lost', 0, 'data:image/png;base64,')")
  old.exec('PRAGMA journal_mode = DELETE')
  old.close()
  const { rescued, client, db } = await bringBack(file)
  // Nobody would ever see or delete the picture of an email that is lost.
  expect(await db.all('SELECT * FROM mail_pictures')).toEqual([])
  expect(rescued).toMatchObject({ feeds: 2, isWhole: false })
  expect(rescued.articles).toBeGreaterThan(500)
  expect(rescued.articles).toBeLessThan(600)
  expect((await client.call('feeds.list', {})).feeds).toHaveLength(2)
  expect(await db.all('SELECT DISTINCT next_fetch_at AS n FROM feeds')).toEqual([{ n: 0 }])
})

test('still has the feeds and their articles when nobody can read any more who follows them', async () => {
  const { rescued, client } = await bringBack(await broken(['subscriptions', 'settings']))
  expect(rescued).toMatchObject({ feeds: 2, articles: 600, isWhole: false })
  expect((await client.call('articles.list', { limit: 5 })).articles).toHaveLength(5)
})

test('finds the feeds in the index of their addresses, and follows those whose articles are lost', async () => {
  const { rescued, client } = await bringBack(await broken(['feeds']))
  expect(rescued).toMatchObject({ feeds: 2, articles: 600, bookmarks: 3, isWhole: false })
  const { feeds, folders } = await client.call('feeds.list', {})
  expect(feeds.map(({ url }) => url).sort()).toEqual([url, 'https://beta.example/feed'].sort())
  expect(folders).toHaveLength(1)

  const without = await bringBack(await broken(['subscriptions', 'articles']))
  // The marks are here, but nobody can open what they belong to.
  expect(without.rescued).toMatchObject({ feeds: 2, articles: 0, bookmarks: 0 })
  expect((await without.client.call('feeds.list', {})).feeds).toHaveLength(2)
})

test('keeps bookmarks without their feed, which takes them back when it comes again', async () => {
  const file = await broken(['feeds', 'sqlite_autoindex_feeds_2'])
  const { rescued, client, db } = await bringBack(file)
  expect(rescued).toMatchObject({ feeds: 0, articles: 3, bookmarks: 3 })
  const read = async () => (await client.call('articles.list', { view: 'bookmarks' })).articles
  expect(new Set((await read()).map(({ feedTitle }) => feedTitle))).toEqual(
    new Set(['Unknown feed']),
  )
  const items = Array.from({ length: 300 }, (_, at) => ({ title: `Article ${at}` }))
  const again = await setup({ [url]: rss('Alpha', items) }, { kind: 'phone' }, undefined, db)
  await again.client.call('feeds.add', { url })
  const back = (await read()).filter(({ feedTitle }) => feedTitle === 'Alpha')
  expect(back.length).toBeGreaterThan(0)
  expect(await db.all("SELECT * FROM subscriptions WHERE feed_id = 'lost'")).toEqual([])
})

test('takes what the first half of a file has', async () => {
  const half = await bringBack(await broken([], 0.5))
  expect(half.rescued.articles).toBeGreaterThan(150)
  expect(half.rescued).toMatchObject({ feeds: 2, isWhole: false })
})

test('begins anew where nothing can be read', async () => {
  for (const file of [await broken([0]), await broken([], 0)]) {
    const { rescued, client } = await bringBack(file)
    expect(rescued).toEqual({ feeds: 0, articles: 0, bookmarks: 0, isWhole: false, syncs: false })
    expect((await client.call('feeds.list', {})).feeds).toEqual([])
  }
})

test('does not begin without room for the small file beside the new database', async () => {
  const file = await broken(['articles_by_date'])
  const db = openNew(join(folder, 'small.db'))
  const all: Db['all'] = async (sql, params) => {
    const rows = await db.all(sql, params)
    // The app has opened it anew by then.
    await db.all('PRAGMA foreign_keys = ON')
    return rows as never
  }
  await expect(rescue({ ...db, all }, file)).rejects.toThrow('disk is full')
  expect(await db.all('SELECT * FROM sqlite_schema')).toEqual([])
})

test('goes on with a rescue that was interrupted, and syncs everything once more after it', async () => {
  const file = await broken(['articles_by_date'])
  const old = new DatabaseSync(file)
  const save = old.prepare("INSERT INTO settings VALUES ('local', ?, ?, 1)")
  save.run(placeKey, JSON.stringify({ kind: 'folder', folder: '/shared' }))
  save.run(stateKey, JSON.stringify({ at: start }))
  // The file of an older version, which had no such table.
  const step = migrations.findIndex((statements) => statements.join().includes('mail_pictures'))
  old.exec(`DROP TABLE mail_pictures; DELETE FROM schema_version WHERE version > ${step}`)
  old.exec('PRAGMA journal_mode = DELETE')
  old.close()
  const db = openNew(join(folder, 'again.db'))
  // The first time it ends while it takes over a table, and the second time in the middle of the search.
  let left = 40
  let texts = 0
  const isText = (sql: string) => sql.startsWith('SELECT n, id')
  for (const isOver of [() => --left <= 0, (sql: string) => isText(sql) && ++texts > 5]) {
    const all: Db['all'] = (sql, params) =>
      isOver(sql) ? Promise.reject(new Error('database or disk is full')) : db.all(sql, params)
    await expect(rescue({ ...db, all }, file)).rejects.toThrow('disk is full')
  }
  // It does not read the first 250 texts again.
  texts = 0
  const all: Db['all'] = (sql, params) => {
    if (isText(sql)) texts++
    return db.all(sql, params)
  }
  const rescued = await rescue({ ...db, all }, file)
  expect(texts).toBe(7 + 1)
  const counts = { feeds: 2, articles: 600, bookmarks: 3 }
  expect(rescued).toEqual({ ...counts, isWhole: true, syncs: true })
  expect(await db.all('SELECT value FROM settings WHERE key = ?', [stateKey])).toEqual([
    { value: 'null' },
  ])
})
