import { expect, test, vi } from 'vitest'
import { languages, topics } from '../src/feed/topics.ts'
import { mayOpen } from '../src/http.ts'
import { readOpml, writeOpml } from '../src/opml.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { topicsOf } from '../src/stories.ts'
import { hasTimes, redirected, rss, setup, start } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const beta = 'https://beta.example/feed'

const pages = () => ({
  [alpha]: rss('Alpha', [
    {
      title: 'Volcano erupts near Grindavik in Iceland',
      text: '<p>Lava reached the harbour of Grindavik on Tuesday.</p>',
      age: 2,
    },
    { title: 'Old recipe for bread', age: 400 },
  ]),
  [beta]: rss('Beta', [
    {
      title: 'Iceland: volcano erupts, Grindavik harbour closed',
      text: '<p>Lava from the volcano closed the harbour.</p>',
      age: 1,
    },
  ]),
})

test('subscribes, merges the same story, searches and marks as read', async () => {
  const { client } = await setup(pages())
  await client.call('feeds.add', { url: 'alpha.example/feed' })
  await client.call('feeds.add', { url: beta })

  const { articles } = await client.call('articles.list', {})
  expect(articles.map((article) => article.title)).toEqual([
    'Iceland: volcano erupts, Grindavik harbour closed',
    'Old recipe for bread',
  ])
  expect(articles[0]?.others).toHaveLength(1)
  expect(await client.call('articles.top', {})).toEqual(articles.slice(0, 1))

  const found = await client.call('articles.list', { query: 'harb' })
  expect(found.articles).toHaveLength(2)

  // Other windows learn which articles were marked how, and nothing about what stayed the same.
  const marks: unknown[] = []
  client.subscribe((event) => event.type === 'changed' && marks.push(event.marks))
  const { ids } = await client.call('articles.markAllRead', {})
  expect(ids).toHaveLength(3)
  expect((await client.call('feeds.list', {})).unread).toBe(0)
  await client.call('articles.mark', { ids, read: false })
  expect((await client.call('home.get', {})).unread).toBe(3)
  const [id = ''] = ids
  await client.call('articles.note', { id, text: 'Later' })
  await client.call('articles.note', { id, text: ' ' })
  expect(marks).toStrictEqual([
    { ids, read: true },
    { ids, read: false },
    { ids: [id], note: true, noteText: 'Later', noteLine: 'Later', isNoteJoined: false },
    { ids: [id], note: false, noteText: '', noteLine: '', isNoteJoined: false },
  ])
})

test('rings for each flaw of a product, and once for one that several outlets report', async () => {
  const teaser =
    '<p>Fortinet has patched a critical flaw in FortiOS that attackers use on firewalls'
  const [first, second] = ['CVE-2026-31001', 'CVE-2026-32555']
  const reports: [url: string, title: string, text: string][] = [
    [alpha, 'Fortinet warns of critical FortiOS flaw used in attacks', `${teaser} (${first}).</p>`],
    [
      beta,
      'Critical FortiOS flaw used in attacks, Fortinet warns',
      `${teaser}.</p><p>${first}</p>`,
    ],
    // The number is only further down, together with the one from the day before.
    [
      beta,
      'Fortinet warns of new critical FortiOS flaw used in attacks',
      `${teaser}.</p><p>It is ${second}. On Tuesday it was ${first}.</p>`,
    ],
    [
      alpha,
      'New critical FortiOS flaw used in attacks, Fortinet warns',
      `${teaser}, ${second}.</p>`,
    ],
  ]
  const { client, engine, pages, pass } = await setup({
    [alpha]: rss('A', []),
    [beta]: rss('B', []),
  })
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  await client.call('rules.save', { kind: 'alert', name: 'Flaws', spec: { terms: ['FortiOS'] } })
  const items: Record<string, Parameters<typeof rss>[1]> = { [alpha]: [], [beta]: [] }
  for (const [index, [url, title, text]] of reports.entries()) {
    items[url]?.push({ title, text, age: -12 * (index + 1) })
    pages[url] = rss('News', items[url] ?? [])
    pass(12 * 60)
    await engine.tick()
  }
  const notices = await client.call('notices.list', { limit: 100 })
  const alerts = notices.filter(({ kind }) => kind === 'alert').map(({ title }) => title)
  expect(alerts).toEqual([reports[2]?.[1], reports[0]?.[1]])
  const { articles } = await client.call('articles.list', {})
  expect(
    articles.map(({ title, others }) => [title, ...others.map((other) => other.title)]),
  ).toEqual([
    [reports[3]?.[1], reports[2]?.[1]],
    [reports[1]?.[1], reports[0]?.[1]],
  ])
})

test('finds the feed behind a website and explains what went wrong', async () => {
  const { client, pages: web } = await setup({
    'https://site.example/': '<link rel="alternate" type="application/rss+xml" href="/rss">',
  })
  web['https://site.example/rss'] = rss('Site', [{ title: 'One' }])
  expect((await client.call('feeds.find', { url: 'site.example' })).feeds[0]).toMatchObject({
    url: 'https://site.example/rss',
    title: 'Site',
  })
  // The same feed in two formats is one, another section with the same title is not.
  const link = (href: string) => `<link rel="alternate" type="application/rss+xml" href="${href}">`
  // Looking for links in a page that was made to be endlessly deep once took minutes.
  web['https://city.example/'] =
    link('/politics.xml') + link('/politics.atom') + link('/sport.xml') + '<b>'.repeat(700_000)
  for (const name of ['politics.xml', 'politics.atom', 'sport.xml'])
    web[`https://city.example/${name}`] = rss('City', [{ title: name.split('.')[0] ?? '' }])
  const { feeds } = await client.call('feeds.find', { url: 'city.example' })
  expect(feeds.map(({ url }) => url)).toEqual([
    'https://city.example/politics.xml',
    'https://city.example/sport.xml',
  ])
  await expect(client.call('feeds.add', { url: 'https://empty.example' })).rejects.toThrow(
    'No articles were found at https://empty.example.',
  )
  await expect(client.call('feeds.import', { opml: 'no list' })).rejects.toThrow(
    'This file has no list of feeds.',
  )
  await expect(client.call('feeds.find', { url: ' ' })).rejects.toThrow(
    'Enter the address of a website or feed, such as example.com.',
  )
  web['http://localhost:4500/news.xml'] = rss('At home', [
    { title: 'Local', text: '<img src="http://localhost:4500/a.png">' },
  ])
  web['https://sly.example/rss'] = rss('Sly', [
    { title: 'Sly', text: '<p>Hello</p><img src="http://192.168.1.1/reboot">' },
  ])
  // The app sends the title that it found, also a long one.
  for (const url of ['localhost:4500/news.xml', 'sly.example/rss'])
    await client.call('feeds.add', { url, title: 'Minutes and documents '.repeat(20) })
  const { articles } = await client.call('articles.list', {})
  const texts = await Promise.all(articles.map(({ id }) => client.call('articles.get', { id })))
  expect(texts.map(({ title, content }) => [title, content.includes('<img')]).sort()).toEqual([
    ['Local', true],
    ['Sly', false],
  ])
  expect(articles.find(({ title }) => title === 'Sly')?.imageUrl).toBeNull()
})

test('tells no website the name in an email address', async () => {
  const { client, requests } = await setup()
  for (const url of ['mailto:me@mail.example', 'me@mail.example/feed'])
    await expect(client.call('feeds.add', { url })).rejects.toThrow('looks like an email address')
  expect(requests).toEqual([])
})

test('follows a redirect at every visit, and reads links from where it leads', async () => {
  const village = '<h2><a href="news/1234">What the village talks about</a></h2>'
  const page = [1, 2, 3].map((number) => village.replace('1234', `story-${number}`)).join('')
  let home = 'https://village.example/de/'
  const { client, engine, pass } = await setup({}, {}, (url) =>
    url === alpha
      ? redirected('https://files.example/feed?key=1', pages()[alpha])
      : url.startsWith('https://village.example/')
        ? redirected(home, page)
        : undefined,
  )
  const { id } = await client.call('feeds.add', { url: alpha })
  expect((await client.call('feeds.list', {})).feeds[0]?.url).toBe(alpha)
  await client.call('feeds.remove', { id })

  await client.call('feeds.add', { url: 'village.example' })
  const state = async () => {
    const { articles } = await client.call('articles.list', {})
    return [articles.length, articles[0]?.url, articles[0]?.read]
  }
  expect(await state()).toEqual([3, 'https://village.example/de/news/story-1', false])

  // It is the same article when the website moves.
  await client.call('articles.markAllRead', {})
  home = 'https://www.village.example/de/'
  pass(60)
  await engine.tick()
  expect(await state()).toEqual([3, 'https://www.village.example/de/news/story-1', true])
})

test('knows the feeds of sites that hide them', async () => {
  const { client } = await setup({
    'https://www.heise.de/security/feed.xml': rss('heise Security', [{ title: 'Patch now' }]),
  })
  const { feeds } = await client.call('feeds.find', { url: 'heise.de' })
  expect(feeds.map(({ title }) => title)).toEqual(['heise Security'])
})

test('takes a name or a website for the whole outlet, not for a part of it that Discover offers', async () => {
  const { client } = await setup({
    'https://www.bbc.com/travel/feed.rss': rss('BBC Travel', [{ title: 'A quiet island' }]),
  })
  const find = async (url: string) => (await client.call('feeds.find', { url })).feeds[0]?.title
  expect(await find('le monde')).toBe('Le Monde')
  expect(await find('tagesschau')).toBe('tagesschau')
  await expect(find('bbc.com')).rejects.toThrow()
  // Then the app shows what it has about these words, and does not follow "FAZ Reise" at once.
  for (const name of ['FAZ', 'cuisine']) await expect(find(name)).rejects.toThrow()
  expect(await find('plantura')).toBe('Plantura')
})

test('offers first what most people read', async () => {
  const { client } = await setup({})
  const feeds = await client.call('discover.browse', { language: 'en' })
  expect([...new Set(feeds.map(({ topic }) => topic))]).toEqual([...topics])
})

