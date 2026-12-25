import { expect, test } from 'vitest'
import { deliveryOf, isSame, uuidOf } from '../src/connectors/repeats.ts'
import { asMarkdown, issueText, plain, toHtml } from '../src/connectors/texts.ts'
import type { OutgoingItem } from '../src/connectors/types.ts'
import { connect } from './connect.ts'

const delivery = '0123456789abcdef0123456789abcdef'
const uuid = '01234567-89ab-4def-a123-456789abcdef'
const url = 'https://my.example'
const signedIn = { url, user: 'ada', key: 'k' }

/** What stands in a service already. */
interface Entry {
  title: string
  link: string
  text: string
  time: number
}
const iso = ({ time }: Entry) => new Date(time).toISOString()
const row = ({ title, link, text }: Entry) => ({ Title: title, Link: link, Text: text })

/** The connectors that look for something themselves: what they were given, and how their service lists an entry. */
const searches: [string, Record<string, string>, (entry: Entry) => Record<string, unknown>][] = [
  [
    'github',
    { repo: 'me/notes', key: 'k' },
    (e) => ({
      'GET https://api.github.com/repos/me/notes/issues?state=all': [
        // GitHub writes links to itself in another way.
        {
          title: e.title,
          body: e.text.replace('//github.com', '//redirect.github.com'),
          created_at: iso(e),
        },
      ],
    }),
  ],
  [
    'gitlab',
    { url, project: 'me/notes', key: 'k' },
    (e) => ({
      'projects/me%2Fnotes/issues?': [{ title: e.title, description: e.text, created_at: iso(e) }],
    }),
  ],
  [
    'forgejo',
    { url, repo: 'me/notes', key: 'k' },
    (e) => ({
      '/repos/me/notes/issues?state=all': [{ title: e.title, body: e.text, created_at: iso(e) }],
    }),
  ],
  [
    'openproject',
    { url, project: 'news', key: 'k' },
    (e) => ({
      '/projects/news/work_packages?filters=%5B%5D': {
        _embedded: {
          elements: [{ subject: e.title, description: { raw: e.text }, createdAt: iso(e) }],
        },
      },
    }),
  ],
  [
    'youtrack',
    { url, project: 'NEWS', key: 'k' },
    (e) => ({
      '/api/issues?query=': [{ summary: e.title, description: e.text, created: e.time }],
    }),
  ],
  [
    'redmine',
    { url, project: 'news', key: 'k' },
    (e) => ({
      '/projects/news/issues.json?status_id=*': {
        issues: [{ subject: e.title, description: e.text, created_on: iso(e) }],
      },
    }),
  ],
  ...(['https://me.atlassian.net', url] as const).map((server): (typeof searches)[number] => [
    'jira',
    { url: server, user: 'ada', key: 'k', project: 'NEWS' },
    (e) => ({
      [server === url ? '/rest/api/2/search?' : '/rest/api/2/search/jql?']: {
        issues: [{ fields: { summary: e.title, description: e.text, created: iso(e) } }],
      },
    }),
  ]),
  [
    'monday',
    { boardId: '5', key: 'k' },
    (e) => ({
      'api.monday.com': {
        data: {
          boards: [
            {
              items_page: {
                items: [{ id: '7', created_at: iso(e), updates: [{ body: `<p>${e.text}</p>` }] }],
              },
            },
          ],
        },
      },
    }),
  ],
  [
    'trello',
    { board: 'https://trello.com/b/AbCd/news', key: 'k', token: 't' },
    (e) => ({
      '/boards/AbCd/cards?': [
        {
          id: `${Math.floor(e.time / 1000).toString(16)}aaaaaaaaaaaaaaaa`,
          name: e.title,
          desc: e.text,
        },
      ],
    }),
  ],
  [
    'asana',
    { projectId: '12', key: 'k' },
    (e) => ({
      '/tasks?project=12&modified_since=': {
        data: [{ name: e.title, notes: e.text, created_at: iso(e) }],
      },
    }),
  ],
  [
    'clickup',
    { listId: '9', key: 'k' },
    (e) => ({
      '/list/9/task?': {
        tasks: [{ name: e.title, markdown_description: e.text, date_created: String(e.time) }],
      },
    }),
  ],
  [
    'vikunja',
    { url, key: 'k', projectId: '3' },
    (e) => ({
      '/api/v1/tasks?': [{ title: e.title, description: `<p>${e.text}</p>`, created: iso(e) }],
    }),
  ],
  [
    'confluence',
    { ...signedIn, spaceId: '4' },
    (e) => ({
      '/wiki/api/v2/pages?space-id=4&title=': {
        results: [{ createdAt: iso(e), body: { storage: { value: `<p>${e.text}</p>` } } }],
      },
    }),
  ],
  [
    'confluence',
    { url, key: 'k', space: 'NEWS' },
    (e) => ({
      '/rest/api/content?spaceKey=NEWS&title=': {
        results: [
          { history: { createdDate: iso(e) }, body: { storage: { value: `<p>${e.text}</p>` } } },
        ],
      },
    }),
  ],
  [
    'bookstack',
    { url, id: 'i', key: 'k', bookId: '2' },
    (e) => ({
      '/api/pages/8': { name: e.title, markdown: e.text, created_at: iso(e) },
      '/api/pages?': { data: [{ id: 8 }] },
    }),
  ],
  [
    'logseq',
    { url, key: 'k' },
    (e) => ({ '/api': [{ content: 'Mine' }, { content: `**${e.title}** #news\n${e.text}` }] }),
  ],
  [
    'siyuan',
    { url, key: 'k', notebookId: 'b' },
    (e) => ({
      '/getIDsByHPath': { data: ['20260102000000-b', '20260101000000-a'] },
      '/exportMdContent': { data: { content: e.text } },
    }),
  ],
  [
    'wordpress',
    { ...signedIn, api: '/?rest_route=' },
    (e) => ({
      '/?rest_route=/wp/v2/posts&context=edit': [
        {
          title: { raw: e.title },
          content: { raw: `<p>${e.text}</p>` },
          modified_gmt: iso(e).slice(0, 19),
        },
      ],
    }),
  ],
  [
    'buttondown',
    { key: 'k' },
    (e) => ({
      '/v1/emails?status=draft': {
        results: [{ subject: e.title, body: e.text, creation_date: iso(e) }],
      },
    }),
  ],
  [
    'nextcloud',
    { url, user: 'ada', password: 'p' },
    (e) => ({
      '/notes?category=Flugpost&pruneBefore=': [
        { id: 1 },
        { content: `# ${e.title}\n\n${e.text}`, modified: Math.floor(e.time / 1000) },
      ],
    }),
  ],
  ...(['', 'table'] as const).map((source): (typeof searches)[number] => [
    'notion',
    { key: 'k', page: 'ab-12', source, columns: source ? '{"title":"Name"}' : '{}' },
    (e) => ({
      [source ? '/data_sources/table/query' : '/v1/search']: {
        results: [
          { id: 'x', properties: {}, parent: { page_id: 'another' } },
          {
            id: 'p1',
            created_time: iso(e),
            parent: { page_id: 'ab12' },
            properties: { [source ? 'Name' : 'title']: { title: [{ plain_text: e.title }] } },
          },
        ],
      },
      '/pages/p1/markdown': { markdown: e.text },
    }),
  ]),
  [
    'mastodon',
    { url: `${url}/@ada`, key: 'k' },
    (e) => ({
      '/accounts/verify_credentials': { id: '7' },
      '/accounts/7/statuses?': [{ content: `<p>${e.text}</p>`, created_at: iso(e) }],
    }),
  ],
  [
    'baserow',
    { rows: `${url}/api/database/rows/table/22/?user_field_names=true`, key: 'k' },
    (e) => ({ '/rows/table/22/?user_field_names=true&filters=': { results: [row(e)] } }),
  ],
  [
    'nocodb',
    { url, table: 't', key: 'k' },
    (e) => ({ '/tables/t/records?where=': { list: [row(e)] } }),
  ],
  [
    'grist',
    { url, document: 'd', table: 'T', key: 'k' },
    (e) => ({ '/docs/d/tables/T/records?filter=': { records: [{ fields: row(e) }] } }),
  ],
  [
    'coda',
    { document: 'd', table: 'grid', key: 'k' },
    (e) => ({ '/tables/grid/rows?useColumnNames=true&query=': { items: [{ values: row(e) }] } }),
  ],
]

