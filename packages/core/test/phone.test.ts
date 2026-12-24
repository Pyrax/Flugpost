import { expect, test } from 'vitest'
import { writeCarefully } from '../src/careful.ts'
import { rss, setup } from './setup.ts'

const day = 24 * 60
const site = (name: string) => `https://${name}.example/feed`

test('an hour without a network does not keep the news away afterwards', async () => {
  let isOffline = false
  const pages = {
    [site('alpha')]: rss('Alpha', [{ title: 'One' }]),
    [site('beta')]: rss('Beta', [{ title: 'Two' }]),
  }
  const { client, engine, pass } = await setup(pages, {}, () => {
    if (isOffline) throw new Error('ENOTFOUND')
    return undefined
  })
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  const failures = async () =>
    (await engine.system.db.all<{ failures: number }>('SELECT failures FROM feeds')).map(
      (feed) => feed.failures,
    )
  // The icons come a moment later.
  await new Promise((done) => setTimeout(done))
  isOffline = true
  for (let look = 0; look < 12; look++) {
    pass(30)
    await engine.tick()
  }
  expect(await failures()).toEqual([0, 0])
  isOffline = false
  pages[site('alpha')] = rss('Alpha', [{ title: 'After the flight' }])
  pass(6)
  await engine.tick()
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title }) => title)).toContain('After the flight')
})

test('a website that is gone counts as gone, also when nothing else is asked', async () => {
  const gone = new Set<string>()
  const pages = {
    [site('alpha')]: rss('Alpha', [{ title: 'One' }]),
    [site('beta')]: rss('Beta', [{ title: 'Two' }]),
  }
  const { client, engine, pass } = await setup(pages, {}, (url) => {
    if (gone.has(url)) throw new Error('ENOTFOUND')
    return undefined
  })
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  gone.add(site('alpha'))
  for (let look = 0; look < 40; look++) {
    pass(day / 4)
    await engine.tick()
  }
  const [alpha] = await engine.system.db.all<{ failures: number }>(
    "SELECT failures FROM feeds WHERE url LIKE '%alpha%'",
  )
  expect(alpha?.failures).toBeGreaterThan(5)
})

test('a phone that wakes rarely looks at every feed at once', async () => {
  const names = Array.from({ length: 60 }, (_, index) => `paper${index}`)
  const pages = Object.fromEntries(
    names.map((name) => [site(name), rss(name, [{ title: `News of ${name}` }])]),
  )
  const visited = async (wakesRarely: boolean) => {
    const { client, engine, pass, requests } = await setup(pages, { wakesRarely })
    for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
    pass(day)
    requests.length = 0
    await engine.tick()
    return requests.filter(({ url }) => url in pages).length
  }
  expect(await visited(false)).toBe(40)
  expect(await visited(true)).toBe(60)
})

test('a clock that was ahead for a while stops no news and no alerts', async () => {
  const items = [{ title: 'One' }]
  const pages = { [site('alpha')]: rss('Alpha', items) }
  const { client, engine, pass } = await setup(pages)
  await client.call('settings.update', {
    notifications: { enabled: true, quietFrom: '00:00', quietTo: '00:00' },
  })
  await client.call('feeds.add', { url: site('alpha') })
  await client.call('rules.save', {
    kind: 'alert',
    name: 'Trains',
    spec: { terms: ['train'], maxPerDay: 1 },
  })
  const publish = async (title: string) => {
    items.unshift({ title })
    pages[site('alpha')] = rss('Alpha', items)
    pass(day)
    await engine.tick()
  }
  const told = async (kind: string) => {
    const notices = await client.call('notices.list', { status: 'new', limit: 100 })
    return notices.filter((notice) => notice.kind === kind).map(({ title }) => title)
  }
  pass(30 * day)
  await publish('A train in the future')
  expect(await told('alert')).toEqual(['A train in the future'])
  const before = (await told('news')).length
  expect(before).toBeGreaterThan(0)
  pass(-30 * day)
  await publish('A train of today')
  expect(await told('alert')).toContain('A train of today')
  expect((await told('news')).length).toBeGreaterThan(before)
})

test('half an emoji never reaches the database', async () => {
  const half = '\ud83d'
  const url = site('alpha')
  const items = [{ id: '1', title: `Cut${half}`, content_html: `<p>Also here${half}</p>` }]
  const { client, engine, pass } = await setup({
    [url]: JSON.stringify({ version: 'https://jsonfeed.org/version/1.1', title: 'Alpha', items }),
  })
  await client.call('settings.update', {
    notifications: { enabled: true, detail: 'summaries', quietFrom: '00:00', quietTo: '00:00' },
  })
  await client.call('feeds.add', { url })
  const { articles } = await client.call('articles.list', {})
  expect(articles[0]?.title.isWellFormed()).toBe(true)
  expect(articles[0]?.excerpt.isWellFormed()).toBe(true)
  // The same file again changes nothing.
  pass(day)
  await engine.tick()
  const [row] = await engine.system.db.all<{ full_outdated: number }>(
    'SELECT full_outdated FROM articles',
  )
  expect(row?.full_outdated).toBe(0)
})

test('a file that was cut off when Android ended the app is written again', async () => {
  const files = new Map<string, string>()
  const names = new Map<string, { path: string; hash: string }>()
  const disk = {
    read: async (path: string) => files.get(path),
    write: async (path: string, content: string) => void files.set(path, content),
  }
  const log = {
    find: async (id: string) => names.get(id),
    keep: async (id: string, path: string, hash: string) => void names.set(id, { path, hash }),
  }
  const content = '---\nsource: https://site.example/1\n---\nThe whole text with an ü.'
  const file = {
    path: 'One.md',
    otherPath: 'One 1.md',
    content,
    source: { kind: 'article' as const, id: '1' },
  }
  for (const rest of ['', content.slice(0, 50), `${content.slice(0, 20)}\ufffd`]) {
    files.clear()
    names.clear()
    files.set('One.md', rest)
    expect(await writeCarefully(disk, log, file)).toBe(true)
    expect([...files]).toEqual([['One.md', content]])
  }
  // The same with a file that was complete once.
  files.set('One.md', '')
  const changed = `${content}\nA note.`
  await writeCarefully(disk, log, { ...file, content: changed })
  expect(files.get('One.md')).toBe(changed)
  // What a person shortened stays theirs.
  files.set('One.md', content.slice(0, 50))
  expect(await writeCarefully(disk, log, file)).toBe(false)
})

test('the code of a server still works when the network fails right after it', async () => {
  let isDown = true
  const asked: string[] = []
  const { client } = await setup({}, { kind: 'phone' }, async (url) => {
    asked.push(url)
    const text = url.endsWith('/api/pair')
      ? JSON.stringify({ key: 'device-key-of-this-phone' })
      : ''
    if (!url.endsWith('/api/pair') && isDown) throw new Error('ECONNRESET')
    return { ok: Boolean(text), status: text ? 200 : 401, url, text, headers: new Headers() }
  })
  const input = {
    kind: 'server' as const,
    url: 'https://home.example',
    token: 'once-0123456789abcdef',
  }
  await expect(client.call('sync.connect', input)).rejects.toThrow()
  await expect(client.call('sync.connect', input)).rejects.toThrow()
  const pairs = () => asked.filter((url) => url.endsWith('/api/pair')).length
  expect(pairs()).toBe(1)
  // A server that no longer knows the key wants a new code.
  isDown = false
  await expect(client.call('sync.connect', input)).rejects.toThrow('does not accept the key')
  await expect(client.call('sync.connect', input)).rejects.toThrow()
  expect(pairs()).toBe(2)
})