test('suggests outlets for everyday topics in every language, also by a word in that language', async () => {
  const { client } = await setup({})
  for (const language of languages) {
    const feeds = await client.call('discover.browse', { language })
    const everyday = topics.slice(topics.indexOf('Cooking'), topics.indexOf('Trains') + 1)
    expect(everyday.filter((name) => !feeds.some(({ topic }) => topic === name))).toEqual([])
  }
  for (const query of ['kochen', 'jardin', 'ajedrez', 'photography'])
    expect(await client.call('discover.browse', { query })).not.toEqual([])
  const all = await client.call('discover.browse', {})
  expect(new Set(all.map(({ url }) => url)).size).toBe(all.length)
})

test('mutes, bookmarks and alerts, with a daily maximum', async () => {
  const { client, pages: web, pass } = await setup({ [alpha]: rss('Alpha', [{ title: 'Start' }]) })
  await client.call('feeds.add', { url: alpha })
  await client.call('rules.save', { kind: 'mute', name: 'Football', spec: { terms: ['football'] } })
  await client.call('rules.save', { kind: 'save', name: 'Papers', spec: { terms: ['study'] } })
  await client.call('rules.save', {
    kind: 'alert',
    name: 'CVEs',
    spec: { terms: ['/CVE-\\d+/'], maxPerDay: 1 },
  })
  web[alpha] = rss('Alpha', [
    { title: 'Football tonight' },
    { title: 'A study on sleep' },
    { title: 'CVE-1 found' },
    { title: 'CVE-2 found' },
  ])
  pass(60)
  expect(await client.call('feeds.refresh', {})).toMatchObject({ added: 3 })

  const { articles } = await client.call('articles.list', {})
  expect(articles.some((article) => article.title === 'Football tonight')).toBe(false)
  expect(
    (await client.call('articles.list', { view: 'bookmarks' })).articles.map(({ title }) => title),
  ).toEqual(['A study on sleep'])
  const alerts = (await client.call('notices.list', {})).filter(({ kind }) => kind === 'alert')
  expect(alerts.map(({ status }) => status).sort()).toEqual(['held', 'new'])
  expect((await client.call('articles.list', { view: 'alerts' })).articles).toHaveLength(2)
})

test('nobody is told about what a filter hides, unless another one bookmarks it', async () => {
  const { client, pages: web, pass } = await setup({ [alpha]: rss('Alpha', [{ title: 'Start' }]) })
  await client.call('feeds.add', { url: alpha })
  const rule = (kind: 'alert' | 'mute' | 'save', ...terms: string[]) =>
    client.call('rules.save', { kind, name: kind, spec: { terms, maxPerDay: 1 } })
  await rule('alert', 'zeppelin')
  await rule('mute', 'horoscope', 'crossword')
  await rule('save', 'crossword')
  const titlesOf = async () => (await client.call('notices.list', {})).map(({ title }) => title)

  web[alpha] = rss('Alpha', [{ title: 'Your zeppelin horoscope' }, { title: 'A zeppelin lands' }])
  pass(60)
  await client.call('feeds.refresh', {})
  expect(await titlesOf()).toEqual(['A zeppelin lands'])

  web[alpha] = rss('Alpha', [{ title: 'A zeppelin crossword' }])
  pass(60)
  await client.call('feeds.refresh', {})
  expect(await titlesOf()).toContain('A zeppelin crossword')
})

test('an article in two feeds of one outlet is shown once, however short its title is', async () => {
  const items = ['Endspiel!', '北京大学宣布新的研究计划'].map((title) => ({ title }))
  // The second feed may bring it days later.
  const early = items.map(({ title }) => ({ title, age: 64 }))
  const { client } = await setup({ [alpha]: rss('Top', early), [beta]: rss('Sports', items) })
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ others }) => others.length)).toEqual([1, 1])
})

test('one story is one alert, and marking alerts as read touches nothing else', async () => {
  const world = await setup({
    [alpha]: rss('Alpha', [{ title: 'Start' }]),
    [beta]: rss('Beta', [{ title: 'Begin' }]),
  })
  const { client, engine, pages: web, pass } = world
  await client.call('feeds.add', { url: alpha })
  await client.call('feeds.add', { url: beta })
  await client.call('rules.save', {
    kind: 'alert',
    name: 'Volcanoes',
    spec: { terms: ['volcano'], maxPerDay: 1 },
  })
  Object.assign(web, pages())
  pass(60)
  await engine.tick()
  const alerts = (await client.call('notices.list', {})).filter(({ kind }) => kind === 'alert')
  expect(alerts.map(({ status }) => status)).toEqual(['new'])

  const { ids } = await client.call('articles.markAllRead', { view: 'alerts' })
  expect(ids).toHaveLength(1)
  const { articles } = await client.call('articles.list', { view: 'unread' })
  expect(articles.length).toBeGreaterThan(0)
})

test('Home counts from the last visit, also when it asks before the new one is recorded', async () => {
  const { client, pass } = await setup(pages())
  await client.call('home.visit', {})
  pass(5)
  await client.call('home.visit', {})
  // Nothing can be new since a visit that never was.
  expect((await client.call('home.get', {})).since).toBeUndefined()
  pass(3 * 24 * 60)
  const after = await client.call('home.get', {})
  expect(after.since).toBe(start + 5 * 60_000)
  await client.call('home.visit', {})
  expect((await client.call('home.get', {})).since).toBe(after.since)
})

test('Home tells news from the past of a feed that was just added', async () => {
  const url = 'https://alpha.example/feed'
  const late = 'https://beta.example/feed'
  const other = 'https://gamma.example/feed'
  const old = { title: 'Release 1', age: 24 * 90 }
  const web: Record<string, string> = {
    [url]: rss('Alpha', [old]),
    [late]: rss('Beta', [{ title: 'Release 2', age: 24 * 90 }]),
    [other]: rss('Gamma', [{ title: 'Yesterday' }]),
  }
  let isAway = true
  const { client, engine, pass } = await setup(web, {}, (url) =>
    isAway && url === other ? Promise.reject(new TypeError('fetch failed')) : undefined,
  )
  await client.call('feeds.add', { url })
  await client.call('home.visit', {})
  pass(24 * 60)
  await client.call('feeds.add', { url: late })
  const { fresh, arrived, unread } = await client.call('home.get', {})
  expect({ fresh, arrived, unread }).toEqual({ fresh: 0, arrived: 0, unread: 2 })
  // An old one that a feed brings later is not news either.
  web[url] = rss('Alpha', [
    { title: 'Today', age: -23 },
    { title: 'Release 1.1', age: 24 * 5 },
    old,
  ])
  await engine.tick()
  const news = await client.call('home.get', {})
  expect([news.fresh, news.arrived]).toEqual([1, 1])
  await client.call('articles.markAllRead', { view: 'all' })
  const after = await client.call('home.get', {})
  expect([after.fresh, after.arrived]).toEqual([0, 1])
  // This device visits a feed later than it was added, such as one that came from another device.
  await client.call('feeds.import', {
    opml: `<opml><body><outline xmlUrl="${other}"/></body></opml>`,
  })
  isAway = false
  pass(24 * 60)
  await engine.tick()
  const last = await client.call('home.get', {})
  expect([last.fresh, last.arrived, last.unread]).toEqual([0, 1, 1])
})

test('checks a feed that failed again at once', async () => {
  const url = 'https://alpha.example/feed'
  const web: Record<string, string> = { [url]: rss('Alpha', [{ title: 'One' }]) }
  const { client, engine, pass } = await setup(web)
  await client.call('feeds.add', { url })
  delete web[url]
  pass(24 * 60)
  await engine.tick()
  expect((await client.call('feeds.list', {})).feeds[0]?.error).toBeTruthy()
  web[url] = rss('Alpha', [{ title: 'Two' }, { title: 'One' }])
  await client.call('feeds.refresh', {})
  expect((await client.call('feeds.list', {})).feeds[0]?.error).toBeNull()
})

test('a damaged rule of one person does not stop a feed', async () => {
  const {
    client,
    engine,
    pages: web,
    pass,
  } = await setup({
    [alpha]: rss('Alpha', [{ title: 'Start' }]),
  })
  await client.call('feeds.add', { url: alpha })
  await engine.system.db.run(
    `INSERT INTO rules (id, user_id, kind, name, spec, enabled, updated_at) VALUES ('x', 'local', 'alert', 'X', '{"terms":7}', 1, 1)`,
  )
  Object.assign(web, pages())
  pass(60)
  await engine.tick()
  expect((await client.call('feeds.list', {})).feeds[0]?.error).toBeNull()
  expect((await client.call('articles.list', {})).articles.length).toBeGreaterThan(1)
  expect(await client.call('rules.list', {})).toEqual([])
})

test('a folder that someone keeps off the front page is only missing there', async () => {
  const { client } = await setup(pages())
  const { id: quiet } = await client.call('folders.add', { name: 'Quiet' })
  const { id: loud } = await client.call('folders.add', { name: 'Loud' })
  await client.call('feeds.add', { url: alpha, folderId: quiet })
  await client.call('feeds.add', { url: beta, folderId: loud })
  const first = ({ title }: { title: string }) => title.split(' ')[0]
  const onHome = async () => {
    const input = { onHome: true } as const
    const { articles } = await client.call('articles.list', input)
    return [articles.map(first), (await client.call('articles.top', input)).map(first)]
  }
  expect(await onHome()).toEqual([['Iceland:', 'Old'], ['Iceland:']])

  await client.call('folders.update', { id: loud, options: { onHome: false } })
  // The other outlet has a newer article about the volcano, so this one stood behind it.
  expect(await onHome()).toEqual([['Volcano', 'Old'], ['Volcano']])
  const { articles } = await client.call('articles.list', { onHome: true })
  expect(articles[0]?.others).toHaveLength(1)
  expect((await client.call('articles.list', {})).articles.map(first)).toEqual(['Iceland:', 'Old'])
  expect((await client.call('articles.top', {})).map(first)).toEqual(['Iceland:'])
  const inFolder = { folderId: loud, view: 'unread' } as const
  expect((await client.call('articles.list', inFolder)).articles).toHaveLength(1)
  expect((await client.call('home.get', {})).unread).toBe(3)

  const data = await client.call('data.export', {})
  const other = await setup(pages())
  await other.client.call('data.import', { data })
  const { folders } = await other.client.call('feeds.list', {})
  expect(folders.map(({ name, options }) => [name, options.onHome])).toEqual([
    ['Quiet', undefined],
    ['Loud', false],
  ])

  // A feed without a folder is always there, also when its folder is gone.
  await client.call('folders.update', { id: quiet, options: { onHome: false } })
  expect(await onHome()).toEqual([[], []])
  await client.call('folders.remove', { id: loud })
  expect(await onHome()).toEqual([['Iceland:'], ['Iceland:']])
  await client.call('folders.update', { id: quiet, options: { onHome: true } })
  expect(await onHome()).toEqual([['Iceland:', 'Old'], ['Iceland:']])
})

