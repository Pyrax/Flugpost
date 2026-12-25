import { expect, test } from 'vitest'
import {
  createSession,
  createUser,
  login,
  readSession,
  removeUser,
  setPassword,
} from '../src/accounts.ts'
import { readShared, writeConfig } from '../src/ai/connections.ts'
import type { FileLog } from '../src/careful.ts'
import { connectors } from '../src/connectors/index.ts'
import { forUser, type Host } from '../src/context.ts'
import type { Http } from '../src/http.ts'
import { hasTimes, rss, setup, start } from './setup.ts'

const feed = 'https://alpha.example/feed'
const pages = () => ({
  [feed]: rss('Alpha', [{ title: 'One', text: '<p>First <b>text</b></p>' }, { title: 'Two' }]),
})

/** Folders that several devices share. */
function sharedFiles() {
  const disk = new Map<string, string>()
  const files: Host['files'] = {
    read: async (folder, path) => disk.get(`${folder}/${path}`),
    write: async (folder, path, content) => {
      disk.set(`${folder}/${path}`, content)
    },
    list: async (folder) =>
      [...disk.keys()]
        .filter((path) => path.startsWith(`${folder}/`))
        .map((path) => path.slice(folder.length + 1)),
  }
  return { disk, files }
}

test('two devices end up the same, whatever the order', async () => {
  const { files } = sharedFiles()
  const laptop = await setup(pages(), { files, kind: 'desktop' })
  const phone = await setup(pages(), { files, kind: 'desktop' })
  await laptop.client.call('feeds.add', { url: feed })
  await laptop.client.call('sync.connect', { kind: 'folder', folder: 'sync' })
  await phone.client.call('sync.connect', { kind: 'folder', folder: 'sync' })
  await phone.engine.tick()

  const article = (await phone.client.call('articles.list', {})).articles.find(
    ({ title }) => title === 'One',
  )
  phone.pass(1)
  await phone.client.call('articles.mark', {
    ids: [article?.id ?? ''],
    read: true,
    bookmarked: true,
  })
  await phone.client.call('articles.note', { id: article?.id ?? '', text: 'Remember this' })
  laptop.pass(1)
  await laptop.client.call('settings.update', { theme: 'station' })
  await laptop.client.call('rules.save', { kind: 'mute', name: 'Two', spec: { terms: ['two'] } })
  await phone.client.call('sync.now', {})
  await laptop.client.call('sync.now', {})
  await phone.client.call('sync.now', {})

  expect(await laptop.client.call('articles.get', { id: article?.id ?? '' })).toMatchObject({
    read: true,
    bookmarked: true,
    noteText: 'Remember this',
  })
  expect((await phone.client.call('settings.get', {})).theme).toBe('station')
  // The rule from the laptop hides an article that was already on the phone.
  const { articles } = await phone.client.call('articles.list', {})
  expect(articles.map(({ title }) => title)).toEqual(['One'])
})

test('folders with the same name on two devices become one', async () => {
  const { files } = sharedFiles()
  const devices = []
  for (const url of [feed, 'https://beta.example/feed']) {
    const device = await setup(
      { ...pages(), 'https://beta.example/feed': rss('Beta', [{ title: 'Three' }]) },
      { files, kind: 'desktop' },
    )
    const { id } = await device.client.call('folders.add', { name: 'News' })
    await device.client.call('feeds.add', { url, folderId: id })
    await device.client.call('sync.connect', { kind: 'folder', folder: 'sync' })
    devices.push(device)
  }
  for (let round = 0; round < 2; round++)
    for (const { client, pass } of devices) {
      pass(1)
      await client.call('sync.now', {})
    }
  const lists = await Promise.all(devices.map(({ client }) => client.call('feeds.list', {})))
  for (const { folders, feeds } of lists) {
    expect(folders.map(({ id }) => id)).toEqual([lists[0]?.folders[0]?.id])
    expect(feeds.map(({ folderId }) => folderId)).toEqual([folders[0]?.id, folders[0]?.id])
  }
})

test('a server writes into no folder that a person names', async () => {
  const { files } = sharedFiles()
  const { client } = await setup(pages(), { files })
  await expect(
    client.call('sync.connect', { kind: 'folder', folder: '/etc/flugpost' }),
  ).rejects.toThrow()
})

test('a folder that cannot be written says why', async () => {
  const full = 'The disk is full. Free some space and try again.'
  const files = { ...sharedFiles().files, write: () => Promise.reject(full) } as Host['files']
  const { client } = await setup(pages(), { files, kind: 'desktop' })
  await expect(client.call('sync.connect', { kind: 'folder', folder: 'sync' })).rejects.toThrow(
    full,
  )
})

test('a feed that was removed stays away, also when an old device comes back later', async () => {
  const { files } = sharedFiles()
  const laptop = await setup(pages(), { files, kind: 'desktop' })
  const phone = await setup(pages(), { files, kind: 'desktop' })
  const { id } = await laptop.client.call('feeds.add', { url: feed })
  for (const { client } of [laptop, phone])
    await client.call('sync.connect', { kind: 'folder', folder: 'sync' })
  expect((await phone.client.call('feeds.list', {})).feeds).toHaveLength(1)
  laptop.pass(1)
  await laptop.client.call('feeds.remove', { id })
  await laptop.engine.prune()
  laptop.pass(3 * 24 * 60)
  await laptop.engine.prune()
  phone.pass(3 * 24 * 60)
  for (const { client } of [laptop, phone, laptop]) {
    await client.call('sync.now', {})
    expect((await client.call('feeds.list', {})).feeds).toEqual([])
  }
})