const link = 'https://github.com/ada/notes?a=1&b=2'

test.each(searches)('finds what %s has already', async (id, values, answers) => {
  const article = { title: 'One & <two>', url: link, note: 'For Ada' }
  const there = { title: article.title, link, text: `${link} For Ada`, time: 0 }
  const look = async (entry: Entry, item: Partial<OutgoingItem>) => {
    const service = connect(id, answers(entry))
    const found = await service.find(item, values)
    expect(service.sent.length).toBeLessThanOrEqual(2)
    // Every address was one of those that this service answers.
    for (const { method, url } of service.sent)
      expect(
        Object.keys(answers(entry)).some((part) => `${method} ${url}`.includes(part)),
        url,
      ).toBe(true)
    return Boolean(found)
  }
  expect(await look(there, article)).toBe(true)
  expect(await look({ ...there, text: `${link} Mine` }, article)).toBe(false)
  const other = 'https://github.com/bob/notes'
  expect(await look({ ...there, link: other, text: `${other} For Ada` }, article)).toBe(false)

  // A summary has no address, and the one of yesterday has the same title.
  const now = Date.UTC(2026, 0, 2)
  const summary = {
    kind: 'summary',
    title: 'News',
    url: null,
    markdown: 'Much **happened** today.',
    publishedAt: now,
  } as const
  if (id === 'mastodon') return // It takes none.
  const old = { title: 'News', link: '', text: 'Old.', time: now - 86_400_000 }
  expect(await look(old, summary)).toBe(false)
  const text = 'Much happened today.'
  expect(await look({ ...old, text, time: now + 60_000 }, summary)).toBe(true)
})