test('keeps folders and feeds through OPML', async () => {
  const { client } = await setup(pages())
  const { id: folderId } = await client.call('folders.add', { name: 'World' })
  await client.call('feeds.add', { url: alpha, folderId })
  const { opml } = await client.call('feeds.export', {})
  const other = await setup(pages())
  expect(await other.client.call('feeds.import', { opml })).toEqual({ added: 1, skipped: 0 })
  expect((await other.client.call('feeds.list', {})).folders[0]?.name).toBe('World')
  // Some readers list a feed twice: in its folder and at the top.
  const [row] = opml.match(/<outline[^>]*xmlUrl[^>]*>/) ?? []
  expect(readOpml(opml.replace('</body>', `${row}</body>`))).toMatchObject([
    { url: alpha, folder: 'World' },
  ])
})

test('keeps the names that people gave their feeds in another reader', async () => {
  const slogan = 'Alpha Daily - everything that is new, every single day'
  const { client, pass, engine } = await setup({
    [alpha]: rss(slogan, [{ title: 'One' }]),
    [beta]: rss('Beta', [{ title: 'Two' }]),
  })
  const row = (title: string, url: string) => `<outline text="${title}" xmlUrl="${url}"/>`
  await client.call('feeds.import', {
    opml: `<opml version="2.0"><body>${row(slogan, alpha)}${row('News: everything from my old school', beta)}</body></opml>`,
  })
  pass(1)
  await engine.tick()
  const { feeds } = await client.call('feeds.list', {})
  expect(feeds.map(({ title }) => title)).toEqual([
    'Alpha Daily',
    'News: everything from my old school',
  ])
})

test('tells how many feeds were visited while someone waits', async () => {
  const { client, pass, pages: web } = await setup(pages())
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  pass(5)
  // Another file takes a moment longer than one that is known.
  web[beta] += ' '
  const seen: string[] = []
  client.subscribe((event) => {
    if (event.type === 'refresh') seen.push(`${event.done}/${event.total}`)
  })
  await client.call('feeds.refresh', {})
  expect(seen).toEqual(['1/2', '2/2'])
})

test('counts a feed once that is asked for again while others are on their way', async () => {
  let answer = () => {}
  const slow = new Promise<void>((resolve) => {
    answer = resolve
  })
  const { client } = await setup(pages(), {}, (url) =>
    url === beta ? slow.then(() => Promise.reject(new Error('fetch failed'))) : undefined,
  )
  const opml = [`${alpha}?gone`, beta].map((url) => `<outline xmlUrl="${url}"/>`).join('')
  await client.call('feeds.import', { opml: `<opml><body>${opml}</body></opml>` })
  const seen: string[] = []
  client.subscribe((event) => {
    if (event.type === 'refresh') seen.push(`${event.done}/${event.total}`)
  })
  const first = client.call('feeds.refresh', {})
  await expect.poll(() => seen).toHaveLength(1)
  const second = client.call('feeds.refresh', {})
  await expect.poll(() => seen).toHaveLength(2)
  answer()
  await Promise.all([first, second])
  expect(seen.slice(0, 2)).toEqual(['1/2', '1/2'])
  expect(seen.at(-1)).toBe('2/2')
})

test('reads a file that did not change only when something else did', async () => {
  const logo = '<image><url>https://alpha.example/logo.png</url></image>'
  const many = Array.from({ length: 30 }, (_, index) => ({
    title: `Story ${index}`,
    age: (index + 1) * 480,
  }))
  const db = openNodeDb(':memory:')
  const web = { [alpha]: rss('Alpha', many, logo) }
  const { client, engine, pass } = await setup(web, {}, undefined, db)
  await client.call('feeds.add', { url: alpha })
  const visit = async () => {
    pass(24 * 60)
    await engine.tick()
    return (await client.call('articles.list', { limit: 200 })).articles.map(({ title }) => title)
  }
  // A visit that reads the file corrects this title again.
  const spoil = () => db.run("UPDATE articles SET title = 'Spoiled' WHERE title = 'Story 0'")
  await spoil()
  expect(await visit()).toContain('Spoiled')

  await client.call('settings.update', { keepDays: 100 })
  await engine.prune()
  const left = await visit()
  expect(left.length).toBeLessThan(30)
  expect(left).not.toContain('Spoiled')
  await spoil()
  expect(await visit()).toContain('Spoiled')

  // The older ones are still in the file.
  await client.call('settings.update', { keepDays: 0 })
  const all = await visit()
  expect(all).toHaveLength(30)
  expect(all).not.toContain('Spoiled')
})

test('asks a website for its icon again only while it may still answer', async () => {
  const home = 'https://alpha.example/'
  let status = 503
  const { client, engine, pass, requests } = await setup(
    { [alpha]: rss('Alpha', [{ title: 'One' }]) },
    {},
    (url) =>
      url === home
        ? Promise.resolve({ ok: false, status, url, text: '', headers: new Headers() })
        : undefined,
  )
  await client.call('feeds.add', { url: alpha })
  const visits = async () => {
    for (let day = 0; day < 3; day++) {
      pass(24 * 60)
      await engine.tick()
    }
    return requests.splice(0).filter(({ url }) => url === home).length
  }
  expect(await visits()).toBeGreaterThan(2)
  // Many websites show their page only to people, and their icon to everybody.
  status = 403
  expect(await visits()).toBe(1)
  const { feeds } = await client.call('feeds.list', {})
  expect(feeds[0]?.iconUrl).toBe('https://alpha.example/favicon.ico')
})

test('takes the picture that a feed names for itself when its website shows its page only to people', async () => {
  const logo = 'https://alpha.example/logo.png'
  const { client } = await setup(
    { [alpha]: rss('Alpha', [{ title: 'One' }], `<image><url>${logo}</url></image>`) },
    {},
    (url) =>
      url === 'https://alpha.example/'
        ? Promise.resolve({ ok: false, status: 403, url, text: '', headers: new Headers() })
        : undefined,
  )
  await client.call('feeds.add', { url: alpha })
  await vi.waitFor(async () => {
    const { feeds } = await client.call('feeds.list', {})
    expect(feeds[0]?.iconUrl).toBe(logo)
  })
})

test('old articles that come back are neither unread nor news', async () => {
  const file = (mark: string) =>
    rss(
      'Alpha',
      Array.from({ length: 200 }, (_, index) => ({
        title: `Story ${index}`,
        age: index * 24 + 1,
      })),
    ).replaceAll('</guid>', `${mark}</guid>`)
  const { client, engine, pass, pages } = await setup({ [alpha]: file('') })
  await client.call('feeds.add', { url: alpha })
  await client.call('rules.save', { kind: 'alert', name: 'All', spec: { terms: ['Story'] } })
  await client.call('articles.markAllRead', {})
  const unread = async () => (await client.call('feeds.list', {})).unread
  await engine.prune()
  pass(24 * 60)

  await client.call('settings.update', { keepDays: 0 })
  await engine.tick()
  expect((await client.call('articles.list', { limit: 200 })).articles).toHaveLength(200)
  expect(await unread()).toBe(0)
  expect(await client.call('notices.list', {})).toEqual([])

  // Other ids for everything, and a stay of two weeks. Then only what is still kept can be told apart from news.
  await client.call('settings.update', { keepDays: 14 })
  await engine.prune()
  pages[alpha] = file('#2').replaceAll('site.example/', 'site.example/new/')
  pass(24 * 60)
  await engine.tick()
  expect(await unread()).toBeLessThan(16)
})

test('knows an article again when its website gives it a new id', async () => {
  const file = (host: string, mark: string) =>
    rss('Alpha', [{ title: 'One' }, { title: 'Two', age: 2 }])
      .replaceAll('https://site.example', host)
      .replaceAll('</guid>', `${mark}</guid>`)
  const web = { [alpha]: file('http://old.example', '') }
  const { client, engine, pass } = await setup(web)
  await client.call('feeds.add', { url: alpha })
  await client.call('articles.markAllRead', {})
  // Older versions kept the places where a long word may break.
  await engine.system.db.run("UPDATE articles SET title = 'O\u00adne' WHERE title = 'One'")
  web[alpha] = file('https://new.example', '#2')
  pass(60)
  await engine.tick()
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ url, read }) => [url, read])).toEqual([
    ['https://new.example/One', true],
    ['https://new.example/Two', true],
  ])
})

test('visits a feed without dates as often as any other while it brings something new', async () => {
  const file = (count: number) =>
    rss(
      'Alpha',
      Array.from({ length: count }, (_, index) => ({ title: `Story ${count - index}` })),
    ).replace(/<pubDate>.*?<\/pubDate>/g, '')
  const web = { [alpha]: file(9) }
  const { client, engine, pass } = await setup(web)
  await client.call('feeds.add', { url: alpha })
  const state = async () => {
    const { articles } = await client.call('articles.list', { view: 'unread' })
    return articles.map(({ title }) => title)
  }
  // Nobody knows how old they are, so only the first ones count as new.
  expect(await state()).toEqual(['Story 9', 'Story 8', 'Story 7', 'Story 6', 'Story 5'])
  web[alpha] = file(20)
  pass(31)
  await engine.tick()
  expect((await state())[0]).toBe('Story 20')

  // What was read and cleaned up since is still in the file, but not new again.
  await client.call('articles.markAllRead', {})
  pass(100 * 24 * 60)
  await engine.prune()
  expect((await client.call('articles.list', { view: 'all' })).articles).toHaveLength(10)
  web[alpha] = file(21)
  await engine.tick()
  expect(await state()).toEqual(['Story 21'])
})

