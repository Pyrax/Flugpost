import { readdirSync, readFileSync } from 'node:fs'
import { Ajv } from 'ajv'
import { expect, test } from 'vitest'
import type { z } from 'zod'
import { schemas, webhook } from '../scripts/schemas.ts'
import { payloadOf } from '../src/connectors/automation.ts'
import type { OutgoingItem } from '../src/connectors/types.ts'
import { articleId } from '../src/feed/parse.ts'
import { manifestSchema } from '../src/plugins.ts'
import { checkSnapshot } from '../src/snapshot.ts'
import { fakeAi, rss, setup, start } from './setup.ts'

const root = new URL('../../../', import.meta.url)
const read = (file: string) => readFileSync(new URL(file, root), 'utf8')
const files = schemas()
const idOf = (name: string) => (files[name] as { $id: string }).$id

// A mark may leave out its last times, so its tuple has no fixed length.
const ajv = new Ajv({ allErrors: true, strictTuples: false, formats: { 'date-time': true } })

/** What a schema has against something, with its place. */
function check(name: string) {
  const validate = ajv.getSchema(idOf(name)) ?? ajv.compile(files[name] ?? {})
  return (data: unknown) => {
    validate(data)
    return (validate.errors ?? []).map(({ instancePath, message }) => `${instancePath} ${message}`)
  }
}

test('says in schemas/ what the code says', async () => {
  // Did you change a format on purpose? Then `pnpm test -u` writes these files again. Files that people have, and
  // plugins that they wrote, have to stay right.
  for (const [name, schema] of Object.entries(files))
    await expect(`${JSON.stringify(schema, null, 2)}\n`).toMatchFileSnapshot(
      `../../../schemas/${name}`,
    )
  expect(readdirSync(new URL('schemas', root)).sort()).toEqual(Object.keys(files).sort())
})

const feed = 'https://alpha.example/feed?a|b'
const hook = 'https://hook.example/in'

/** Someone who has used nearly everything. */
async function busy() {
  const { fetch } = fakeAi(({ messages }) =>
    messages[0].content.includes('You prepare news')
      ? JSON.stringify([{ id: 'a0', title: 'Phone lasts a week', summary: 'It does.' }])
      : messages[0].content.includes('Rewrite the article')
        ? '{"title": "Phone", "text": "Short."}'
        : 'A phone is out [1].',
  )
  const pages = {
    [feed]: rss('Alpha', [
      { title: 'You will not believe this phone', guid: '1' },
      { title: 'Two' },
    ]),
    [hook]: 'ok',
  }
  const app = await setup(pages, { fetch })
  const { client, engine, pass } = app
  await client.call('ai.connect', {
    provider: 'custom',
    baseUrl: 'https://ai.example/v1',
    key: 'k',
  })
  await client.call('settings.update', {
    theme: 'nord',
    refreshMinutes: 30,
    ai: { summaries: true, language: 'English' },
    digests: { topics: ['Phones'] },
    notifications: { enabled: true, everyMinutes: 15, quiet: false },
    shareLinks: [{ name: 'Save', url: 'https://example.org/save?u={url}' }],
  })
  await client.call('connections.save', {
    connector: 'webhook',
    values: { url: hook },
    sends: { bookmarks: true, summaries: true, alerts: true, news: true },
    test: true,
  })
  const spec = { terms: ['Three', '/CVE-\\d+/'], question: 'Is it new?' }
  await client.call('rules.save', { kind: 'alert', name: 'Three', spec: { terms: ['Three'] } })
  await client.call('rules.save', { kind: 'mute', name: 'Other', spec })
  await client.call('feeds.add', { url: feed })
  const [followed] = (await client.call('feeds.list', {})).feeds
  await client.call('feeds.move', { ids: [followed?.id ?? ''], folder: 'Phones' })
  const [folder] = (await client.call('feeds.list', {})).folders
  await client.call('folders.update', {
    id: folder?.id ?? '',
    options: { onHome: false, ai: { titles: 'always', language: null } },
  })
  await client.call('feeds.update', {
    id: followed?.id ?? '',
    title: 'My phones',
    options: { notify: true, fullText: false, ai: { instructions: 'Be dry.' } },
  })
  pass(1)
  await engine.tick()
  const { articles } = await client.call('articles.list', { view: 'all' })
  const ids = articles.map(({ id }) => id)
  await client.call('articles.mark', { ids, bookmarked: true, read: true })
  for (const id of ids) {
    await client.call('articles.track', { id, seconds: 20 })
    await client.call('articles.note', { id, text: 'Mine' })
    await client.call('articles.rewrite', { id })
    await client.call('articles.showOriginal', { id, original: true })
  }
  await client.call('summaries.create', {})
  pass(60)
  pages[feed] = rss('Alpha', [
    { title: 'You will not believe this phone', guid: '1', text: '<p>It was all wrong.</p>' },
    { title: 'Three', age: -1 },
    { title: 'Four', age: -1 },
  ])
  await client.call('feeds.refresh', {})
  for (let round = 0; round < 6; round++) {
    await engine.tick()
    pass(60)
  }
  return app
}