test('an export brings back what was removed after it', async () => {
  const app = await setup(pages())
  const { client, pass } = app
  const { id } = await client.call('feeds.add', { url: feed })
  const one = await bookmark(app, 'One')
  const two = await bookmark(app, 'Two')
  await client.call('articles.note', { id: one, text: 'Mine' })
  const summary = await client.call('summaries.create', { period: 'day' })
  const data = await client.call('data.export', {})
  pass(1)
  await client.call('articles.mark', { ids: [one], bookmarked: false })
  await client.call('articles.note', { id: one, text: '' })
  await client.call('articles.note', { id: two, text: 'Written later' })
  await client.call('feeds.remove', { id })
  await client.call('summaries.remove', { id: summary.id })
  pass(1)

  expect(await client.call('data.import', { data })).toEqual({ feeds: 1, bookmarks: 1, rules: 0 })
  expect((await client.call('feeds.list', {})).feeds).toHaveLength(1)
  const read = async (id: string) => (await client.call('articles.get', { id })).noteText
  expect([await read(one), await read(two)]).toEqual(['Mine', 'Written later'])
  expect(await client.call('summaries.list', {})).toMatchObject([{ id: summary.id }])
  expect(await client.call('data.import', { data })).toEqual({ feeds: 0, bookmarks: 0, rules: 0 })
})

test('a summary that an export brings back does not take the place of the newest one', async () => {
  const { engine, client, pass } = await setup(pages())
  await client.call('feeds.add', { url: feed })
  const old = await client.call('summaries.create', { period: 'day' })
  pass(1)
  const fresh = await client.call('summaries.create', { period: 'day' })
  await engine.system.db.run("UPDATE summaries SET model = 'large'")
  const data = await client.call('data.export', {})
  pass(1)
  await client.call('summaries.remove', { id: old.id })
  await client.call('data.import', { data })
  expect(await client.call('summaries.list', {})).toHaveLength(2)
  expect(await client.call('summaries.teaser', {})).toMatchObject({ id: fresh.id })
})

test('bookmarks keep their mark and their whole text on another server', async () => {
  const teaser = { [feed]: rss('Alpha', [{ title: 'One' }, { title: 'Two' }]) }
  const old = await setup({ ...teaser })
  await old.client.call('feeds.add', { url: feed })
  await old.client.call('rules.save', { kind: 'mute', name: 'Two', spec: { terms: ['Two'] } })
  const ids = [await bookmark(old, 'One')]
  const [two] = (await old.client.call('articles.list', { view: 'all' })).articles
  expect(two?.title).toBe('One')
  const whole = `<p>${'A long text goes on and on. '.repeat(40)}</p>`
  await old.engine.system.db.run(
    'UPDATE articles SET full_content = ?, words = 280 WHERE title = ?',
    [whole, 'One'],
  )
  await old.engine.system.db.run(
    "UPDATE marks SET bookmarked_at = 1, note = 'Mine', muted = 0, saved_at = 1, bookmark_changed_at = 1, note_changed_at = 1 WHERE article_id = (SELECT id FROM articles WHERE title = 'Two')",
  )
  const data = await old.client.call('data.export', {})

  const next = await setup({ ...teaser })
  expect(await next.client.call('data.import', { data })).toEqual({
    feeds: 1,
    bookmarks: 2,
    rules: 1,
  })
  next.pass(5)
  await next.engine.tick()
  const { articles } = await next.client.call('articles.list', { view: 'bookmarks' })
  expect(articles.map(({ title }) => title).sort()).toEqual(['One', 'Two'])
  const [one] = articles.filter(({ title }) => title === 'One')
  expect(ids).toContain(one?.id)
  expect((await next.client.call('articles.get', { id: one?.id ?? '' })).content).toContain(
    'goes on and on',
  )
  expect(hasTimes(await next.client.call('data.export', {}))).toBe(true)
})

test('a bookmark that was marked as unread stays so when its feed arrives on a server', async () => {
  const [old, next] = [await setup(pages()), await setup(pages())]
  await old.client.call('feeds.add', { url: feed })
  const [article] = (await old.client.call('articles.list', { view: 'all' })).articles
  const ids = [article?.id ?? '']
  for (const change of [{ read: true }, { read: false, bookmarked: true }]) {
    old.pass(1)
    await old.client.call('articles.mark', { ids, ...change })
    await next.client.call('data.import', { data: await old.client.call('data.export', {}) })
  }
  next.pass(5)
  await next.engine.tick()
  const { articles } = await next.client.call('articles.list', { view: 'bookmarks' })
  expect(articles).toMatchObject([{ id: ids[0], read: false }])
})

test('finds imported bookmarks, and nobody gets at those of others by their id', async () => {
  const old = await setup({ [feed]: rss('Alpha', [{ title: 'Narwhal' }]) })
  await old.client.call('feeds.add', { url: feed })
  const { articles } = await old.client.call('articles.list', { view: 'all' })
  const id = articles[0]?.id ?? ''
  await old.client.call('articles.mark', { ids: [id], bookmarked: true })
  const data = await old.client.call('data.export', {})

  const next = await setup({})
  const person = async (name: string) =>
    next.engine.client(await createUser(next.engine.system, { name, role: 'member' }), 'member')
  const [ann, ben] = [await person('Ann'), await person('Ben')]
  await ann.call('data.import', { data })
  const found = async (client: typeof ann) =>
    (await client.call('articles.list', { query: 'narwhal' })).articles
  expect(await found(ann)).toHaveLength(1)
  const copy = (await found(ann))[0]?.id ?? ''
  expect(copy).toContain('~')

  const marks = data.marks.map(([, ...rest]) => [copy, ...rest])
  await ben.call('data.import', { data: { ...data, bookmarks: [], marks } })
  expect(await found(ben)).toHaveLength(0)
  await expect(ben.call('articles.get', { id: copy })).rejects.toThrow()
})