test('suggests words of a headline for a rule', () => {
  expect(topicsOf('EU will fine Apple over the App Store rules in 2026', ['Tech'])).toEqual([
    'Tech',
    'EU',
    'Apple',
    'App',
    'Store',
  ])
  // Names come first, and nobody wants to hide everything that is popular.
  expect(topicsOf('Flaw in a popular image library lets attackers run code on Debian')).toEqual([
    'Debian',
    'Flaw',
    'image',
    'library',
    'attackers',
  ])
})

test('changes one setting without touching the others', async () => {
  const { client } = await setup()
  await client.call('settings.update', {
    list: { lines: 4 },
    notifications: { quietFrom: '23:00' },
  })
  const settings = await client.call('settings.update', { list: { image: true } })
  expect(settings.list).toEqual({
    title: true,
    summary: true,
    date: true,
    image: true,
    minutes: true,
    lines: 4,
  })
  expect(settings.notifications.quietTo).toBe('07:00')
  await expect(client.call('settings.update', { digests: { at: '7 am' } })).rejects.toThrow(
    'Use a time such as 07:30.',
  )
})

test('looks up what a feed leaves out on the website, once', async () => {
  const feed = 'https://links.example/rss'
  const link = (title: string) => `https://site.example/${title}`
  const page = (image: string, text: string) =>
    `<head><meta property="og:image" content="${image}"/><meta content='${text} &amp; more' name='description'></head>`
  const file = rss('Links', [
    { title: 'One', text: '<a href="https://links.example/1">Comments</a>' },
    { title: 'Two', text: '<p>A teaser with a few words.</p>', age: 2 },
    { title: 'Gone', text: '<p>A teaser with a few words.</p>', age: 3 },
  ])
  const web: Record<string, string> = {
    [feed]: file,
    [link('One')]: page('/one.jpg?a=1&amp;b=2', 'About one'),
    [link('Two')]: page('https://site.example/two.jpg', 'About two'),
  }
  const { engine, client, requests, pass } = await setup(web)
  await client.call('feeds.add', { url: feed })
  const { id } = await client.call('rules.save', {
    kind: 'mute',
    name: 'About',
    spec: { terms: ['about'] },
  })
  await engine.tick()
  // What was looked up counts for rules and for a search.
  expect((await client.call('articles.list', { query: 'about' })).articles).toHaveLength(0)
  expect(await client.call('rules.remove', { id })).toEqual({ hidden: 0, back: 1 })
  expect((await client.call('articles.list', { query: 'about' })).articles).toHaveLength(1)
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title, excerpt, imageUrl }) => [title, excerpt, imageUrl])).toEqual([
    ['One', 'About one & more', 'https://site.example/one.jpg?a=1&b=2'],
    ['Two', 'A teaser with a few words.', 'https://site.example/two.jpg'],
    ['Gone', 'A teaser with a few words.', null],
  ])
  const visits = requests.length
  await engine.tick()
  expect(requests).toHaveLength(visits)

  // The teaser stays when the website corrects the title.
  web[feed] = file.replace('<title>One<', '<title>One more<')
  pass(60)
  await engine.tick()
  expect((await client.call('articles.list', {})).articles[0]).toMatchObject({
    title: 'One more',
    excerpt: 'About one & more',
  })
})

test('leaves out a picture that a website shows on every page', async () => {
  const feed = 'https://links.example/rss'
  const page = (image: string) => `<meta property="og:image" content="/${image}">`
  const pages: Record<string, string> = {
    [feed]: rss('Links', [
      { title: 'One' },
      { title: 'Two' },
      { title: 'Three' },
      { title: 'Own' },
    ]),
    'https://site.example/One': page('logo.png'),
    'https://site.example/Two': page('logo.png'),
    'https://site.example/Own': page('own.jpg'),
  }
  const { engine, client, pass } = await setup(pages)
  const pictures = async () => {
    const { articles } = await client.call('articles.list', {})
    return Object.fromEntries(articles.map(({ title, imageUrl }) => [title, imageUrl]))
  }
  await client.call('feeds.add', { url: feed })
  await engine.tick()
  // Two articles may share a picture.
  const logo = 'https://site.example/logo.png'
  const own = 'https://site.example/own.jpg'
  expect(await pictures()).toEqual({ One: logo, Two: logo, Three: null, Own: own })
  pages[feed] = rss('Links', [{ title: 'Four', age: 0 }, { title: 'One' }, { title: 'Two' }])
  pages['https://site.example/Four'] = page('logo.png')
  pass(90)
  await engine.tick()
  expect(await pictures()).toEqual({ One: null, Two: null, Three: null, Four: null, Own: own })
})

test('asks every minute what to look up without going through all articles', async () => {
  const db = openNodeDb(':memory:')
  const all = vi.spyOn(db, 'all')
  const { engine } = await setup({}, {}, undefined, db)
  await engine.tick()
  const [sql, params] = all.mock.calls.find(([sql]) => sql.includes('looked_up = 0')) ?? []
  const plan = await db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
  expect(plan.map(({ detail }) => detail)).toContain(
    'SEARCH a USING INDEX articles_with_gaps (published_at>?)',
  )
})

test('does not tell afterwards what came while notifications were off', async () => {
  const { client, engine, pages: web, pass } = await setup({ [alpha]: rss('Alpha', []) })
  await client.call('feeds.add', { url: alpha })
  const titles: string[] = []
  const goOn = async (enabled: boolean, title: string, hours: number) => {
    await client.call('settings.update', { notifications: { enabled } })
    await engine.tick()
    titles.push(title)
    web[alpha] = rss(
      'Alpha',
      titles.map((name) => ({ title: name })),
    )
    pass(hours * 60)
    await engine.tick()
  }
  await goOn(true, 'One', 24)
  await goOn(false, 'Two', 12)
  // At midnight, in the quiet hours. What comes in this night is told in the morning.
  await goOn(true, 'Three', 2)
  await goOn(true, 'Four', 10)
  const news = await client.call('notices.list', {})
  expect(news.map(({ title }) => title)).toEqual(['2 new articles', '1 new article'])
})

test('tells neither what was there before notifications were on nor what a feed had at the first visit', async () => {
  let isAway = true
  const web = {
    [alpha]: rss('Alpha', [{ title: 'One' }]),
    [beta]: rss('Beta', [{ title: 'Past' }]),
  }
  const { client, engine, pass } = await setup(web, {}, (url) =>
    isAway && url === beta ? Promise.reject(new TypeError('fetch failed')) : undefined,
  )
  await client.call('feeds.add', { url: alpha })
  await client.call('feeds.import', {
    opml: `<opml><body><outline xmlUrl="${beta}"/></body></opml>`,
  })
  const publish = async (items: string[]) => {
    web[alpha] = rss(
      'Alpha',
      items.map((title) => ({ title })),
    )
    pass(60)
    await engine.tick()
  }
  await publish(['One', 'Two'])
  await client.call('settings.update', { notifications: { enabled: true, everyMinutes: 60 } })
  isAway = false
  await publish(['One', 'Two'])
  await publish(['One', 'Two'])
  expect(await client.call('notices.list', {})).toEqual([])
  web[beta] = rss('Beta', [{ title: 'Past' }, { title: 'News' }])
  pass(24 * 60)
  await engine.tick()
  const [notice, ...others] = await client.call('notices.list', {})
  expect([notice?.body, others]).toEqual(['News (Beta)', []])
})

test('tells what is new on Home without going through all articles', async () => {
  const db = openNodeDb(':memory:')
  const { client } = await setup({}, {}, undefined, db)
  const all = vi.spyOn(db, 'all')
  await client.call('home.get', {})
  const [sql, params] = all.mock.calls.find(([sql]) => sql.includes('AS arrived')) ?? []
  const plan = await db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
  expect(plan.map(({ detail }) => detail)).toContain(
    'SEARCH a USING COVERING INDEX articles_by_arrival (fetched_at>?)',
  )
})

test('opens the bookmarks without going through all articles', async () => {
  const db = openNodeDb(':memory:')
  const { client } = await setup({}, {}, undefined, db)
  const all = vi.spyOn(db, 'all')
  await client.call('articles.list', { view: 'bookmarks' })
  const [sql, params] = all.mock.calls.find(([sql]) => sql.includes('marks m')) ?? []
  const plan = await db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
  expect(plan.map(({ detail }) => detail)).toContain(
    'SEARCH m USING INDEX marks_bookmarked (user_id=? AND bookmarked_at>?)',
  )
})

test('a feed from the web cannot make the app open addresses at home', async () => {
  for (const url of [
    'http://localhost:4400/',
    'http://router/',
    'http://192.168.1.1/?reboot=1',
    'https://news@127.0.0.1/',
    'http://[::1]:80/',
    'http://nas.local/a.b',
  ]) {
    expect(mayOpen(url, 'https://news.example/rss'), url).toBe(false)
    expect(mayOpen(url, 'http://192.168.1.5/rss'), url).toBe(true)
  }
  for (const url of ['https://news.example/a', 'http://172.32.0.1/', 'https://[2a00:1450::1]/'])
    expect(mayOpen(url, 'https://news.example/rss'), url).toBe(true)
})

test('mute rules also count for articles that are already here, and can be taken back', async () => {
  const { client } = await setup({
    [alpha]: rss('Alpha', [{ title: 'Football tonight' }, { title: 'A study on sleep' }]),
  })
  await client.call('feeds.add', { url: alpha })
  const spec = { terms: ['football'] }
  expect(await client.call('rules.try', { spec })).toEqual({
    count: 1,
    titles: ['Football tonight'],
  })
  // A plural finds the singular here too.
  expect(await client.call('rules.try', { spec: { terms: ['studies'] } })).toMatchObject({
    count: 1,
  })
  const { id, hidden } = await client.call('rules.save', { kind: 'mute', name: 'Football', spec })
  expect(hidden).toBe(1)
  expect((await client.call('articles.list', {})).articles).toHaveLength(1)
  expect(await client.call('rules.remove', { id })).toEqual({ hidden: 0, back: 1 })
  const { articles } = await client.call('articles.list', {})
  expect(articles).toHaveLength(2)

  // A bookmark is never hidden, so the preview does not promise it.
  const ids = articles.filter(({ title }) => title === 'Football tonight').map(({ id }) => id)
  await client.call('articles.mark', { ids, bookmarked: true })
  expect(await client.call('rules.try', { spec, kind: 'mute' })).toMatchObject({ count: 0 })
  expect(await client.call('rules.try', { spec, kind: 'alert' })).toMatchObject({ count: 1 })
})

