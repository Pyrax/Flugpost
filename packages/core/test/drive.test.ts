import { expect, onTestFinished, test, vi } from 'vitest'
import { createUser } from '../src/accounts.ts'
import { forUser } from '../src/context.ts'
import { type DriveFile, type DriveFolder, findIn, isFolder, openDrive } from '../src/drive.ts'
import type { Engine } from '../src/index.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { fakePost, password } from './post.ts'
import { type Item, rss, setup, start } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const beta = 'https://beta.example/feed'
const long = (word: string) => `<p>${`${word} is about the port and the sea. `.repeat(30)}</p>`

const open = ({ system }: Engine, userId = 'local') =>
  openDrive({ ...forUser(system, userId), isForOthers: true })

/** All files below a folder with their texts. What the drive says about a file has to be true as soon as it is read. */
async function filesIn(folder: DriveFolder, path = ''): Promise<Record<string, string>> {
  const found: Record<string, string> = {}
  for (const entry of await folder.list()) {
    const place = `${path}${entry.name}`
    if (isFolder(entry)) Object.assign(found, await filesIn(entry, `${place}/`))
    else {
      const measure = await entry.measure()
      const { content, ...rest } = (await entry.read()) ?? {}
      expect(rest).toEqual({ size: measure?.size, tag: measure?.tag })
      expect(content?.length).toBe(measure?.size)
      found[place] = new TextDecoder().decode(content)
    }
  }
  return found
}
const namesIn = async (folder: DriveFolder) => Object.keys(await filesIn(folder)).toSorted()

/** Follows a feed and says how to find the ids of its articles. */
async function withFeed(items: Item[], ...more: Parameters<typeof setup>) {
  const [pages, ...rest] = more
  const world = await setup({ [alpha]: rss('Alpha', items), ...pages }, ...rest)
  const { client } = world
  const { id: feed } = await client.call('feeds.add', { url: alpha })
  await client.call('settings.update', { timeZone: 'Europe/Berlin', digests: { daily: false } })
  const idOf = async (title: string) =>
    (await client.call('articles.list', { limit: 200 })).articles.find((one) => one.title === title)
      ?.id ?? ''
  return { ...world, feed, idOf }
}

test('shows every article as a file, below its feed and its month', async () => {
  const { client, engine, idOf } = await withFeed(
    [
      { title: 'Ports: open/closed?', text: long('Harbour') },
      // In Berlin, December has begun by then.
      { title: 'First', age: 22 * 24 + 12.5, text: long('First') },
      { title: 'Old', age: 40 * 24, text: long('Old') },
    ],
    { [beta]: rss('Beta & <Sons>', [{ title: 'Two', text: long('Two') }]) },
  )
  await client.call('feeds.add', { url: beta, folder: 'Sea' })
  await client.call('articles.note', { id: await idOf('Old'), text: 'Mine.' })
  await client.call('articles.mark', { ids: [await idOf('Two')], bookmarked: true })

  const files = await filesIn(await open(engine))
  expect(Object.keys(files).toSorted()).toEqual([
    'Bookmarks/2026-11/2026-11-13 Old.md',
    'Bookmarks/2026-12/2026-12-23 Two.md',
    'Feeds/Alpha/2026-11/2026-11-13 Old.md',
    'Feeds/Alpha/2026-12/2026-12-01 First.md',
    'Feeds/Alpha/2026-12/2026-12-23 Ports open closed.md',
    'Feeds/Sea/Beta & Sons/2026-12/2026-12-23 Two.md',
  ])
  expect(files['Feeds/Alpha/2026-11/2026-11-13 Old.md']).toContain('## Note\n\nMine.')
  // Only what was saved has a day on which that happened. Of the others, the file would change every day.
  expect(files['Bookmarks/2026-12/2026-12-23 Two.md']).toContain('\nsaved: "2026-12-23"\n')
  expect(files['Feeds/Alpha/2026-12/2026-12-01 First.md']).not.toContain('saved:')

  await client.call('settings.update', { markdown: { fullText: false, tags: ['news'] } })
  const short = (await filesIn(await open(engine)))['Feeds/Alpha/2026-12/2026-12-01 First.md']
  expect(short).toContain('tags: ["news"]')
  expect(short?.length).toBeLessThan(700)
})