test.each([
  [
    'linear',
    { key: 'k' },
    'POST https://api.linear.app/graphql',
    { data: { issue: { id: uuid } } },
  ],
  ['outline', { url, key: 'k' }, `POST ${url}/api/documents.info`, {}],
  ['joplin', { url, key: 'k' }, `GET ${url}/notes/${delivery}?token=k`, {}],
  ['memos', { url, key: 'k' }, `GET ${url}/api/v1/memos/${delivery}`, {}],
  ['misp', { url, key: 'k' }, `GET ${url}/events/view/${uuid}`, {}],
  [
    'bluesky',
    { user: 'ada.example', password: 'p' },
    'GET https://bsky.social/xrpc/com.atproto.repo.getRecord?repo=did%3Aada&collection=app.bsky.feed.post&rkey=3kgh234567ija',
    { did: 'did:ada', accessJwt: 'j' },
  ],
  [
    'nextcloud-talk',
    { url: `${url}/chat/abc`, user: 'ada', password: 'p' },
    `GET ${url}/chat/abc?lookIntoFuture=0`,
    { ocs: { data: [{ referenceId: delivery }] } },
  ],
])('asks %s for the id that it was given', async (id, values, address, answer) => {
  const service = connect(id, { '': answer })
  expect(await service.find({}, values as Record<string, string>)).toBeTruthy()
  const { method, url: asked, body } = service.sent.at(-1) as (typeof service.sent)[number]
  expect(`${method} ${asked}`).toContain(address)
  if (method === 'POST') expect(body).toContain(uuid)
  // It does not know the id.
  const empty = connect(id, { '': [404, { message: 'Not found', ocs: { data: [] } }] })
  await expect(empty.find({}, values as Record<string, string>)).rejects.toThrow()
})