test('a mute rule for a folder follows the feeds that move', async () => {
  const { client } = await setup({ [alpha]: rss('Alpha', [{ title: 'One' }]) })
  const { id } = await client.call('feeds.add', { url: alpha })
  const loud = await client.call('folders.add', { name: 'Loud' })
  const rule = { kind: 'mute' as const, name: 'Loud', spec: { folders: [loud.id] } }
  await client.call('rules.save', rule)
  const count = async () => (await client.call('feeds.list', {})).unread
  expect(await count()).toBe(1)
  await client.call('feeds.update', { id, folderId: loud.id })
  expect(await count()).toBe(0)
  await client.call('feeds.move', { ids: [id], folder: '' })
  expect(await count()).toBe(1)
  await client.call('feeds.move', { ids: [id], folder: 'Loud' })
  expect(await count()).toBe(0)
  await client.call('folders.remove', { id: loud.id })
  expect(await count()).toBe(1)
})

test('a feed that comes back follows the rules of today', async () => {
  const { client, engine } = await setup({ [alpha]: rss('Alpha', [{ title: 'One' }]) })
  const rule = { kind: 'mute' as const, name: 'Ones', spec: { terms: ['one'] } }
  const { id } = await client.call('feeds.add', { url: alpha })
  const count = async (one = client) => (await one.call('feeds.list', {})).unread
  await client.call('feeds.remove', { id })
  const { id: ruleId } = await client.call('rules.save', rule)
  await client.call('feeds.restore', { id })
  expect(await count()).toBe(0)
  await client.call('feeds.setAside', { id })
  await client.call('rules.remove', { id: ruleId })
  await client.call('feeds.restore', { id })
  expect(await count()).toBe(1)
  // For someone else on the same server, it was never away, and still brings old articles.
  const other = engine.client('ada', 'member')
  await other.call('rules.save', rule)
  await other.call('feeds.add', { url: alpha })
  expect(await count(other)).toBe(0)
})

test('each mute rule looks only where it should', async () => {
  const { client } = await setup({
    [alpha]: rss('Alpha', [
      { title: 'Tonight', text: '<p>Foot<b>ball</b> on Tuesday.</p>' },
      { title: 'A study on football', text: '<p>Long.</p>' },
      { title: 'Rocket', text: '<p>Launch.</p>' },
    ]),
  })
  await client.call('feeds.add', { url: alpha })
  const hide = async (spec: object) =>
    (await client.call('rules.save', { kind: 'mute', name: 'Rule', spec })).hidden
  expect(await hide({ terms: ['football'], folders: ['elsewhere'] })).toBe(0)
  expect(await hide({ terms: ['football'], fields: ['title'] })).toBe(1)
  expect(await hide({ terms: ['/foot(ball)? on/'], fields: ['text'] })).toBe(1)
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title }) => title)).toEqual(['Rocket'])
})

test('a mute rule finds each way to write its words in articles that are already here', async () => {
  const titles = [
    'A train is late',
    'Trainers wanted',
    'New cities',
    'ÄRZTE streiken',
    'Learn C++ now',
    'Learn C now',
    'Climate Change report',
    'The climate will change',
    'Notes _of_ a 100% day',
    'IES Madrid abre',
    '最新iPhoneを発表',
    'アップルのAI戦略',
    'Bundesliga begins',
    'Müller resigns',
    'Let’s Dance tonight',
    'The Corona\u2011Virus returns',
  ]
  const { client } = await setup({
    // With an invisible hyphen in a long word, and the accent as a sign of its own.
    [alpha]: rss(
      'Alpha',
      titles.map((title) => ({
        title: title.replace('Bundesliga', 'Bundes&#xad;liga').replace('ü', 'u\u0308'),
      })),
    ),
  })
  await client.call('feeds.add', { url: alpha })
  const find = async (...terms: string[]) => {
    const rule = { kind: 'mute', name: 'Rule', spec: { terms } } as const
    const { id } = await client.call('rules.save', rule)
    const { articles } = await client.call('articles.list', {})
    await client.call('rules.remove', { id })
    const left = articles.map(({ title }) => title)
    return titles.filter((title) => !left.includes(title))
  }
  expect(await find('trains', 'city')).toEqual(['A train is late', 'New cities'])
  expect(await find('ärzte')).toEqual(['ÄRZTE streiken'])
  expect(await find('c++')).toEqual(['Learn C++ now'])
  expect(await find('climate change')).toEqual(['Climate Change report'])
  expect(await find('"quoted"', '100% day')).toEqual(['Notes _of_ a 100% day'])
  expect(await find('IES')).toEqual(['IES Madrid abre'])
  expect(await find('iPhone', 'AI')).toEqual(['最新iPhoneを発表', 'アップルのAI戦略'])
  expect(await find('戦略')).toEqual(['アップルのAI戦略'])
  expect(await find('bundes', 'liga')).toEqual([])
  // Whoever copies the word from an article copies its hyphen too.
  for (const word of ['Bundesliga', 'Bundes\u00adliga']) {
    expect(await find(word)).toEqual(['Bundesliga begins'])
    expect((await client.call('articles.list', { query: word })).articles).toHaveLength(1)
  }
  expect(await find('Müller')).toEqual(['Müller resigns'])
  expect(await find("Let's Dance")).toEqual(['Let’s Dance tonight'])
  expect(await find('Corona-Virus')).toEqual(['The Corona\u2011Virus returns'])
})

test('never hides or removes what someone keeps, and keeps unread articles for a year', async () => {
  const feed = 'https://alpha.example/feed'
  const many = Array.from({ length: 30 }, (_, index) => ({
    title: `Story ${index}`,
    age: (index + 1) * 24,
  }))
  const { client, engine, pages, pass } = await setup({ [feed]: rss('Alpha', many) })
  await client.call('feeds.add', { url: feed })
  const titles = async (view: 'all' | 'bookmarks' = 'all') =>
    (await client.call('articles.list', { view, limit: 200 })).articles.map(({ title }) => title)
  const idOf = async (name: string) =>
    (await client.call('articles.list', { limit: 200 })).articles.find(
      ({ title }) => title === name,
    )?.id ?? ''
  await client.call('articles.mark', { ids: [await idOf('Story 25')], bookmarked: true })
  await client.call('articles.mark', { ids: [await idOf('Story 26')], read: false })
  await client.call('rules.save', { kind: 'mute', name: 'All', spec: { terms: ['Story'] } })
  expect(await titles('bookmarks')).toEqual(['Story 25'])
  expect(await titles()).toEqual(['Story 25'])
  await client.call('rules.remove', { id: (await client.call('rules.list', {}))[0]?.id ?? '' })
  expect(await titles()).toHaveLength(30)

  await client.call('settings.update', { keepDays: 14 })
  await engine.prune()
  const left = await titles()
  expect(left).toContain('Story 9') // One of the ten newest, although it was read.
  expect(left).toContain('Story 25')
  expect(left).toContain('Story 26')
  expect(left).not.toContain('Story 20')
  // The feed still lists what was removed. It must not come back as new.
  pages[feed] = rss('Alpha', [{ title: 'Fresh', age: 0 }, ...many])
  pass(24 * 60)
  await engine.tick()
  expect(await titles()).toHaveLength(left.length + 1)
})

test('what outlets bring every day is a new story after a few days, with an alert of its own', async () => {
  const { client, engine, pass, pages } = await setup({
    [alpha]: rss('Alpha', [{ title: 'Bread', guid: '0' }]),
    [beta]: rss('Beta', [{ title: 'Trains', guid: '0' }]),
  })
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  await client.call('rules.save', { kind: 'alert', name: 'Hints', spec: { terms: ['wordle'] } })
  const { db } = engine.system
  let days = 0
  const nextDays = async (count: number) => {
    for (const last = days + count; days < last; ) {
      pass(24 * 60)
      days++
      const today = { guid: `${days}`, age: -24 * days }
      pages[alpha] = rss('Alpha', [{ ...today, title: 'Wordle today: Answer and hints' }])
      pages[beta] = rss('Beta', [{ ...today, title: 'Wordle hints and answer for today' }])
      await engine.tick()
    }
    return await db.all<{ from: number; to: number }>(
      `SELECT min(CAST(guid AS INTEGER)) AS "from", max(CAST(guid AS INTEGER)) AS "to" FROM articles WHERE guid > 0 GROUP BY story_id ORDER BY 1`,
    )
  }
  expect(await nextDays(6)).toEqual([
    { from: 1, to: 3 },
    { from: 4, to: 6 },
  ])
  const notices = await client.call('notices.list', {})
  expect(notices.filter(({ kind }) => kind === 'alert')).toHaveLength(2)

  // One that an older version let go on for months, and whose beginning was cleaned up, ends as well.
  await db.run("UPDATE articles SET story_id = 'cleaned up'")
  expect(await nextDays(1)).toEqual([
    { from: 1, to: 6 },
    { from: 7, to: 7 },
  ])
})