test('describes an export and what arrives at a webhook', async () => {
  const { client, requests } = await busy()
  const saved = JSON.parse(JSON.stringify(await client.call('data.export', {})))
  expect(check('export.schema.json')(saved)).toEqual([])
  expect(Object.entries(saved)[0]).toEqual(['$schema', idOf('export.schema.json')])
  // Each list has something in it, and nothing goes without a word about it.
  const { properties } = files['export.schema.json'] as { properties: Record<string, object> }
  expect(Object.keys(saved).sort()).toEqual(Object.keys(properties).sort())
  for (const [name, list] of Object.entries(saved))
    if (Array.isArray(list)) expect(list.length, name).toBeGreaterThan(0)

  const got = requests.filter(({ url }) => url === hook).map(({ body }) => JSON.parse(body ?? ''))
  expect(new Set(got.map(({ kind }) => kind))).toEqual(
    new Set(['article', 'summary', 'alert', 'news']),
  )
  for (const item of got) expect(check('webhook.schema.json')(item)).toEqual([])
})

test('names every field that a webhook can get', () => {
  const item: Required<OutgoingItem> = {
    id: 'a',
    delivery: 'b',
    kind: 'article',
    title: 'Phone',
    url: 'https://alpha.example/1',
    text: 'It does.',
    markdown: 'It does.',
    ai: 'AI title',
    originalTitle: 'You will not believe this phone',
    tags: ['phones'],
    note: 'Mine',
    outlet: 'Alpha',
    author: 'Ann',
    image: null,
    publishedAt: start,
    file: {
      path: 'a.md',
      otherPath: 'a (b).md',
      content: '# Phone',
      source: { kind: 'article', id: 'a' },
    },
  }
  const sent: z.output<typeof webhook> = payloadOf(item)
  expect(Object.keys(sent).sort()).toEqual(Object.keys(webhook.shape).sort())
  expect(check('webhook.schema.json')(sent)).toEqual([])
})

test('takes a bookmark from a file that has only what the schema asks for', async () => {
  const url = 'https://beta.example/feed'
  const id = articleId(url, 'g1')
  const article = {
    id,
    feedUrl: url,
    guid: 'g1',
    url: 'https://beta.example/1',
    title: 'From another reader',
    excerpt: 'Short.',
    content: '<p>Short.</p>',
    author: null,
    imageUrl: null,
    words: 1,
    publishedAt: start,
  }
  const file = {
    format: 'flugpost',
    version: 1,
    savedAt: start,
    folders: [],
    feeds: [
      {
        url,
        feedTitle: 'Beta',
        folderId: null,
        title: null,
        options: {},
        addedAt: start,
        updatedAt: start,
        deleted: false,
      },
    ],
    settings: [{ key: 'mode', value: 'dark', updatedAt: start }],
    rules: [],
    marks: [[id, 0, start, null, 0, start, null]],
    bookmarks: [article],
    aiTexts: [],
    summaries: [],
  }
  const titles = async (data: object) => {
    const { client } = await setup()
    await client.call('data.import', { data })
    const { articles } = await client.call('articles.list', { view: 'bookmarks' })
    return articles.map(({ title }) => title)
  }
  expect(check('export.schema.json')(file)).toEqual([])
  expect(await titles(file)).toEqual(['From another reader'])
  // As the descriptions say, it needs both of these.
  expect(await titles({ ...file, marks: [] })).toEqual([])
  expect(await titles({ ...file, feeds: [] })).toEqual([])
  const [feed] = file.feeds
  expect(await titles({ ...file, feeds: [{ ...feed, deleted: true }] })).toEqual([
    'From another reader',
  ])

  const wrong = [
    { ...file, format: 'other' },
    { ...file, bookmarks: undefined },
    { ...file, savedAt: 1.5 },
    { ...file, savedAt: '2026-12-26' },
    { ...file, feeds: [{ ...feed, url: 'ftp://beta.example' }] },
    { ...file, feeds: [{ ...feed, url: 'https://' }] },
    { ...file, marks: [[id, 2, start, null, 0, start, null]] },
    { ...file, marks: [[id, 1, start, null, 0, start]] },
  ].map((data) => JSON.parse(JSON.stringify(data)))
  for (const data of wrong) {
    expect(check('export.schema.json')(data)).not.toEqual([])
    expect(() => checkSnapshot(data, 'wrong')).toThrow('wrong')
  }
  // An import leaves these out without a word, so whoever writes a file should hear of it.
  for (const data of [
    { ...file, settings: [{ key: 'mode', value: 'pink', updatedAt: start }] },
    { ...file, settings: [{ key: 'refreshMinutes', value: 5, updatedAt: start }] },
    {
      ...file,
      rules: [
        {
          id: 'r',
          kind: 'mute',
          name: 'R',
          spec: { terms: 'x' },
          enabled: true,
          updatedAt: start,
          deleted: false,
        },
      ],
    },
  ])
    expect(check('export.schema.json')(data)).not.toEqual([])
})