test('gives every service that knows ids the one of this try', async () => {
  const sent = async (id: string, values: object, answers = {}) => {
    const service = connect(id, answers)
    await service.prepare(values as Record<string, string>)
    return service.send()
  }
  const url = 'https://my.example'
  const key = 'k'
  const matrix = await sent('matrix', { url, key, room: '!r:my.example' }, { '/join/': {} })
  expect(matrix.url).toContain(`/send/m.room.message/${delivery}`)
  const zulip = await sent('zulip', { url, user: 'a', key, channel: 'news', topic: 'x' })
  expect(zulip.headers['Idempotency-Key']).toBe(uuid)
  const chat = await sent('google-chat', { url: 'https://chat.googleapis.com/x?key=a&token=b%3D' })
  expect(chat.url).toBe(`https://chat.googleapis.com/x?key=a&token=b%3D&requestId=${uuid}`)
  expect((await sent('nextcloud-talk', { room: `${url}/call/abc` })).json.referenceId).toBe(
    delivery,
  )
  expect((await sent('ntfy', { url: 'https://ntfy.sh/mine' })).json.sequence_id).toBe(delivery)
  expect((await sent('pushbullet', { key })).json.guid).toBe(delivery)
  expect((await sent('bark', { url: 'https://api.day.app/abcdefgh12345' })).json.id).toBe(delivery)
  expect((await sent('pagerduty', { key, severity: 'info' })).json.dedup_key).toBe(delivery)
  expect((await sent('misp', { url, key })).json.uuid).toBe(uuid)
  expect((await sent('joplin', { url, key })).json.id).toBe(delivery)
  expect((await sent('trilium', { url, key })).json.noteId).toBe(delivery)
  expect((await sent('mastodon', { url, key })).headers['Idempotency-Key']).toBe(delivery)
  const phone = { url, key, service: 'mobile_app_pixel' }
  const known = { 'GET ': [{ domain: 'notify', services: { mobile_app_pixel: {} } }] }
  expect((await sent('home-assistant', phone, known)).json.data.tag).toBe(delivery)
  expect((await sent('ifttt', { event: 'e', key })).json.delivery).toBe(delivery)
  expect((await sent('webhook', { url })).json).toMatchObject({ id: 'a1', delivery })
  const own = { url, method: 'POST', header: 'Idempotency-Key: {delivery}', body: 'id={delivery}' }
  const any = await sent('api', own)
  expect([any.headers['Idempotency-Key'], any.body]).toEqual([delivery, `id=${delivery}`])
})

test('takes a note that Trilium and Zotero have already for one that arrived', async () => {
  const there = { 'POST ': [409, { code: 'NOTE_ALREADY_EXISTS' }] }
  await connect('trilium', there).send()
  const zotero = (code: number) =>
    connect('zotero', { 'POST ': { failed: { 0: { code, message: 'No.' } } } }).send()
  const { json } = await zotero(412)
  expect(json[0]).toMatchObject({ key: 'GH234567', version: 0 })
  await expect(zotero(400)).rejects.toThrow('Zotero refused this: No.')
})

test('sends without an id where the id is what a chat refuses', async () => {
  for (const id of ['zulip', 'google-chat']) {
    const chat = connect(id, { requestId: [400, {}] })
    const values = { url: 'https://chat.example/x', user: 'a', key: 'k', channel: 'c', topic: 't' }
    await chat.prepare(values)
    await chat.send()
    expect(chat.sent.map(({ url }) => url.includes('requestId'))).toEqual(
      id === 'zulip' ? [false] : [true, false],
    )
  }
})

test('finishes an item in monday.com that has no text yet', async () => {
  const items = [{ id: '7', created_at: '2026-01-01T00:00:00Z', updates: [] }]
  const answer = { boards: [{ items_page: { items } }], create_update: { id: '1' } }
  const monday = connect('monday', { 'monday.com': { data: answer } })
  expect(await monday.find({}, { boardId: '5', key: 'k' })).toBeTruthy()
  expect(monday.sent.at(-1)?.json.variables).toMatchObject({ item: '7' })
})