test('what someone has just read or kept is not cleaned up, however old it is', async () => {
  const feed = 'https://many.example/rss'
  const newest = Array.from({ length: 10 }, (_, n) => ({ title: `New ${n}` }))
  const old = ['Read', 'Kept', 'For later', 'Seen long ago'].map((title, n) => ({
    title,
    age: 400 * 24 + n,
  }))
  const { client, engine, pass } = await setup({ [feed]: rss('Many', [...newest, ...old]) })
  await client.call('feeds.add', { url: feed })
  const { articles } = await client.call('articles.list', { limit: 200 })
  const idOf = (name: string) => articles.find(({ title }) => title === name)?.id ?? ''
  const left = async () => {
    await engine.prune()
    const { articles } = await client.call('articles.list', { limit: 200 })
    return articles.map(({ title }) => title).filter((title) => !title.startsWith('New'))
  }
  await client.call('articles.mark', { ids: [idOf('Read'), idOf('Kept')], read: false })
  await client.call('articles.mark', { ids: [idOf('Kept')], bookmarked: true })
  await client.call('articles.mark', { ids: [idOf('Read'), idOf('For later')], read: true })
  // Whoever marks one as unread again wants to read it later.
  await client.call('articles.mark', { ids: [idOf('For later')], read: false })
  expect(await left()).toEqual(['Read', 'Kept', 'For later'])
  pass(80 * 24 * 60)
  expect(await left()).toEqual(['Read', 'Kept', 'For later'])
  pass(11 * 24 * 60)
  expect(await left()).toEqual(['Kept', 'For later'])

  // Nobody follows the feed any more, and a tap has taken the bookmark away. It can still be put back.
  await client.call('feeds.remove', {
    id: (await client.call('feeds.list', {})).feeds[0]?.id ?? '',
  })
  pass(3 * 24 * 60)
  await client.call('articles.mark', { ids: [idOf('Kept')], bookmarked: false })
  await engine.prune()
  await client.call('articles.mark', { ids: [idOf('Kept')], bookmarked: true })
  const { articles: kept } = await client.call('articles.list', { view: 'bookmarks' })
  expect(kept.map(({ title }) => title)).toEqual(['Kept'])
  await client.call('articles.mark', { ids: [idOf('Kept')], bookmarked: false })
  pass(2 * 24 * 60)
  await engine.prune()
  await expect(client.call('articles.get', { id: idOf('Kept') })).rejects.toThrow()
})

test('unread articles stay for a year, or as long as someone wants, but not shorter than read ones', async () => {
  const feed = 'https://many.example/rss'
  const ages = [100, 200, 300, 400]
  const newest = Array.from({ length: 10 }, (_, n) => ({ title: `New ${n}` }))
  const { client, engine } = await setup({
    [feed]: rss('Many', [...newest, ...ages.map((days) => ({ title: `${days}`, age: days * 24 }))]),
  })
  await client.call('feeds.add', { url: feed })
  // What a new feed brings along from earlier counts as read. Here nobody has touched it since it was new.
  await engine.system.db.run('UPDATE marks SET read = 0')
  const left = async (keep: { keepDays?: number; keepUnreadDays?: number }) => {
    await client.call('settings.update', keep)
    await engine.prune()
    const { articles } = await client.call('articles.list', { limit: 200 })
    return articles.map(({ title }) => title).filter((title) => !title.startsWith('New'))
  }
  expect(await left({ keepUnreadDays: 0 })).toEqual(['100', '200', '300', '400'])
  expect(await left({ keepUnreadDays: 365 })).toEqual(['100', '200', '300'])
  expect(await left({ keepDays: 250, keepUnreadDays: 30 })).toEqual(['100', '200'])
  expect(await left({ keepDays: 14, keepUnreadDays: 150 })).toEqual(['100'])
  expect(await left({ keepUnreadDays: 30 })).toEqual([])
})

test('searches in texts and outlets, with exceptions and filters', async () => {
  const { client } = await setup({
    [alpha]: rss('Alpha News', [
      { title: 'Rust 2.0 is out', text: '<p>A new language release.</p>', age: 1 },
      { title: 'Python gets faster', text: '<p>The language is quicker now.</p>', age: 50 },
      { title: 'C++ 29 brings a 🚀', text: '<p>More templates.</p>', age: 60 },
    ]),
  })
  const { id: folderId } = await client.call('folders.add', { name: 'Code' })
  await client.call('feeds.add', { url: alpha, folderId })
  const search = async (query: string) =>
    (await client.call('articles.list', { query })).articles.map(({ title }) => title.split(' ')[0])
  expect(await search('language')).toEqual(['Rust', 'Python'])
  expect(await search('alpha lang')).toEqual(['Rust', 'Python'])
  expect(await search('language -python')).toEqual(['Rust'])
  expect(await search('title:language')).toEqual([])
  expect(await search('python OR rust')).toEqual(['Rust', 'Python'])
  expect(await search('"new language"')).toEqual(['Rust'])
  expect(await search('site:alpha before:2026-12-22')).toEqual(['Python', 'C++'])
  expect(await search('site:alpha before:22.12.2026')).toEqual(['Python', 'C++'])
  expect(await search('site:alpha before:2026-12-22T00:00:00')).toEqual(['Python', 'C++'])
  expect(await search('after:12.1.2026 before:2027')).toHaveLength(3)
  expect(await search('before:31.11.2026 OR after:tuesday')).toEqual([])
  expect(await search('feed:alpha intitle:python')).toEqual(['Python'])
  expect(await search('is:unread nothing')).toEqual([])
  expect(await search('"new lang"')).toEqual([])
  expect(await search('c++')).toEqual(['C++'])
  expect(await search('c#')).toEqual([])
  expect(await search('🚀')).toEqual(['C++'])
  expect(await search('folder:code language')).toEqual(['Rust', 'Python'])
  expect(await search('"')).toHaveLength(3)
})

test('searches in other languages than English', async () => {
  const { client } = await setup({
    [alpha]: rss('朝日新聞', [
      { title: '東京で大雪、交通に影響', text: '<p>AIの時代</p>', age: 1 },
      { title: '北京大学宣布新的研究计划', age: 2 },
    ]),
    [beta]: rss('Über Österreich', [{ title: 'Die Alm', age: 3 }]),
  })
  await client.call('feeds.add', { url: alpha })
  await client.call('feeds.add', { url: beta, folder: 'Örtliches' })
  const search = async (query: string) =>
    (await client.call('articles.list', { query })).articles.map(({ title }) => title.slice(0, 2))
  expect(await search('大雪')).toEqual(['東京'])
  expect(await search('title:交通 時代')).toEqual(['東京'])
  expect(await search('研究 -大雪')).toEqual(['北京'])
  expect(await search('新聞')).toEqual(['東京', '北京'])
  for (const query of ['site:über', 'österreich', 'folder:örtl', 'site:"ÜBER ÖSTERREICH"'])
    expect(await search(query), query).toEqual(['Di'])
})

test('shows what was bookmarked last at the top, on every page of the list', async () => {
  const { client, pass } = await setup({
    [alpha]: rss('Alpha', [
      { title: 'New', age: 1 },
      { title: 'Older', age: 5 },
      { title: 'Oldest', age: 9 },
    ]),
  })
  await client.call('feeds.add', { url: alpha })
  const { articles } = await client.call('articles.list', {})
  for (const title of ['Older', 'New', 'Oldest']) {
    const id = articles.find((article) => article.title === title)?.id ?? ''
    await client.call('articles.mark', { ids: [id], bookmarked: true })
    pass(1)
  }
  const list = (cursor?: string) =>
    client.call('articles.list', { view: 'bookmarks', limit: 2, cursor })
  const first = await list()
  expect(first.articles.map(({ title }) => title)).toEqual(['Oldest', 'New'])
  expect((await list(first.cursor)).articles.map(({ title }) => title)).toEqual(['Older'])

  // Undoing puts a bookmark back where it was.
  const id = first.articles[1]?.id ?? ''
  const removed = await client.call('articles.mark', { ids: [id], bookmarked: false })
  await client.call('articles.mark', { ids: [id], bookmarked: true, ...removed })
  expect(await list()).toEqual(first)
})

test('no two folders have the same name, also after an import', async () => {
  const { client } = await setup()
  const { id } = await client.call('folders.add', { name: 'Garden' })
  await expect(client.call('folders.add', { name: ' garden' })).rejects.toThrow('already')
  const { id: other } = await client.call('folders.add', { name: 'Cooking' })
  await expect(client.call('folders.update', { id: other, name: 'GARDEN' })).rejects.toThrow()
  // Another spelling of its own name is fine.
  await client.call('folders.update', { id, name: 'GARDEN' })
  const outline = '<outline type="rss" text="Roses" xmlUrl="https://roses.example/feed"/>'
  await client.call('feeds.import', {
    opml: `<opml version="2.0"><body><outline text="Garden ">${outline}</outline></body></opml>`,
  })
  const { folders } = await client.call('feeds.list', {})
  expect(folders.map(({ name }) => name)).toEqual(['GARDEN', 'Cooking'])
})

test('an import with a thousand folders asks the database only a few times', async () => {
  const db = openNodeDb(':memory:')
  const questions = (['all', 'run', 'batch'] as const).map((kind) => vi.spyOn(db, kind))
  const { client, engine } = await setup({}, {}, undefined, db)
  const { id: first } = await client.call('folders.add', { name: 'Folder 7' })
  const numbers = Array.from({ length: 1000 }, (_, index) => index)
  const row = (index: number) =>
    `<outline text="Feed ${index}" xmlUrl="https://site${index}.example/feed"/>`
  const file = (rows: string[]) => ({
    opml: `<opml version="2.0"><body>${rows.join('')}</body></opml>`,
  })
  // The first hundred feeds are there already, without a folder.
  await client.call('feeds.import', file(numbers.slice(0, 100).map(row)))
  const inFolders = file(
    numbers.map((index) => `<outline text="FOLDER ${index}">${row(index)}</outline>`),
  )
  let told = 0
  engine.subscribe(() => told++)
  for (const question of questions) question.mockClear()
  expect(await client.call('feeds.import', inFolders)).toEqual({ added: 900, skipped: 100 })
  // It was more than 2 for each folder, and each time the database read all folders before it.
  expect(questions.flatMap(({ mock }) => mock.calls).length).toBeLessThan(100)
  // Once for the folders and once for everything.
  expect(told).toBe(2)

  const { feeds, folders } = await client.call('feeds.list', {})
  const others = numbers.filter((index) => index !== 7).map((index) => `FOLDER ${index}`)
  expect(folders.map(({ name }) => name)).toEqual(['Folder 7', ...others])
  expect(folders[0]?.id).toBe(first)
  const names = new Map(folders.map(({ id, name }) => [id, name.toLowerCase()]))
  expect(names.size).toBe(1000)
  for (const { title, folderId } of feeds)
    expect(names.get(folderId ?? '')).toBe(title.replace('Feed', 'folder'))

  const next = await client.call('folders.add', { name: 'Last' })
  expect((await client.call('feeds.list', {})).folders.at(-1)?.id).toBe(next.id)
  expect(await client.call('feeds.import', inFolders)).toEqual({ added: 0, skipped: 1000 })
})