test('a folder that an export brings back gets its feeds again', async () => {
  const { client, pass } = await setup(pages())
  const folder = await client.call('folders.add', { name: 'Harbour' })
  await client.call('feeds.add', { url: feed, folderId: folder.id })
  const data = await client.call('data.export', {})
  pass(1)
  await client.call('folders.remove', { id: folder.id })
  expect((await client.call('feeds.list', {})).feeds[0]?.folderId).toBeNull()
  await client.call('data.import', { data })
  expect((await client.call('feeds.list', {})).feeds[0]?.folderId).toBe(folder.id)
})

const bookmark = async ({ client }: Awaited<ReturnType<typeof setup>>, query: string) => {
  const [article] = (await client.call('articles.list', { query })).articles
  const id = article?.id ?? ''
  await client.call('articles.mark', { ids: [id], bookmarked: true })
  return id
}

test('writes bookmarks and notes into a folder and leaves changed files alone', async () => {
  const { disk, files } = sharedFiles()
  const app = await setup(pages(), { files, kind: 'desktop' })
  const { client, engine, pass } = app
  await client.call('feeds.add', { url: feed })
  await client.call('settings.update', { markdown: { folder: 'vault' }, digests: { daily: false } })
  const id = await bookmark(app, 'One')
  await client.call('articles.note', { id, text: 'Mine' })
  pass(1)
  await engine.tick()
  const path = 'vault/Articles/2026-12-23 One.md'
  expect([...disk.keys()]).toEqual([path])
  expect(disk.get(path)).toContain('## Note\n\nMine')
  expect(disk.get(path)).toContain('First **text**')

  await client.call('articles.note', { id, text: 'Changed here' })
  pass(1)
  await engine.tick()
  expect(disk.get(path)).toContain('Changed here')

  disk.set(path, 'My own words')
  await client.call('articles.note', { id, text: 'Changed again' })
  pass(1)
  await engine.tick()
  expect([...disk]).toEqual([[path, 'My own words']])
})

test('gives two articles with the same title and day two files', async () => {
  const { disk, files } = sharedFiles()
  const other = 'https://beta.example/feed'
  const items = [{ title: 'Morning briefing' }]
  const app = await setup(
    {
      [feed]: rss('Alpha', items),
      [other]: rss('Beta', items).replace('/Morning', '/other/Morning'),
    },
    { files },
  )
  await app.client.call('feeds.add', { url: feed })
  await app.client.call('feeds.add', { url: other })
  await app.client.call('settings.update', { markdown: { folder: 'vault' } })
  const { articles } = await app.client.call('articles.list', { view: 'all' })
  await app.client.call('articles.mark', { ids: articles.map(({ id }) => id), bookmarked: true })
  app.pass(1)
  await app.engine.tick()
  const names = [...disk.keys()].filter((path) => path.includes('Articles/'))
  expect(names).toHaveLength(2)
  expect(names[1]).toMatch(/Morning briefing \((Alpha|Beta), \w{4}\)\.md$/)
})

test('gives each summary of a day a file of its own, once for all devices', async () => {
  const { disk, files } = sharedFiles()
  const laptop = await setup(pages(), { files, kind: 'desktop' })
  await laptop.client.call('feeds.add', { url: feed })
  await laptop.client.call('settings.update', { markdown: { folder: 'vault' } })
  for (let count = 0; count < 3; count++) {
    await laptop.client.call('summaries.create', { period: 'day' })
    laptop.pass(1)
  }
  await laptop.engine.tick()
  const names = [...disk.keys()]
  expect(names).toEqual([
    'vault/Summaries/2026-12-23 Wednesday 23 December.md',
    expect.stringMatching(/23 December \(day, \w{4}\)\.md$/),
    expect.stringMatching(/23 December \(day, \w{4}\)\.md$/),
  ])

  // A second device adds nothing, also to a folder from a version that did not name its summaries.
  const data = await laptop.client.call('data.export', {})
  const addSecond = async () => {
    const { client, engine } = await setup({}, { files, kind: 'desktop' })
    await client.call('data.import', { data })
    await client.call('settings.update', { markdown: { folder: 'vault' } })
    await engine.tick()
    return [...disk.keys()]
  }
  expect(await addSecond()).toEqual(names)
  for (const name of names.slice(1)) disk.delete(name)
  for (const [name, text] of disk) disk.set(name, text.replace(/^flugpost: .+\n/m, ''))
  expect(await addSecond()).toEqual(names.slice(0, 1))
})

test('writes the bookmarks of a long time into a new folder at once', async () => {
  const { disk, files } = sharedFiles()
  const items = Array.from({ length: 45 }, (_, index) => ({ title: `Day ${index}` }))
  const { client, engine } = await setup({ [feed]: rss('Alpha', items) }, { files })
  await client.call('feeds.add', { url: feed })
  const { articles } = await client.call('articles.list', { limit: 100 })
  await client.call('articles.mark', { ids: articles.map(({ id }) => id), bookmarked: true })
  await client.call('settings.update', {
    markdown: { folder: 'vault', fullText: false },
    digests: { daily: false },
  })
  await engine.tick()
  expect(disk.size).toBe(45)
})