test('an import keeps a note without a time, and the own choice where the file has a wrong one', async () => {
  const url = 'https://beta.example/feed'
  const { client } = await setup({ [url]: rss('Beta', [{ title: 'One', guid: '1' }]) })
  await client.call('feeds.add', { url })
  await client.call('settings.update', { mode: 'dark', keepDays: 90 })
  const saved = await client.call('data.export', {})
  const id = articleId(url, '1')
  const later = start + 1000
  const data = {
    ...saved,
    settings: [
      { key: 'mode', value: 'pink', updatedAt: later },
      { key: 'keepDays', value: -1, updatedAt: later },
      { key: 'theme', value: 'nord', updatedAt: later },
    ],
    marks: [[id, 0, start, null, 0, 0, 'My note']],
  }
  await client.call('data.import', { data })
  expect(await client.call('settings.get', {})).toMatchObject({
    mode: 'dark',
    keepDays: 90,
    theme: 'nord',
  })
  expect(await client.call('articles.get', { id })).toMatchObject({ noteText: 'My note' })
})

const smallest = { flugpost: 1, id: 'harbor', name: 'Harbor', version: '1' }
const ofTheme = (light: object) => ({ ...smallest, theme: { base: 'altitude', light } })

test('takes the plugins that come with the app and the examples of the guide', () => {
  const folder = 'apps/web/public/plugins'
  const ids = Object.values(JSON.parse(read(`${folder}/index.json`)) as Record<string, string[]>)
  const examples = [...read('docs/plugins.md').matchAll(/```json\n(.+?)```/gs)].map(
    ([, text]) => text,
  )
  expect(examples.length).toBeGreaterThan(1)
  for (const text of [...ids.flat().map((id) => read(`${folder}/${id}.json`)), ...examples])
    expect(check('plugin.schema.json')(JSON.parse(text ?? '')), text).toEqual([])
})

test.each([
  [true, smallest],
  [true, ofTheme({ accent: '#0B5C6B', scrim: 'RGB(1, 2, 3)', onScene: 'oklch(50% 0.1 20)' })],
  [
    true,
    { ...smallest, hosts: ['API.example.com', '*.example.com'], homepage: 'https://a.example' },
  ],
  [
    true,
    { ...smallest, settings: [{ id: 'a', label: 'A', kind: 'choice', options: [['x', 'X']] }] },
  ],
  [false, { ...smallest, id: 'Harbor' }],
  [false, { ...smallest, name: ' ' }],
  [false, { ...smallest, flugpost: 2 }],
  [false, { ...smallest, version: undefined }],
  [false, { ...smallest, hosts: ['https://api.example.com'] }],
  [false, { ...smallest, homepage: 'http://a.example' }],
  [false, { ...smallest, settings: [{ id: 'a', label: 'A', kind: 'color' }] }],
  [false, { ...smallest, settings: [{ id: 'a', label: 'A', kind: 'choice', options: ['x'] }] }],
  [false, { ...smallest, theme: { base: 'harbor' } }],
  [false, ofTheme({ accent: 'red' })],
  [false, ofTheme({ Accent: '#000' })],
])('agrees with the app (%s) about the manifest %j', (isFine, manifest) => {
  const data = JSON.parse(JSON.stringify(manifest))
  expect(manifestSchema.safeParse(data).success).toBe(isFine)
  expect(check('plugin.schema.json')(data).length === 0).toBe(isFine)
})

test('finds a typing mistake and a command that no plugin may use', async () => {
  const check_ = check('plugin.schema.json')
  expect(check_({ ...smallest, host: ['api.example.com'] })).not.toEqual([])
  expect(check_({ ...smallest, commands: ['articles.mark'] })).toEqual([])
  const { client } = await setup()
  for (const name of ['articles.marks', 'feeds.remove', 'settings.update', 'data.export']) {
    const manifest = { ...smallest, commands: [name] }
    expect(check_(manifest), name).not.toEqual([])
    const source = JSON.stringify(manifest)
    await expect(client.call('plugins.preview', { source })).rejects.toThrow(name)
  }
})
