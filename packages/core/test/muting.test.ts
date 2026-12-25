import { expect, test } from 'vitest'
import { openNodeDb } from '../src/sqlite-node.ts'
import { type Item, rss, setup } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const beta = 'https://beta.example/feed'
const names = ['Red apple', 'Green apple', 'Red pear', 'Blue plum']
const pages = () => ({
  [alpha]: rss(
    'Alpha',
    names.map((title, age) => ({ title, age: age + 1 })),
  ),
})

async function start(host = {}, db = openNodeDb(':memory:')) {
  const all = await setup(pages(), host, undefined, db)
  const { client } = all
  const titles = async () =>
    (await client.call('articles.list', {})).articles.map(({ title }) => title)
  const mute = (term: string) =>
    client.call('rules.save', { kind: 'mute', name: term, spec: { terms: [term] } })
  return { ...all, db, titles, mute }
}

test('a mute rule that goes brings back only what no other one hides', async () => {
  const { client, db, titles, mute } = await start()
  await client.call('feeds.add', { url: alpha })
  const red = await mute('red')
  expect(await mute('apple')).toMatchObject({ hidden: 1, back: 0 })
  const plum = await mute('plum')
  expect(await titles()).toEqual([])
  expect(await client.call('rules.remove', { id: red.id })).toEqual({ hidden: 0, back: 1 })
  expect(await titles()).toEqual(['Red pear'])
  // The website has changed it since, so its old rule would not find it any more.
  await db.run("UPDATE articles SET title = 'Blue grape' WHERE title = 'Blue plum'")
  await db.run("UPDATE articles_fts SET title = 'Blue grape' WHERE title = 'Blue plum'")
  await client.call('rules.remove', { id: plum.id })
  expect(await titles()).toEqual(['Red pear', 'Blue grape'])
})

test('a rule that someone saves after another device has deleted it is there again', async () => {
  const { client, titles, mute } = await start()
  await client.call('feeds.add', { url: alpha })
  const { id } = await mute('red')
  await client.call('rules.remove', { id })
  // The window with the rule was still open.
  const spec = { terms: ['apple'] }
  await client.call('rules.save', { id, kind: 'mute', name: 'Apples', spec, enabled: true })
  expect(await client.call('rules.list', {})).toMatchObject([{ id, name: 'Apples' }])
  expect(await titles()).toEqual(['Red pear', 'Blue plum'])
})

test('a rule with a pattern leaves the others their reach', async () => {
  const { client, db, mute, pages } = await start({ kind: 'phone' })
  await client.call('feeds.add', { url: alpha })
  pages[beta] = rss('Beta', [{ title: 'Newest', age: 0 }])
  await client.call('feeds.add', { url: beta })
  // More than a phone reads for a pattern.
  await db.run(`INSERT INTO articles (id, feed_id, guid, title, excerpt, content, words, published_at, fetched_at, story_id)
    WITH RECURSIVE n (i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 4100)
    SELECT 'beta-' || i, feed_id, 'beta-' || i, 'Filler', '', '', 1, published_at, fetched_at, 'beta-' || i FROM n, articles WHERE title = 'Newest'`)
  await mute('/CVE-\\d+/')
  expect(await mute('apple')).toMatchObject({ hidden: 2 })
  expect(
    await db.all(
      'SELECT title FROM articles a JOIN marks m ON m.article_id = a.id WHERE m.muted = 1 ORDER BY title',
    ),
  ).toEqual([{ title: 'Green apple' }, { title: 'Red apple' }])
})

test('a mute rule that is paused while it is still at work hides nothing', async () => {
  const { client, db, titles } = await start()
  await client.call('feeds.add', { url: alpha })
  const rule = { kind: 'mute' as const, name: 'Red', spec: { terms: ['red'] } }
  const { all } = db
  let paused: Promise<unknown> | undefined
  // Right after the rule has read what is here.
  db.all = async (sql, params) => {
    const rows = await all.call(db, sql, params)
    if (sql.includes('AS isKept') && rows.length > 0 && !paused) {
      const [{ id } = { id: '' }] = await all.call<typeof db, [string], Promise<{ id: string }[]>>(
        db,
        'SELECT id FROM rules',
      )
      paused = client.call('rules.save', { ...rule, id, enabled: false })
      await Promise.race([paused, new Promise((done) => setTimeout(done, 20))])
    }
    return rows as never
  }
  await client.call('rules.save', rule)
  await paused
  expect(await titles()).toEqual(names)
})