test('finds a file by its path, whatever a system makes of the name', async () => {
  const { engine } = await withFeed([
    { title: 'Café', text: long('Coffee') },
    { title: 'Tea', text: long('Tea') },
  ])
  const drive = await open(engine)
  const find = (path: string) => findIn(drive, path.split('/'))
  const name = '2026-12-23 Café.md'
  expect((await find(`Feeds/Alpha/2026-12/${name}`))?.name).toBe(name)
  expect((await find(`feeds/ALPHA/2026-12/${name.normalize('NFD')}`))?.name).toBe(name)
  expect(await findIn(drive, [])).toBe(drive)
  for (const path of [
    'Feeds/Alpha/2026-12/desktop.ini',
    'Feeds/Alpha/2026-12/2026-12-22 Café.md',
    'Feeds/Alpha/2026-11/2026-12-23 Café.md',
    'Feeds/Alpha/2026-12/2026-12-23 Café.md/more',
    'Feeds/Gamma',
    'Feeds/..',
  ])
    expect(await find(path), path).toBeUndefined()
})

test('gives no two files or folders the same name, also where capitals do not count', async () => {
  const { client, engine, pages, pass } = await withFeed(
    [
      { title: 'News', guid: 'a', text: long('One') },
      { title: 'NEWS', guid: 'b', text: long('Two') },
      { title: 'News?', guid: 'c', text: long('Three') },
      { title: 'News', guid: 'd', age: 48, text: long('Four') },
    ],
    { [beta]: rss('ALPHA', [{ title: 'Else', text: long('Else') }]) },
  )
  await client.call('feeds.add', { url: beta })
  const names = await namesIn(await open(engine))
  expect(new Set(names.map((name) => name.toLowerCase())).size).toBe(5)
  expect(names.map((name) => name.replace(/ \([a-z\d]{4}\)/, ' (sign)')).toSorted()).toEqual([
    'Feeds/ALPHA (sign)/2026-12/2026-12-23 Else.md',
    'Feeds/Alpha/2026-12/2026-12-21 News.md',
    'Feeds/Alpha/2026-12/2026-12-23 NEWS (sign).md',
    'Feeds/Alpha/2026-12/2026-12-23 News (sign).md',
    'Feeds/Alpha/2026-12/2026-12-23 News.md',
  ])

  // One that comes later takes no name away.
  pages[alpha] = rss('Alpha', [
    { title: 'news', guid: 'e', text: long('Five') },
    { title: 'News', guid: 'a', text: long('One') },
  ])
  pass(60)
  await client.call('feeds.refresh', {})
  const now = await filesIn(await open(engine))
  expect(Object.keys(now)).toEqual(expect.arrayContaining(names))
  expect(Object.keys(now)).toHaveLength(6)
})

test('shows nothing of others, nothing muted, and emails only where that was allowed', async () => {
  const post = fakePost({
    INBOX: [
      {
        from: 'news@paper.example',
        name: 'The Paper',
        subject: 'Secret offer',
        text: 'Secret words.',
        at: start,
      },
    ],
  })
  const { client, engine } = await withFeed(
    [
      { title: 'Apple', text: long('Apple') },
      { title: 'Plum', text: long('Plum') },
    ],
    {},
    { openMail: post.openMail },
  )
  const { id: mailbox } = await client.call('mail.connect', {
    address: 'me@mail.example',
    password,
    server: 'imap.mail.example',
  })
  const { id } = await client.call('mail.follow', { mailbox, name: 'Paper' })
  const { articles } = await client.call('articles.list', { feedId: id })
  await client.call('articles.mark', { ids: articles.map((one) => one.id), bookmarked: true })
  await client.call('rules.save', { kind: 'mute', name: 'Plum', spec: { terms: ['plum'] } })

  const apple = 'Feeds/Alpha/2026-12/2026-12-23 Apple.md'
  expect(await namesIn(await open(engine))).toEqual([apple])

  await client.call('feeds.update', { id, options: { outside: true } })
  expect(await namesIn(await open(engine))).toEqual([
    'Bookmarks/2026-12/2026-12-23 Secret offer.md',
    apple,
    'Feeds/Paper/2026-12/2026-12-23 Secret offer.md',
  ])

  const ben = await createUser(engine.system, { name: 'Ben', role: 'member' })
  expect(await namesIn(await open(engine, ben))).toEqual([])
})