test('lets Airtable add a row only when it has none', async () => {
  const airtable = connect('airtable', { 'PATCH ': { records: [{ id: 'r' }] } })
  expect(await airtable.find({}, { tableId: 'b/t', key: 'k' })).toBeTruthy()
  expect(airtable.sent[0]?.json.performUpsert).toEqual({
    fieldsToMergeOn: ['Title', 'Text', 'Link'],
  })
  await airtable.find({ url: null }, { tableId: 'b/t', key: 'k' })
  expect(airtable.sent[1]?.json.performUpsert).toEqual({ fieldsToMergeOn: ['Title', 'Text'] })
})

test('finds a saved address again', async () => {
  const saved = [
    { id: 'b1', url: 'https://site.example/b' },
    { id: 'b2', url: 'https://site.example/a' },
  ]
  for (const [id, answers, found] of [
    ['raindrop', { '/import/url/exists': { result: true, ids: [42] } }, 42],
    ['readeck', { '/api/bookmarks?sort=-created': saved }, 'b2'],
    ['linkwarden', { '/api/v1/search?sort=0': { data: { links: saved } } }, 'b2'],
  ] as const) {
    expect(await connect(id, answers).find({}, { url, key: 'k' })).toBe(found)
    const other = connect(id, id === 'raindrop' ? { exists: { result: false, ids: [] } } : answers)
    expect(await other.find({ url: 'https://site.example/c' }, { url, key: 'k' })).toBeUndefined()
  }
})

test('keeps its note apart from the one that a person has on the same page there', async () => {
  const [link, values] = ['https://site.example/a', { url, key: 'k' }]
  const look = async (id: string, there: string | undefined, mine?: string) => {
    const list = [{ id: 7, url: link, description: there ?? '' }]
    const service = connect(id, {
      '/import/url/exists': { ids: [3, 7] },
      '/raindrop/7': { item: { note: there } },
      '/api/v1/search': { data: { links: list } },
      '/api/bookmarks?sort': list,
      'GET https://my.example/api/bookmarks/7': { note: there },
    })
    return [await service.find({ url: link, note: mine }, values), service.sent]
  }
  for (const id of ['raindrop', 'linkwarden', 'readeck']) {
    expect((await look(id, 'For Ada', 'For Ada'))[0], id).toBe(7)
    expect((await look(id, 'Mine'))[0], id).toBe(7)
    const [found, sent] = await look(id, 'Mine', 'For Ada')
    expect(found, id).toBeUndefined()
    expect(JSON.stringify(sent), id).not.toContain('PATCH')
  }
})

test('makes ids that services take', () => {
  expect(deliveryOf('a', 'b')).toMatch(/^[\da-f]{32}$/)
  expect(deliveryOf('a', 'b')).toBe(deliveryOf('a', 'b'))
  expect(deliveryOf('a', 'b')).not.toBe(deliveryOf('a', 'c'))
  expect(uuidOf(delivery)).toBe(uuid)
})

test('knows an item again in the way each service writes it', () => {
  const item: OutgoingItem = {
    id: 'a1',
    delivery,
    kind: 'article',
    title: 'Q&A: "What’s <new>" in 3_000 *words*',
    url: 'https://site.example/a_(b)?x=1&y=2',
    text: '',
    markdown: '',
    tags: [],
    note: 'Ask @bob\nabout it',
  }
  const title = 'Q&amp;A: &quot;What’s &lt;new&gt;&quot; in 3\\_000 \\*words\\*'
  const text =
    '<p><a href="https://site.example/a_(b)?x=1&amp;y=2">Alpha</a></p><p>Ask @\u200bbob<br />about it</p>'
  expect(isSame(item, { title, text })).toBe(true)
  expect(isSame(item, { title: 'Another', text })).toBe(false)
  expect(isSame(item, { title, text: text.replace('y=2', 'y=3') })).toBe(false)
  expect(isSame(item, { title: undefined, text: null })).toBe(false)
  // A message without an article says nothing about its time.
  const news = { ...item, url: null, note: undefined, markdown: 'All.' }
  expect(isSame(news, { title, text: 'All.', time: 5 })).toBe(false)
})