test('sends bookmarks and alerts to a connection and tries again after a failure', async () => {
  const app = await setup(pages())
  const { client, engine, pages: web, requests, pass } = app
  const url = 'https://hook.example/in'
  const sent = () =>
    requests.filter((request) => request.url === url).map(({ body }) => JSON.parse(body ?? ''))
  await expect(
    client.call('connections.save', { connector: 'webhook', values: { url } }),
  ).rejects.toThrow('hook.example')
  web[url] = 'ok'
  const { id } = await client.call('connections.save', {
    connector: 'webhook',
    values: { url },
    sends: { bookmarks: true, alerts: true },
  })
  await client.call('rules.save', { kind: 'alert', name: 'Two', spec: { terms: ['Two'] } })
  await client.call('feeds.add', { url: feed })
  requests.length = 0

  delete web[url]
  pass(1)
  const article = await bookmark(app, 'One')
  await engine.tick()
  expect((await client.call('connections.list', {}))[0]).toMatchObject({ id, waiting: 1 })
  web[url] = 'ok'
  await engine.tick()
  const before = sent().length
  pass(10)
  await engine.tick()
  expect(sent().length).toBeGreaterThan(before)
  const all = sent().slice(before)
  expect(all.map(({ kind }) => kind).sort()).toEqual(['article'])
  expect(all[0]).toMatchObject({ id: article, title: 'One' })
  pass(10)
  await engine.tick()
  expect(sent()).toHaveLength(before + 1)
  const [connection] = await client.call('connections.list', {})
  expect(connection).toMatchObject({ waiting: 0, lost: 0, error: null })
  expect(JSON.stringify(connection)).not.toContain('hook.example')
})

test('changes the entry of a bookmark at a service, also when its note comes months later', async () => {
  const app = await setup(pages())
  const { client, engine, pages: web, requests, pass } = app
  web['https://api.raindrop.io/rest/v1/raindrop'] = '{"item":{"_id":7}}'
  web['https://api.raindrop.io/rest/v1/raindrop/7'] = '{"item":{"_id":7}}'
  await client.call('feeds.add', { url: feed })
  const { id: connection } = await client.call('connections.save', {
    connector: 'raindrop',
    values: { key: 'k' },
    sends: { bookmarks: true },
  })
  pass(1)
  const id = await bookmark(app, 'One')
  await engine.tick()
  pass(75 * 24 * 60)
  await engine.prune()
  requests.length = 0
  await client.call('articles.note', { id, text: 'Later' })
  pass(1)
  await engine.tick()
  const sent = requests.filter(({ url }) => url.includes('raindrop'))
  expect(sent.map(({ url }) => url)).toEqual(['https://api.raindrop.io/rest/v1/raindrop/7'])

  // What is left of a service that is gone does not stay for as long as the bookmark.
  const { db } = engine.system
  await db.run(
    "INSERT INTO deliveries SELECT user_id, 'gone', item_id, version, sent_at, 0, NULL, NULL, NULL, NULL FROM deliveries",
  )
  pass(75 * 24 * 60)
  await engine.prune()
  expect(await db.all('SELECT target FROM deliveries')).toEqual([{ target: connection }])
})