test('has the summaries, unless someone wants no files of them', async () => {
  const db = openNodeDb(':memory:')
  const { client, engine } = await setup({}, {}, undefined, db)
  const add = (id: string, kind: string, title: string) =>
    db.run(
      `INSERT INTO summaries (id, user_id, kind, title, content, sources, articles, starts_at, ends_at, created_at)
        VALUES (?, 'local', ?, ?, 'It rained [1].', '[]', 3, ?, ?, ?)`,
      [id, kind, title, start - 86_400_000, start, start],
    )
  await add('a', 'day', 'The day')
  await add('b', 'topic', 'The day')
  await add('c', 'visit', 'Since your last visit')
  const names = await namesIn(await open(engine))
  expect(names).toEqual([
    expect.stringMatching(/^Summaries\/2026-12\/2026-12-23 The day \([a-z\d]{4}\)\.md$/),
    'Summaries/2026-12/2026-12-23 The day.md',
  ])
  await client.call('settings.update', { markdown: { summaries: false } })
  expect((await (await open(engine)).list()).map(({ name }) => name)).toEqual([
    'Bookmarks',
    'Feeds',
  ])
})

test('tells the size of a file without writing it again, until it changes', async () => {
  const { client, engine, idOf, pass } = await withFeed([{ title: 'One', text: long('One') }])
  const find = async () => {
    const path = ['Feeds', 'Alpha', '2026-12', '2026-12-23 One.md']
    return (await findIn(await open(engine), path)) as DriveFile
  }
  const all = vi.spyOn(engine.system.db, 'all')
  const first = await find()
  const measure = await first.measure()
  const asked = all.mock.calls.length
  expect(await first.measure()).toEqual(measure)
  expect(all.mock.calls).toHaveLength(asked)

  pass(3 * 24 * 60)
  expect(await (await find()).measure()).toEqual(measure)
  await client.call('articles.note', { id: await idOf('One'), text: 'New.' })
  const noted = await find()
  expect((await noted.measure())?.size).toBeGreaterThan(measure?.size ?? 0)
  expect(noted.changedAt).toBeGreaterThan(first.changedAt)

  // Somebody can delete an article between two questions.
  await engine.system.db.run('DELETE FROM articles')
  expect(await noted.read()).toBeUndefined()
  await engine.system.db.run('UPDATE feeds SET article_count = 0')
})

test('loads the rest of a teaser in peace, for the next time', async () => {
  const items = ['New', 'Newer', 'Old'].map((title, index) => ({
    title,
    text: '<p>A teaser.</p>',
    age: title === 'Old' ? 100 : 2 - index,
  }))
  const page = (title: string) =>
    `<html><head><title>${title}</title></head><body><article><h1>${title}</h1>${long('Whole').repeat(3)}</article></body></html>`
  const site = (title: string) => `https://site.example/${title}`
  const { client, engine, requests } = await withFeed(
    items,
    Object.fromEntries(items.map(({ title }) => [site(title), page(title)])),
  )
  await client.call('settings.update', { wholeArticles: false })
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] })
  onTestFinished(() => {
    vi.useRealTimers()
  })
  const look = async () => {
    const folder = (await findIn(await open(engine), ['Feeds', 'Alpha', '2026-12'])) as DriveFolder
    const files = (await folder.list()) as DriveFile[]
    const sizes = files.map(async (one) => [one.name.slice(11, -3), (await one.measure())?.size])
    return { files, sizes: Object.fromEntries(await Promise.all(sizes)) }
  }
  const loaded = () =>
    requests.filter(({ url, isGlance }) => url.startsWith('https://site.') && !isGlance)
  const before = loaded().length
  const { sizes: teasers } = await look()
  await vi.runAllTimersAsync()
  expect(loaded()).toHaveLength(before)

  // Fresh ones follow as soon as someone sees them, one after the other. The size stays right in the meantime.
  await client.call('settings.update', { wholeArticles: true, markdown: { tags: [] } })
  const { sizes, files } = await look()
  expect(sizes.New).toBeLessThan(teasers.New)
  const old = files.find(({ name }) => name.includes('Old'))
  await vi.advanceTimersByTimeAsync(500)
  expect(loaded()).toHaveLength(before + 1)
  await vi.runAllTimersAsync()
  expect(loaded().length).toBe(before + 2)
  const { sizes: whole } = await look()
  expect(whole.New).toBeGreaterThan(1000)
  expect(whole.Old).toBe(sizes.Old)

  // An older one follows when someone opens it.
  expect((await old?.read())?.size).toBe(sizes.Old)
  await vi.runAllTimersAsync()
  expect((await look()).sizes.Old).toBeGreaterThan(1000)
})