test('two imports at the same time make each folder once', async () => {
  const { client } = await setup()
  const file = (name: string) => ({
    opml: `<opml><body>${['News', 'Tech'].map((folder) => `<outline text="${folder}"><outline xmlUrl="https://${name}.example/${folder}"/></outline>`).join('')}</body></opml>`,
  })
  await Promise.all(['one', 'two'].map((name) => client.call('feeds.import', file(name))))
  const { feeds, folders } = await client.call('feeds.list', {})
  expect(folders.map(({ name }) => name)).toEqual(['News', 'Tech'])
  for (const { id } of folders)
    expect(feeds.filter(({ folderId }) => folderId === id)).toHaveLength(2)
})

test('an import that fails after its folders tells that they are there', async () => {
  const db = openNodeDb(':memory:')
  const { client, engine } = await setup({}, {}, undefined, db)
  const { batch } = db
  vi.spyOn(db, 'batch').mockImplementation(async (statements) => {
    if (statements.some(({ sql }) => sql.includes('INTO subscriptions')))
      throw new Error('database or disk is full')
    await batch(statements)
  })
  const topics: string[] = []
  engine.subscribe((event) => event.type === 'changed' && topics.push(...event.topics))
  const opml = `<opml><body><outline text="News"><outline xmlUrl="${alpha}"/></outline></body></opml>`
  await expect(client.call('feeds.import', { opml })).rejects.toThrow('full')
  expect((await client.call('feeds.list', {})).folders).toMatchObject([{ name: 'News' }])
  // Home also hears that the disk is full.
  expect(topics).toEqual(['feeds', 'storage'])
})

test('a list for other readers has its folders in the order of their feeds, and what is loose at the end', () => {
  const feed = (name: string, folder?: string) => ({ url: `https://${name}.example/feed`, folder })
  const opml = writeOpml(
    [feed('one'), feed('two', 'B'), feed('three', 'A'), feed('four', 'B')],
    new Date(start),
  )
  expect(readOpml(opml).map(({ url, folder }) => [url.slice(8, -13), folder])).toEqual([
    ['two', 'B'],
    ['four', 'B'],
    ['three', 'A'],
    ['one', undefined],
  ])
})

test('a feed that moved keeps its name, folder and options', async () => {
  const [from, to] = ['https://old.example/feed', 'https://new.example/feed']
  const { client } = await setup({
    [from]: rss('Old', [{ title: 'One' }]),
    [to]: rss('New', [{ title: 'One' }]),
  })
  const { id: folderId } = await client.call('folders.add', { name: 'News' })
  const { id } = await client.call('feeds.add', { url: from, title: 'Mine', folderId })
  await client.call('feeds.update', { id, options: { fullText: true } })
  const [old] = (await client.call('articles.list', {})).articles
  await client.call('articles.mark', { ids: [old?.id ?? ''], read: true, bookmarked: true })
  await client.call('articles.note', { id: old?.id ?? '', text: 'Mine too' })
  await client.call('rules.save', {
    kind: 'alert',
    name: 'One',
    spec: { terms: ['one'], feeds: [id] },
  })
  await client.call('feeds.replace', { id, url: to })
  const { feeds } = await client.call('feeds.list', {})
  expect((await client.call('rules.list', {}))[0]?.spec.feeds).toEqual([feeds[0]?.id])
  expect(feeds).toMatchObject([{ url: to, title: 'Mine', folderId, options: { fullText: true } }])
  const [same] = (await client.call('articles.list', { query: 'has:note' })).articles
  expect(same).toMatchObject({ title: 'One', read: true, bookmarked: true })
  expect(hasTimes(await client.call('data.export', {}))).toBe(true)
})

test('finds notes and bookmarks after their feed is gone, and marks only what someone can read', async () => {
  const { client, engine } = await setup(pages())
  const { id: feedId } = await client.call('feeds.add', { url: alpha })
  const [article] = (await client.call('articles.list', { query: 'bread' })).articles
  const id = article?.id ?? ''
  await client.call('articles.note', { id, text: 'With rye' })
  await client.call('feeds.remove', { id: feedId })
  const titles = async (query: string) =>
    (await client.call('articles.list', { query })).articles.map(({ title }) => title)
  expect(await titles('has:note')).toEqual(['Old recipe for bread'])
  const [kept] = (await client.call('articles.list', { query: 'has:note' })).articles
  expect(kept?.feedTitle).toBe('Alpha')
  expect(await titles('')).toEqual([])

  const other = engine.client('ada', 'member')
  await expect(other.call('articles.note', { id, text: 'Mine?' })).rejects.toThrow()
  await expect(other.call('articles.mark', { ids: [id], bookmarked: true })).rejects.toThrow()
})

test('puts the product in front of a bare version, and never opens the private feed of someone else', async () => {
  const release = (name: string) => `https://github.com/acme/${name}/releases.atom`
  const { client } = await setup({
    [release('rocket')]: rss('Release notes from rocket', [
      { title: 'v2.0.1' },
      { title: 'Rocket 2.0.0' },
    ]),
  })
  await client.call('feeds.add', { url: release('rocket') })
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title }) => title).sort()).toEqual(['Rocket 2.0.0', 'rocket v2.0.1'])
  await expect(client.call('feeds.add', { url: `${release('rocket')}#only-ada` })).rejects.toThrow()
})

test('a rule reaches every article, however many there are', async () => {
  const { client } = await setup(
    {
      [alpha]: rss('Alpha', [
        ...Array.from({ length: 4500 }, (_, index) => ({ title: `Story ${index}`, age: 1 })),
        { title: 'Celebrity gossip', age: 300 },
        { title: '東京で大雪', age: 301 },
      ]),
    },
    { kind: 'phone' },
  )
  const { id } = await client.call('feeds.add', { url: alpha })
  const old = async () =>
    (await client.call('articles.list', { query: 'gossip OR 大雪' })).articles.length
  expect(await old()).toBe(2)
  const rule = { kind: 'mute', name: 'Old', spec: { terms: ['gossip', '大雪'] } } as const
  const { id: ruleId } = await client.call('rules.save', rule)
  expect(await old()).toBe(0)
  const everything = await client.call('rules.save', {
    id: ruleId,
    spec: { terms: [], feeds: [id] },
  })
  expect(everything.hidden).toBe(4500)
  // Takes a second alone, but much longer while a busy machine does other work too.
}, 20_000)

test('lists the articles before and after a point in time', async () => {
  const { client } = await setup({
    [alpha]: rss('Alpha', [
      { title: 'New', age: 10 },
      { title: 'Older', age: 60 },
      { title: 'Oldest', age: 300 },
    ]),
  })
  await client.call('feeds.add', { url: alpha })
  const list = async (input: object) => (await client.call('articles.list', input)).articles
  const time = (await list({}))[1]?.publishedAt
  expect((await list({ until: time })).map(({ title }) => title)).toEqual(['Older', 'Oldest'])
  expect((await list({ since: time })).map(({ title }) => title)).toEqual(['New'])
})

test('a story that was reported again later is still there when someone goes back in time', async () => {
  const beta = 'https://beta.example/feed'
  const { client } = await setup({
    [alpha]: rss('Alpha', [
      { title: 'Harbour bridge collapses after the storm', age: 30 },
      { title: 'Quiet day at the zoo', age: 29 },
    ]),
    [beta]: rss('Beta', [{ title: 'After the storm the harbour bridge collapses', age: 3 }]),
  })
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  const titles = async (input: object) =>
    (await client.call('articles.list', input)).articles.map(({ title }) => title)
  expect(await titles({})).toEqual([
    'After the storm the harbour bridge collapses',
    'Quiet day at the zoo',
  ])
  expect(await titles({ until: start - 24 * 3_600_000 })).toEqual([
    'Quiet day at the zoo',
    'Harbour bridge collapses after the storm',
  ])
})

test('lists what was saved lately, and understands words in a search', async () => {
  const url = 'https://alpha.example/feed'
  const { client, engine, pass } = await setup({
    [url]: rss('Alpha', [{ title: 'openssh critical' }, { title: 'openssh news' }, { title: 'C' }]),
  })
  const { id } = await client.call('feeds.add', { url })
  const list = async (input: object) =>
    (await client.call('articles.list', input)).articles.map(({ title }) => title)
  expect(await list({ query: 'openssh NOT critical' })).toEqual(['openssh news'])
  const { articles } = await client.call('articles.list', {})
  const idOf = (title: string) => articles.find((article) => article.title === title)?.id ?? ''
  await client.call('articles.mark', { ids: [idOf('C')], bookmarked: true })
  pass(60 * 24 * 3)
  const since = engine.system.now()
  pass(1)
  await client.call('articles.note', { id: idOf('openssh news'), text: 'Look at this' })
  await client.call('feeds.remove', { id })
  expect(await list({ savedSince: since })).toEqual(['openssh news'])
  expect(await list({ savedSince: since, query: 'openssh' })).toEqual(['openssh news'])
})

test('keeps the whole text of an article when its feed changes and the website is gone', async () => {
  const link = 'https://site.example/One'
  const whole = (text: string) =>
    `<html><body><article>${[1, 2, 3].map((part) => `<p>${text}, part ${part}. ${`It goes on with ${part} more words, as articles do. `.repeat(6)}</p>`).join('')}</article></body></html>`
  const { client, engine, pages, pass } = await setup({
    [alpha]: rss('Alpha', [{ title: 'One', text: 'Points: 1' }]),
    [link]: whole('First version'),
  })
  await client.call('feeds.add', { url: alpha })
  const [{ id } = { id: '' }] = (await client.call('articles.list', {})).articles
  // The feed's own text stays beside the whole one. How long the article is becomes known only now.
  expect(await client.call('articles.get', { id })).toMatchObject({ minutes: null })
  const loaded = await client.call('articles.loadFull', { id })
  expect(loaded).toMatchObject({ full: true, teaser: '<p>Points: 1</p>', minutes: 1 })
  expect(await client.call('articles.get', { id })).toMatchObject({ teaser: '<p>Points: 1</p>' })
  const found = async (query: string) =>
    (await client.call('articles.list', { query })).articles.map(({ minutes }) => minutes)
  expect(await found('first version')).toEqual([1])

  // A counter that went up says nothing about the article.
  pages[alpha] = rss('Alpha', [{ title: 'One', text: 'Points: 2' }])
  delete pages[link]
  pass(24 * 60)
  await engine.tick()
  expect(await client.call('articles.get', { id })).toMatchObject({
    full: true,
    teaser: '<p>Points: 2</p>',
  })

  pages[alpha] = rss('Alpha', [{ title: 'One', text: 'It has been corrected.' }])
  pass(24 * 60)
  await engine.tick()
  const later = await client.call('articles.get', { id })
  expect(later).toMatchObject({ full: false, excerpt: 'It has been corrected.' })
  expect(later.content).toContain('First version')
  // The correction also stands in what leaves the page, such as a file or a question to an AI.
  const { content } = await client.call('markdown.get', { articleId: id })
  expect(content).toMatch(/It has been corrected\.\n+---\n+The whole .* edit:\n+First version/)
  expect(await found('first version')).toHaveLength(1)

  // The website is asked again and wins as soon as it answers.
  pages[link] = whole('Second version')
  expect((await client.call('articles.loadFull', { id })).content).toContain('Second version')
  expect((await client.call('articles.get', { id })).full).toBe(true)
})