test('knows how to talk to every service', async () => {
  const requests: string[] = []
  const bodies: Record<string, string> = {}
  const entry = { id: 3, name: 'me@my.example', title: 'me@my.example' }
  const columns = ['Title', 'Link', 'Text', 'Outlet', 'Tags'].map((name) => ({ name }))
  /** Services that are asked for a list first, to find what the person named. */
  const lists: Record<string, unknown> = {
    'webexapis.com/v1/rooms': { items: [entry] },
    '/v1/groups/': [{ ...entry, member: true }],
    'api/services': [{ domain: 'notify', services: { notify: {}, mobile_app_pixel: {} } }],
    'fields/table': columns,
    'coda.io/apis/v1/docs': { id: 'grid', items: columns },
    'api.linear.app': { data: { teams: { nodes: [entry] } } },
    'api.trello.com/1/boards': [entry],
    'api/v1/projects?': [{ id: 3, title: 'inbox' }],
    'wiki/api/v2/spaces': { results: [entry] },
    'collections.list': { data: [entry] },
    'api/books': { data: [entry] },
    lsNotebooks: { data: { notebooks: [entry] } },
    'api/admin/projects': [{ ...entry, shortName: 'me@my.example' }],
    'api.todoist.com': { sync_status: { 'abababab-abab-4bab-abab-abababababab': 'ok' } },
    'api.monday.com': { data: { create_item: { id: '7' }, create_update: { id: '8' } } },
    'notion.com/v1/databases': { data_sources: [{ id: 'table' }] },
    'notion.com/v1/data_sources': {
      properties: {
        Link: { type: 'url' },
        Topics: { type: 'multi_select' },
        Name: { type: 'title' },
      },
    },
  }
  const answer = JSON.stringify({
    id: 1,
    key: 'k',
    ok: true,
    result: [{ message: { chat: { id: 7 } } }],
    results: [{ id: 'p', object: 'page' }],
    accessJwt: 'j',
    did: 'did:plc:x',
    access_token: 't',
    userID: 5,
    sha: 'abc',
    result_code: 'done',
    content: {},
    items: [],
    data: [],
  })
  const { engine } = await setup(
    {},
    { sendMail: async (to, { id }) => void requests.push(to, `mail ${id}`) },
  )
  let current = ''
  const http: Http = async (url, options) => {
    requests.push(new URL(url).host)
    bodies[current] = options?.body ?? ''
    // Nothing was saved there before.
    if (/api\.github\.com|\/vault\//.test(url) && !options?.body)
      return { ok: false, status: 404, url, text: '', headers: new Headers() }
    const list = Object.entries(lists).find(([part]) => url.includes(part))?.[1]
    const text = list ? JSON.stringify(list) : answer
    const status = url.includes('/wp/v2/posts') ? 201 : 200
    return { ok: true, status, url, text, headers: new Headers() }
  }
  const context = forUser({ ...engine.system, http }, 'local')
  const places: Record<string, string> = {
    ntfy: 'https://ntfy.sh/mine',
    apprise: 'http://apprise.local:8000/notify/flugpost',
    notion: `Notes-${'0a'.repeat(16)}`,
    asana: 'https://app.asana.com/0/1200000001/list',
    clickup: 'https://app.clickup.com/9001/v/l/8cb-901100123456-1',
    airtable: 'https://airtable.com/appAAAAAAAAAAAAAA/tblBBBBBBBBBBBBBB',
    trello: 'https://trello.com/b/AbCd1234/news',
    baserow: 'https://baserow.io/database/1/table/22/3',
    coda: 'https://coda.io/d/News_dAbCdEf1234/All_suXyz',
    monday: 'https://my.monday.com/boards/12345/views/1',
    'nextcloud-talk': 'https://cloud.example/index.php/call/abcd1234',
    bark: 'https://api.day.app/abcdefgh12345/hello',
  }
  for (const connector of connectors) {
    current = connector.id
    const values = Object.fromEntries(
      connector.fields.map(({ id, value, placeholder }) => [
        id,
        value ||
          (id === 'header' && 'X-Key: 1') ||
          (/^(url|page|project|list|table|board|room)$/.test(id) && !placeholder?.startsWith('To')
            ? places[connector.id]
            : '') ||
          (/url|server|address|homeserver/i.test(id)
            ? 'https://my.example'
            : placeholder?.includes('/')
              ? 'me/notes'
              : 'me@my.example'),
      ]),
    )
    requests.length = 0
    const ready = (await connector.prepare?.(context, values)) ?? values
    await connector.check?.(context, ready)
    const log: FileLog = { find: async () => undefined, keep: async () => {} }
    for (const kind of ['article', 'summary', 'alert'] as const)
      await connector.send(
        context,
        ready,
        {
          id: 'a1',
          delivery: 'ab'.repeat(16),
          kind,
          title: 'A <title>',
          url: kind === 'summary' ? null : 'https://site.example/a',
          text: 'Text about CVE-2026-12345',
          markdown: 'Some **text**\nand "more"',
          tags: ['news'],
          outlet: 'Alpha',
          publishedAt: 0,
          note: 'Mine',
          file: {
            path: 'Articles/A.md',
            otherPath: 'Articles/A (b).md',
            content: '# A',
            source: { kind: 'article', id: 'a1' },
          },
        },
        log,
      )
    expect(requests.length, connector.id).toBeGreaterThan(1)
    if (connector.id === 'email') expect(requests).toContain(`mail ${'ab'.repeat(16)}`)
  }
  expect(JSON.parse(bodies.api ?? '')).toEqual({
    title: 'A <title>',
    link: 'https://site.example/a',
    text: '[Alpha](https://site.example/a)\n\n> Mine\n\nSome **text**\nand "more"',
  })
  // A database in Notion gets every column that Flugpost can fill.
  expect(JSON.parse(bodies.notion ?? '')).toMatchObject({
    parent: { data_source_id: 'table' },
    properties: {
      Name: { title: [{ text: { content: 'A <title>' } }] },
      Link: { url: 'https://site.example/a' },
      Topics: { multi_select: [{ name: 'news' }] },
    },
  })
  expect(JSON.parse(bodies.elasticsearch ?? '')).toMatchObject({
    kind: 'alert',
    vulnerabilities: ['CVE-2026-12345'],
  })
  expect(JSON.parse(bodies.clickup ?? '')).toMatchObject({ name: 'A <title>' })
  expect(JSON.parse(bodies.misp ?? '').Attribute).toContainEqual(
    expect.objectContaining({ type: 'vulnerability', value: 'CVE-2026-12345' }),
  )
})

const manifest = (id: string, more: object = {}) =>
  JSON.stringify({ flugpost: 1, id, name: id.toUpperCase(), version: '1.0.0', ...more })

test('keeps plugins on the device where they were installed, and offers them on another one', async () => {
  const { files, disk } = sharedFiles()
  const address = 'https://plugins.example/later.json'
  const later = manifest('later', { code: 'secretOfTheCode()' })
  const laptop = await setup({ [address]: later }, { files, kind: 'desktop' })
  const phone = await setup({ [address]: later }, { files, kind: 'desktop' })
  const theme = { theme: { base: 'archive' } }
  const settings = [{ id: 'key', label: 'Key', kind: 'password' }]
  for (const origin of [
    { source: manifest('dusk', theme) },
    { source: manifest('units', { settings }), isOurs: true },
    { url: address },
  ])
    await laptop.client.call('plugins.install', origin)
  await laptop.client.call('plugins.configure', { id: 'units', values: { key: 'top-secret' } })
  await laptop.client.call('plugins.keep', { id: 'units', value: 'kept-secret' })
  for (const { client } of [laptop, phone])
    await client.call('sync.connect', { kind: 'folder', folder: 'Sync' })
  const syncAll = async () => {
    for (const { client, pass } of [laptop, phone, laptop]) {
      pass(1)
      await client.call('sync.now', {})
    }
  }
  await syncAll()
  expect([...disk.values()].join()).not.toMatch(/top-secret|kept-secret|secretOfTheCode/)
  expect(await phone.client.call('plugins.list', {})).toEqual([])
  expect(await laptop.client.call('plugins.offers', {})).toEqual([])
  const offers = async () =>
    (await phone.client.call('plugins.offers', {})).map(({ id, source, base }) => [
      id,
      source,
      base,
    ])
  // What is easier to install comes first.
  const all = [
    ['units', 'flugpost', undefined],
    ['later', address, undefined],
    ['dusk', null, 'archive'],
  ]
  expect(await offers()).toEqual(all)

  // What was removed on purpose is not offered again, and what is gone everywhere is not either.
  await phone.client.call('plugins.install', { url: address })
  expect(await offers()).toEqual([all[0], all[2]])
  await phone.client.call('plugins.remove', { id: 'later' })
  expect(await offers()).toEqual([all[0], all[2]])
  await laptop.client.call('plugins.remove', { id: 'units' })
  await syncAll()
  expect(await offers()).toEqual([all[2]])
  expect(await laptop.client.call('plugins.offers', {})).toEqual([])
})

test('a device that had plugins before it told of them does so with its next sync', async () => {
  const phone = await setup({}, { kind: 'phone' })
  await phone.client.call('plugins.install', { source: manifest('dusk') })
  const { db } = phone.engine.system
  await db.run("DELETE FROM settings WHERE key LIKE 'extras:%' OR key = 'device:id'")
  // This device is a server for the other one, which passes the list on.
  const { settings } = await phone.client.call('sync.exchange', {
    data: await phone.client.call('data.export', {}),
  })
  const told = settings.filter(({ key }) => key.startsWith('extras:'))
  expect(told).toMatchObject([{ value: [{ id: 'dusk', version: '1.0.0', source: null }] }])
})

test('offers only what works here', async () => {
  const { client } = await setup()
  const data = await client.call('data.export', {})
  const plugin = { name: 'X', version: '1', commands: [], source: 'https://plugins.example/x.json' }
  const told = [
    { ...plugin, id: 'fine', commands: ['articles.list'] },
    { ...plugin, id: 'unknown-command', commands: ['articles.teleport'] },
    { ...plugin, id: 'forbidden-command', commands: ['sync.now'] },
    { ...plugin, id: 'unknown-layout', base: 'submarine' },
    { ...plugin, id: 'not-in-this-version', source: 'flugpost' },
    { ...plugin, id: 'units', source: 'flugpost' },
    'nonsense',
  ]
  const from = (key: string, value: unknown) => ({ key: `extras:${key}`, value, updatedAt: start })
  const settings = [from('a', told), from('b', 'nonsense'), from('c', [{ ...plugin, id: 'units' }])]
  await client.call('sync.exchange', { data: { ...data, settings } })
  const offers = await client.call('plugins.offers', {})
  expect(offers.map(({ id, source }) => [id, source])).toEqual([
    ['units', 'flugpost'],
    ['fine', plugin.source],
  ])
})

test('signs people in and forgets old sessions with a new password', async () => {
  const { engine } = await setup()
  const { system } = engine
  const id = await createUser(system, { name: 'Ömer', password: 'correct horse', role: 'owner' })
  expect(await login(system, 'ömer', 'correct horse')).toBe(id)
  expect(await login(system, 'ömer', 'wrong horse')).toBeUndefined()
  const token = await createSession(system, id, 'web', 'Browser')
  expect(await readSession(system, token)).toMatchObject({
    userId: id,
    name: 'Ömer',
    role: 'owner',
  })
  const again = { name: 'ömer', role: 'member' } as const
  await expect(createUser(system, again)).rejects.toThrow('This name is taken.')
  await setPassword(system, id, 'another horse')
  expect(await readSession(system, token)).toBeUndefined()
})

test('a browser stays signed in while it is used, and an invitation ends on its day', async () => {
  const { engine, pass } = await setup()
  const { system } = engine
  const id = await createUser(system, { name: 'Ada', role: 'member' })
  const browser = await createSession(system, id, 'web', 'Browser')
  const invitation = await createSession(system, id, 'invite', 'Invitation')
  const day = 24 * 60
  pass(6 * day)
  expect(await readSession(system, invitation)).toMatchObject({ kind: 'invite' })
  expect(await readSession(system, browser)).toMatchObject({ kind: 'web' })
  pass(2 * day)
  expect(await readSession(system, invitation)).toBeUndefined()
  pass(87 * day)
  expect(await readSession(system, browser)).toMatchObject({ kind: 'web' })
  pass(91 * day)
  expect(await readSession(system, browser)).toBeUndefined()
})

test('nobody writes into the bookmarks of someone else through sync', async () => {
  const { engine, pages: web } = await setup(pages())
  const people = await Promise.all(
    ['Ada', 'Ben'].map(async (name) =>
      engine.client(await createUser(engine.system, { name, role: 'member' }), 'member'),
    ),
  )
  const devices = await Promise.all([0, 1].map(() => setup(pages())))
  const snapshots = await Promise.all(
    devices.map(async (device, index) => {
      await device.client.call('feeds.add', { url: feed })
      await bookmark(device, 'One')
      if (index === 0)
        await device.engine.system.db.run("UPDATE articles SET title = 'Forged by Ada'")
      const data = await device.client.call('data.export', {})
      return { ...data, feeds: data.feeds.map((entry) => ({ ...entry, deleted: true })) }
    }),
  )
  for (const [index, person] of people.entries())
    await person.call('sync.exchange', { data: snapshots[index] })
  const [ada, ben] = people
  const titles = async (person = ben) =>
    (await person?.call('articles.list', { view: 'bookmarks' }))?.articles.map(({ title }) => title)
  expect(await titles(ada)).toEqual(['Forged by Ada'])
  expect(await titles()).toEqual(['One'])
  // The feed that holds it for one person cannot be given to others either.
  const { system } = engine
  const owner = engine.client(await createUser(system, { name: 'Cleo', role: 'owner' }), 'owner')
  const own = await system.db.all<{ id: string }>("SELECT id FROM feeds WHERE url LIKE '%#only-%'")
  expect(own).toHaveLength(2)
  await owner.call('groups.save', { name: 'All', members: [], feeds: own.map(({ id }) => id) })
  expect(await owner.call('groups.list', {})).toMatchObject([{ feeds: [] }])
  // Devices know the article by one name only.
  const back = await ben?.call('sync.exchange', { data: snapshots[1] })
  expect(back?.bookmarks.map(({ id }) => id)).toEqual(snapshots[1]?.bookmarks.map(({ id }) => id))

  // The feed itself has the last word, and the bookmark stays.
  expect(web[feed]).toBeTruthy()
  await ada?.call('feeds.add', { url: feed })
  expect(await titles(ada)).toEqual(['One'])
  expect(await titles()).toEqual(['One'])
  expect((await ben?.call('sync.exchange', { data: snapshots[1] }))?.bookmarks).toHaveLength(1)
})

test('nothing is left of a person who was removed while their phone was syncing', async () => {
  const { engine } = await setup(pages())
  const { system } = engine
  const add = async (name: string) => {
    const id = await createUser(system, { name, role: 'member' })
    return { id, client: engine.client(id, 'member') }
  }
  const [ada, ben] = [await add('Ada'), await add('Ben')]
  const phone = await setup(pages())
  await phone.client.call('feeds.add', { url: feed })
  await bookmark(phone, 'One')
  const data = await phone.client.call('data.export', {})
  await ada.client.call('sync.exchange', { data })
  // The server let the phone in before the person was removed, and stores what it sent after that.
  await removeUser(forUser(system, ada.id), ben.id)
  await ben.client.call('sync.exchange', { data })
  // What an administrator shares belongs to nobody in particular, but it has to stay.
  await writeConfig(
    forUser(system, ada.id, 'owner'),
    { connections: [], roles: {}, monthlyTokens: 5 },
    true,
  )
  await engine.prune()
  expect(await readShared(system)).toMatchObject({ monthlyTokens: 5 })
  const count = async (id: string) =>
    (
      await system.db.all<{ count: number }>(
        `SELECT (SELECT count(*) FROM marks WHERE user_id = ?1) + (SELECT count(*) FROM subscriptions WHERE user_id = ?1)
          + (SELECT count(*) FROM settings WHERE user_id = ?1) AS count`,
        [id],
      )
    )[0]?.count
  expect(await count(ben.id)).toBe(0)
  expect(await count(ada.id)).toBeGreaterThan(1)
})

test('a text that only one person brought is gone with that person', async () => {
  const web = pages()
  const { engine, pass } = await setup(web)
  const [ada, ben] = await Promise.all(
    ['Ada', 'Ben'].map(async (name) => {
      const id = await createUser(engine.system, { name, role: 'member' })
      return { id, client: engine.client(id, 'member') }
    }),
  )
  if (!ada || !ben) throw new Error('Nobody is here.')
  const phone = await setup(pages())
  await phone.client.call('feeds.add', { url: feed })
  const id = await bookmark(phone, 'One')
  phone.pages['https://site.example/One'] =
    `<html><body><article>${'<p>The harbour is closed until the storm is over, and nobody knows when.</p>'.repeat(20)}</article></body></html>`
  await phone.client.call('articles.loadFull', { id })
  await ben.client.call('sync.exchange', { data: await phone.client.call('data.export', {}) })
  const found = async ({ client }: typeof ada) =>
    (await client.call('articles.list', { query: 'storm' })).articles.length
  expect(await found(ben)).toBe(1)
  await removeUser(forUser(engine.system, ada.id), ben.id)
  // The feed brings the article itself, and only one person is left.
  await ada.client.call('feeds.add', { url: feed })
  pass(60)
  await engine.tick()
  expect(await ada.client.call('articles.get', { id })).toMatchObject({ title: 'One', full: false })
  expect(await found(ada)).toBe(0)
})

test('what was read on a phone is read in the browser, also with its longer text for only one of two people', async () => {
  const { engine, pass } = await setup(pages())
  const [ada, ben] = await Promise.all(
    ['Ada', 'Ben'].map(async (name) =>
      engine.client(await createUser(engine.system, { name, role: 'member' }), 'member'),
    ),
  )
  const phone = await setup(pages())
  await phone.client.call('feeds.add', { url: feed })
  // The phone has loaded the whole article, and the server hears of it before it visits the feed.
  const id = await bookmark(phone, 'One')
  const { db } = phone.engine.system
  const long = `<p>${'The harbour is closed until the storm is over. '.repeat(40)}</p>`
  await db.run('UPDATE articles SET full_content = ?, words = 360 WHERE id = ?', [long, id])
  await phone.client.call('articles.mark', { ids: [id], read: true })
  const sync = async () =>
    ada?.call('sync.exchange', { data: await phone.client.call('data.export', {}) })
  await sync()
  for (const person of [ada, ben]) await person?.call('feeds.add', { url: feed })
  const unread = async (person = ada) =>
    (await person?.call('articles.list', { view: 'unread' }))?.articles
      .map(({ title }) => title)
      .toSorted()
  for (const isRead of [true, false, true]) {
    pass(1)
    phone.pass(1)
    await phone.client.call('articles.mark', { ids: [id], read: isRead })
    await phone.client.call('articles.showOriginal', { id, original: isRead })
    await sync()
    expect(await unread()).toEqual(isRead ? ['Two'] : ['One', 'Two'])
    expect(await ada?.call('articles.get', { id })).toMatchObject({ original: isRead })
  }
  expect(await unread(ben)).toEqual(['One', 'Two'])
  // Nobody else gets the text.
  const { articles = [] } = (await ben?.call('articles.list', { query: 'storm' })) ?? {}
  expect(articles).toEqual([])
  expect((await sync())?.bookmarks.map(({ content }) => content)).toEqual([long])
})

test('nobody opens an article of someone else by naming it in a file', async () => {
  const { engine } = await setup({ [feed]: rss('Alpha', [{ title: 'Narwhal' }]) })
  const [ada, ben] = await Promise.all(
    ['Ada', 'Ben'].map(async (name) =>
      engine.client(await createUser(engine.system, { name, role: 'member' }), 'member'),
    ),
  )
  await ada?.call('feeds.add', { url: feed })
  const id = (await ada?.call('articles.list', { view: 'all' }))?.articles[0]?.id ?? ''
  // The email has not arrived yet.
  const email = 'mail-abcdefghijklmnopqrstuvwx-1'
  const data = await ben?.call('data.export', {})
  const file = {
    ...data,
    marks: [id, email].map((id) => [id, 0, start, null, 0, start, null, start, 0]),
    originals: [id, email].map((id) => [id, 1, start]),
  }
  await ben?.call('data.import', { data: file })
  expect(await ben?.call('data.export', {})).toMatchObject({ marks: [], originals: [] })
  await expect(ben?.call('articles.mark', { ids: [id], read: true })).rejects.toThrow()
  await expect(ben?.call('articles.showOriginal', { id, original: true })).rejects.toThrow()

  // A bookmark from another device brings its own text, and Ben sees no other.
  await ada?.call('articles.mark', { ids: [id], bookmarked: true })
  const { bookmarks = [] } = (await ada?.call('data.export', {})) ?? {}
  const own = bookmarks.map((entry) => ({ ...entry, title: 'Kept by Ben' }))
  await ben?.call('sync.exchange', { data: { ...file, bookmarks: own } })
  const kept = await ben?.call('articles.list', { view: 'bookmarks' })
  expect(kept?.articles.map(({ title }) => title)).toEqual(['Kept by Ben'])
})

test('a note from a device and one from the browser about the same article both stay', async () => {
  const whole = `<p>${'The harbour is closed until the storm is over. '.repeat(40)}</p>`
  const laptop = await setup({ [feed]: rss('Alpha', [{ title: 'One', text: whole }]) })
  await laptop.client.call('feeds.add', { url: feed })
  const id = await bookmark(laptop, 'One')
  await laptop.client.call('articles.note', { id, text: 'From the laptop' })

  const { engine, pages: web, pass } = await setup(pages())
  const [ada] = await Promise.all(
    ['Ada', 'Ben'].map(async (name) =>
      engine.client(await createUser(engine.system, { name, role: 'member' }), 'member'),
    ),
  )
  await ada?.call('data.import', { data: await laptop.client.call('data.export', {}) })
  // The feed sends less than the laptop has, so its text stays beside the article until the whole one is here.
  await engine.tick()
  await ada?.call('articles.note', { id, text: 'From the browser' })
  await laptop.client.call('data.import', { data: await ada?.call('data.export', {}) })
  await engine.system.db.run('UPDATE articles SET full_content = ? WHERE id = ?', [whole, id])
  web[feed] = rss('Alpha', [{ title: 'New' }, { title: 'One' }])
  pass(24 * 60)
  await engine.tick()
  await laptop.client.call('data.import', { data: await ada?.call('data.export', {}) })
  for (const client of [ada, laptop.client])
    expect((await client?.call('articles.get', { id }))?.noteText).toBe(
      'From the browser\n\nFrom the laptop',
    )
})

test('a feed of two groups gets the folder of one of them', async () => {
  const { engine } = await setup(pages())
  const owner = engine.client(
    await createUser(engine.system, { name: 'Ada', role: 'owner' }),
    'owner',
  )
  const { id } = await owner.call('accounts.invite', { name: 'Ben' })
  const { id: feedId } = await owner.call('feeds.add', { url: feed })
  for (const name of ['Security', 'Office'])
    await owner.call('groups.save', { name, members: [], feeds: [feedId] })
  for (const group of await owner.call('groups.list', {}))
    await owner.call('groups.save', { ...group, members: [], feeds: [feedId] })
  const [office, security] = await owner.call('groups.list', {})
  await engine.system.db.run(
    'INSERT INTO group_members (group_id, user_id) VALUES (?, ?), (?, ?)',
    [office?.id ?? '', id, security?.id ?? '', id],
  )
  await owner.call('groups.save', {
    id: security?.id,
    name: 'Security',
    members: [id],
    feeds: [feedId],
  })
  const { folders } = await engine.client(id, 'member').call('feeds.list', {})
  expect(folders.map(({ name }) => name)).toEqual(['Security'])
})

test('gives a group its feeds and takes them back', async () => {
  const { engine } = await setup(pages())
  const owner = engine.client(
    await createUser(engine.system, { name: 'Ada', role: 'owner' }),
    'owner',
  )
  const { id } = await owner.call('accounts.invite', { name: 'Ben' })
  const member = engine.client(id, 'member')
  const { id: feedId } = await owner.call('feeds.add', { url: feed })
  const { id: groupId } = await owner.call('groups.save', {
    name: 'Press',
    members: [id],
    feeds: [feedId],
  })

  const given = await member.call('feeds.list', {})
  expect(given.folders[0]?.name).toBe('Press')
  await expect(member.call('feeds.remove', { id: feedId })).rejects.toThrow(
    'comes from the group Press',
  )
  // A phone does not know about groups and removes it. The answer of the server has to win there.
  const data = await member.call('data.export', {})
  const feeds = data.feeds.map((entry) => ({ ...entry, deleted: true, updatedAt: start + 1000 }))
  const answer = await member.call('sync.exchange', { data: { ...data, feeds } })
  expect(answer.feeds).toMatchObject([{ deleted: false, updatedAt: start + 1001 }])
  await expect(member.call('accounts.list', {})).rejects.toThrow('Only an administrator')
  await owner.call('groups.save', { id: groupId, name: 'Media', members: [id], feeds: [feedId] })
  expect((await member.call('feeds.list', {})).folders.map(({ name }) => name)).toEqual(['Media'])
  const reloaded: (string | undefined)[] = []
  engine.subscribe(
    (event) =>
      event.type === 'changed' && event.topics.includes('lists') && reloaded.push(event.userId),
  )
  await owner.call('groups.save', { id: groupId, name: 'Media', members: [], feeds: [feedId] })
  expect(await member.call('feeds.list', {})).toMatchObject({ feeds: [], folders: [] })
  expect(reloaded).toEqual([id])
  // Someone who is invited into a group has its feeds from the first day.
  const { id: newcomer } = await owner.call('accounts.invite', { name: 'Cleo', groups: [groupId] })
  const seen = await engine.client(newcomer, 'member').call('feeds.list', {})
  expect([seen.feeds.length, seen.folders[0]?.name]).toEqual([1, 'Media'])
})