test('does not take something similar for the item', () => {
  const item: OutgoingItem = {
    id: 'a1',
    delivery,
    kind: 'article',
    title: 'Weekly links',
    url: 'https://blog.example/weekly/1',
    text: '',
    markdown: '',
    tags: [],
    publishedAt: 0,
  }
  const { title } = item
  const has = (text: string) => isSame(item, { title, text, time: 1 })
  expect(has('[Blog](https://blog.example/weekly/1)')).toBe(true)
  expect(has('<a href="https://blog.example/weekly/1">Blog</a>')).toBe(true)
  expect(has('[Blog](https://blog.example/weekly/10)')).toBe(false)
  expect(has('https://blog.example/weekly/1?page=2')).toBe(false)

  // Every email of a newsletter has the same title and no address.
  const mail = { ...item, url: null, text: 'Banks fail.', markdown: 'Banks fail.' }
  expect(isSame(mail, { title, text: 'Blog\nBanks fail.', time: 1 })).toBe(true)
  expect(isSame(mail, { title, text: 'Blog\nRain in May.', time: 1 })).toBe(false)
  // A table only gets the short text.
  const whole = { ...mail, markdown: '# Hello\n\nBanks fail.' }
  expect(isSame(whole, { title, text: 'Banks fail.' })).toBe(true)
  expect(isSame(whole, { title, text: 'Rain in May.' })).toBe(false)
})

test('knows a note again that a service wrote as HTML', () => {
  const base = { id: 'a1', delivery, kind: 'article', text: '', markdown: '', tags: [] } as const
  const item = { ...base, title: 'One', url: 'https://site.example/a', tags: [] }
  const has = (note: string, html: string) =>
    isSame({ ...item, note }, { title: 'One', text: `<a href="${item.url}">A</a> ${html}` })
  const link = '<a href="https://b.example/x" rel="nofollow">https://b.example/x</a>'
  expect(has('See https://b.example/x today', `<p>See ${link} today</p>`)).toBe(true)
  expect(has('1. a\n2. b', '<ol><li>a</li><li>b</li></ol>')).toBe(true)
  expect(has('For #solar', '<p>For <a class="tag" href="/t">#<span>solar</span></a></p>')).toBe(
    true,
  )
  expect(has('For #wind', '<p>For <a class="tag" href="/t">#<span>solar</span></a></p>')).toBe(
    false,
  )
})

test.each([
  ['Markdown', asMarkdown],
  ['an issue', issueText],
  ['HTML', toHtml],
  ['plain text', plain],
])('finds what it wrote itself as %s', (_, write) => {
  const text = 'A long sentence about solar power & wind, with 3 < 4 and *stars*. '.repeat(20)
  const item: OutgoingItem = {
    id: 'a1',
    delivery,
    kind: 'article',
    title: 'One',
    url: "https://github.com/a/b/issues/1?x=(1)&y=%20z&t=don't#f_1",
    text,
    markdown: `![](https://i.example/x.png)\n\n${text}`,
    tags: [],
    outlet: 'Alpha',
    note: 'Ask @bob about #12, [this](https://b.example) and **that** x < y\n- a\n- b\n\n1. c',
    publishedAt: 0,
  }
  const short = { ...item, note: undefined, text: '', markdown: '' }
  const summary = {
    ...short,
    kind: 'summary',
    url: null,
    markdown:
      '*Written by AI.*\n\nMuch [1].\n\n## Sources\n\n1. [A \\[x\\]](https://x.example/a_b) (B)',
  } as const
  for (const sent of [item, short, { ...item, url: null }, summary])
    expect(isSame(sent, { title: 'One', text: write(sent), time: 1 }), write(sent)).toBe(true)
})