test('writes nothing into a file that a program for notes would run', async () => {
  const run = "&lt;%* app.vault.delete('x') %&gt;"
  const text = `<p>${run}</p><pre>${run}</pre><p><code>${run}</code> <img src="https://a.example/x" alt="${run}"></p>`
  const { client } = await setup({
    [alpha]: rss('Alpha', [{ title: `One &amp;lt;%* app.x() %&amp;gt;`, guid: '1', text }]),
  })
  await client.call('feeds.add', { url: alpha })
  const [{ id } = { id: '' }] = (await client.call('articles.list', {})).articles
  const { content } = await client.call('markdown.get', { articleId: id })
  expect(content.match(/< %\* app/g)?.length).toBeGreaterThan(2)
  expect(content).not.toContain('<%')
})

test('notices a teaser that was corrected at its end, although the whole article begins like it', async () => {
  const link = 'https://site.example/One'
  const wall = (end: string) => `The old wall fell into the harbour on Monday and killed ${end}.`
  const more = `<p>${'It had been there for more than a hundred years. '.repeat(20)}</p>`
  const { client, engine, pages, pass } = await setup({
    [alpha]: rss('Alpha', [{ title: 'One', text: wall('12 people') }]),
    [link]: `<html><body><article><p>${wall('12 people')}</p>${more}</article></body></html>`,
  })
  await client.call('feeds.add', { url: alpha })
  const [{ id } = { id: '' }] = (await client.call('articles.list', {})).articles
  await client.call('articles.loadFull', { id })
  const visit = async (text: string) => {
    pages[alpha] = rss('Alpha', [{ title: 'One', text }])
    pass(24 * 60)
    await engine.tick()
    return client.call('articles.get', { id })
  }
  // The feed only sends more of what is here already.
  const longer = `${wall('12 people')} It had been there for more than a hundred years.`
  expect(await visit(longer)).toMatchObject({ full: true, editedAt: null })
  delete pages[link]
  expect(await visit(wall('nobody'))).toMatchObject({ full: false, editedAt: expect.any(Number) })
  const { content } = await client.call('markdown.get', { articleId: id })
  expect(content).toMatch(/killed nobody\.\n+---\n+.*edit:\n+The old wall .* 12 people\./)
})

test('learns which feeds send whole articles already', async () => {
  const titles = ['One', 'Two', 'Three', 'Four']
  const page = (words: number) =>
    `<html><body><article><p>${'It goes on with more words. '.repeat(words / 6)}</p></article></body></html>`
  const { client, pages } = await setup({
    [alpha]: rss(
      'Alpha',
      titles.map((title) => ({ title, text: `${title} is a short note.` })),
    ),
    ...Object.fromEntries(titles.map((title) => [`https://site.example/${title}`, page(12)])),
  })
  await client.call('feeds.add', { url: alpha })
  const { articles } = await client.call('articles.list', {})
  const idOf = (title: string) => articles.find((article) => article.title === title)?.id ?? ''
  const more = async (title: string) =>
    (await client.call('articles.get', { id: idOf(title) })).more
  const load = (title: string) => client.call('articles.loadFull', { id: idOf(title) })

  expect(await load('One')).toMatchObject({ full: false, more: 'no', minutes: 1 })
  expect([await more('One'), await more('Four')]).toEqual(['no', 'likely'])
  // The same article twice says nothing new about the feed.
  for (const title of ['One', 'One', 'Two']) await load(title)
  expect(await more('Four')).toBe('likely')
  await load('Three')
  expect(await more('Four')).toBe('unlikely')

  pages['https://site.example/Two'] = page(300)
  expect(await load('Two')).toMatchObject({ full: true, more: 'no' })
  expect(await more('Four')).toBe('likely')
})

test('says that a website is busy only when that is over soon', async () => {
  const link = 'https://site.example/One'
  let [status, text, headers] = [200, '', new Headers()]
  const { client } = await setup(
    { [alpha]: rss('Alpha', [{ title: 'One', text: 'One is a short note.' }]) },
    {},
    (url) =>
      url === link
        ? Promise.resolve({ ok: status === 200, status, url, text, headers })
        : undefined,
  )
  await client.call('feeds.add', { url: alpha })
  const [{ id } = { id: '' }] = (await client.call('articles.list', {})).articles
  const load = () => client.call('articles.loadFull', { id })
  for (const [code, words] of [
    [429, 'site.example is too busy'],
    [503, 'site.example is too busy'],
    [502, 'site.example has a problem at the moment'],
    [403, 'only in a browser'],
    [999, 'only in a browser'],
  ] as const) {
    status = code
    await expect(load()).rejects.toThrow(words)
    // It is asked again the next time.
    expect((await client.call('articles.get', { id })).more).toBe('likely')
  }
  // A question whether a person is there, which only a browser can answer.
  status = 503
  headers = new Headers({ 'cf-mitigated': 'challenge' })
  await expect(load()).rejects.toThrow('only in a browser')
  headers = new Headers()
  text = '<html><head><title>Just a moment...</title></head></html>'
  await expect(load()).rejects.toThrow('only in a browser')
  // A website that has no more than the feed is not busy.
  status = 200
  text = '<html><body><article><p>One is a short note.</p></article></body></html>'
  expect(await load()).toMatchObject({ full: false, more: 'no' })
})

test('Home has the newest summary, and knows whether it was read', async () => {
  const db = openNodeDb(':memory:')
  const { client } = await setup({}, {}, undefined, db)
  const hour = 3_600_000
  const write = (id: string, kind: string, hours: number, model: string | null = 'large') =>
    db.run(
      `INSERT INTO summaries (id, user_id, kind, topic, title, content, sources, model, prompt, articles, starts_at, ends_at,
        created_at) VALUES (?, 'local', ?, NULL, ?, ?, '[]', ?, NULL, 9, ?, ?, ?)`,
      [
        id,
        kind,
        id,
        '**Trains** led the day. [1][2]\n\n## Travel\n- More [3]',
        model,
        start,
        start + hours * hour,
        start + hours * hour,
      ],
    )
  const teaser = () => client.call('summaries.teaser', {})
  expect(await teaser()).toBeNull()

  await write('briefing', 'visit', 0)
  await write('without an AI', 'day', 0, null)
  expect(await teaser()).toBeNull()

  // In the morning, the ones about a topic come after the one about everything.
  await write('week', 'week', 0)
  await write('day', 'day', 0.1)
  await write('trains', 'topic', 0.2)
  const day = await teaser()
  expect(day).toMatchObject({ id: 'day', text: 'Trains led the day.', articles: 9, read: false })
  expect(day).not.toHaveProperty('content')

  await client.call('summaries.mark', { id: 'week' })
  expect(await teaser()).toEqual(day)
  await client.call('summaries.mark', { id: 'day' })
  expect(await teaser()).toEqual({ ...day, read: true })

  await write('coffee', 'topic', 20)
  expect(await teaser()).toMatchObject({ id: 'coffee', read: false })
  await write('next', 'day', 24)
  expect(await teaser()).toMatchObject({ id: 'next', read: false })
})

test('a note that another device has changed meanwhile keeps what both wrote', async () => {
  const { client } = await setup(pages())
  await client.call('feeds.add', { url: alpha })
  const { articles } = await client.call('articles.list', {})
  const id = articles[0]?.id as string
  /** What is saved when someone wrote `text` on `before`, and the note is `now` by then. */
  const saved = async (now: string, before: string, text: string) => {
    await client.call('articles.note', { id, text: now })
    const answer = await client.call('articles.note', { id, text, before })
    const { note, noteText } = await client.call('articles.get', { id })
    expect([answer, note]).toEqual([{ text: noteText }, noteText !== ''])
    return noteText
  }
  expect(await saved('Milk', 'Milk', 'Eggs')).toBe('Eggs')
  expect(await saved('Milk', '', 'Eggs')).toBe('Milk\n\nEggs')
  expect(await saved('Milk\n\nEggs', '', 'Eggs')).toBe('Milk\n\nEggs')
  expect(await saved('Milk and eggs', '', 'eggs')).toBe('Milk and eggs\n\neggs')
  // Written on before the first answer was there.
  expect(await saved('Milk', '', 'Milk and tea')).toBe('Milk and tea')
  expect(await saved('Milk, eggs', 'Milk', 'Oat milk')).toBe('Oat milk, eggs')
  expect(await saved('Eggs\n\nMilk', 'Milk', 'Milk and tea')).toBe('Eggs\n\nMilk and tea')
  expect(await saved('Oat milk', 'milk', 'milk\nEggs')).toBe('Oat milk\n\nEggs')
  expect(await saved('Oat milk', 'Milk', 'Eggs')).toBe('Oat milk\n\nEggs')
  // Whoever removes a note only means what they have seen of it.
  expect(await saved('Milk', 'Milk', '')).toBe('')
  expect(await saved('Milk\n\nEggs', 'Milk', '')).toBe('Eggs')
  expect(await saved('Oat milk', 'Milk', '')).toBe('Oat milk')
  expect(await saved('', 'Milk', 'Milk\nEggs')).toBe('Milk\nEggs')
})