test('what someone keeps while a mute rule is at work stays', async () => {
  const { client, db, titles, mute } = await start()
  await client.call('feeds.add', { url: alpha })
  const { batch } = db
  db.batch = async (statements) => {
    if (statements.some(({ sql }) => sql.includes('SET muted'))) {
      db.batch = batch
      const { articles } = await client.call('articles.list', {})
      const ids = articles.filter(({ title }) => title === 'Red pear').map(({ id }) => id)
      await client.call('articles.mark', { ids, bookmarked: true })
    }
    return batch.call(db, statements)
  }
  await mute('red')
  expect(await titles()).toEqual(['Green apple', 'Red pear', 'Blue plum'])
})

test('a mute rule counts after the next start when the app was closed too early', async () => {
  const { client, db, titles, mute } = await start()
  await client.call('feeds.add', { url: alpha })
  const { batch } = db
  db.batch = (statements) =>
    statements.some(({ sql }) => sql.includes('SET muted'))
      ? Promise.reject(new Error('closed'))
      : batch.call(db, statements)
  await expect(mute('red')).rejects.toThrow('closed')
  db.batch = batch
  expect(await titles()).toEqual(names)
  const next = await start({}, db)
  await next.engine.tick()
  expect(await next.titles()).toEqual(['Green apple', 'Blue plum'])
})

test('news that are being stored while someone mutes something, or takes it back, follow the filters of now', async () => {
  const { client, db, engine, titles, mute, pages, pass } = await start()
  await client.call('feeds.add', { url: alpha })
  const { batch } = db
  const meanwhile = async (title: string, change: () => Promise<unknown>) => {
    pages[alpha] = rss('Alpha', [{ title, age: 0 }])
    db.batch = async (statements) => {
      if (statements.some(({ sql }) => sql.includes('INTO articles '))) {
        db.batch = batch
        await change()
      }
      return batch.call(db, statements)
    }
    pass(61)
    await engine.tick()
  }
  await meanwhile('Red cherry', () => mute('cherry'))
  expect(await titles()).not.toContain('Red cherry')
  const [rule] = await client.call('rules.list', {})
  await meanwhile('Black cherry', () => client.call('rules.remove', { id: rule?.id as string }))
  expect(await titles()).toEqual(expect.arrayContaining(['Red cherry', 'Black cherry']))
})

test('an edit that brings the word of a filter or an alert counts, but not one of an article that had it before', async () => {
  const { client, engine, titles, mute, pages, pass } = await start()
  const visit = async (...items: Item[]) => {
    pages[alpha] = rss('Alpha', items)
    pass(61)
    await engine.tick()
  }
  const blog = { guid: 'blog', title: 'Live blog: what happened today', age: 0 }
  const kept = { guid: 'kept', title: 'Live blog: what the council said', age: 0.1 }
  const old = { guid: 'old', title: 'Trump and the storm', age: 0.2 }
  await client.call('feeds.add', { url: alpha })
  await visit(blog, kept, old)
  const idOf = async (name: string) =>
    (await client.call('articles.list', {})).articles.find(({ title }) => title === name)?.id ?? ''
  await client.call('articles.mark', { ids: [await idOf(kept.title)], bookmarked: true })
  await client.call('rules.save', { kind: 'alert', name: 'Quake', spec: { terms: ['quake'] } })
  await client.call('rules.save', { kind: 'alert', name: 'Storm', spec: { terms: ['storm'] } })
  await mute('Berlin')
  const lists: (string | undefined)[] = []
  engine.subscribe((event) => {
    if (event.type === 'changed' && event.topics.includes('lists')) lists.push(event.userId)
  })
  await visit(blog, kept, { ...old, title: 'Trump and the winter storm' })
  await visit({ ...blog, title: 'Live blog: a quake near Hamburg' }, kept)
  expect(lists).toEqual([])
  await visit(
    { ...blog, title: 'Live blog: a second quake near Berlin' },
    { ...kept, title: 'Live blog: what the council of Berlin said' },
  )
  // Nothing moves in the lists of the others on a server.
  expect(lists).toEqual(['local'])
  // What someone keeps on purpose is never hidden.
  expect((await titles()).slice(0, 2)).toEqual([
    'Live blog: what the council of Berlin said',
    'Trump and the winter storm',
  ])
  const alerts = (await client.call('notices.list', {})).map(({ title }) => title)
  expect(alerts).toEqual(['Live blog: a quake near Hamburg'])
})
