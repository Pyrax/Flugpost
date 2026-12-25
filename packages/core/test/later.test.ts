import { expect, test } from 'vitest'
import { connect, summary } from './connect.ts'

const url = 'https://my.example'
const names = ['Title', 'Link', 'Text', 'Outlet', 'Tags'].map((name) => ({ name }))

test.each([
  ['readwise', { id: 'x1' }, 'PATCH https://readwise.io/api/v3/update/x1/'],
  ['raindrop', { item: { _id: 5 } }, 'PUT https://api.raindrop.io/rest/v1/raindrop/5'],
  ['karakeep', { id: 'x1' }, `PATCH ${url}/api/v1/bookmarks/x1`],
  ['linkding', { id: 5 }, `PATCH ${url}/api/bookmarks/5/`],
  ['readeck', '', `PATCH ${url}/api/bookmarks/x1`],
  ['linkwarden', { response: { id: 5 } }, `GET ${url}/api/v1/links/5`],
])('changes only the note in %s, and saves anew what was deleted', async (id, answer, change) => {
  const answers: Record<string, unknown> = { 'POST ': answer }
  const { prepare, send, sent } = connect(id, answers, { 'bookmark-id': 'x1' })
  await prepare({ url, key: 'k' })
  await send({ tags: ['mine'] })
  const first = sent.splice(0)
  expect(first.every(({ method }) => method === 'POST')).toBe(true)

  await send({ note: 'Later', tags: ['mine'] })
  const [{ method, url: address }] = sent as [(typeof sent)[0]]
  expect(`${method} ${address}`).toBe(change)
  expect(sent.at(-1)?.body).toContain('Later')
  expect(sent.at(-1)?.body).not.toContain('mine')
  expect(sent.some(({ method }) => method === 'POST')).toBe(false)

  sent.splice(0)
  answers[change] = [404, 'Not found']
  await send({ note: 'Again' })
  expect(sent.map(({ method }) => method)).toContain('POST')
})

test('does not change a bookmark on another linkding', async () => {
  const { prepare, send } = connect('linkding', { 'POST ': { id: 5 } })
  await prepare({ url: `${url}/bookmarks?q=x`, key: 'k' })
  const { url: address, json } = await send({ tags: ['Vision Pro, Mac'], title: 'x'.repeat(600) })
  expect(address).toBe(`${url}/api/bookmarks/`)
  expect(json).toMatchObject({ tag_names: ['Vision-Pro-Mac'] })
  expect(json.title).toHaveLength(512)
  await prepare({ url: 'http://bookmarks', key: 'k' })
  expect(await send({ note: 'x' })).toMatchObject({
    method: 'POST',
    url: 'http://bookmarks/api/bookmarks/',
  })
})

test('does not change a link on another Linkwarden', async () => {
  const { prepare, send } = connect('linkwarden', { '/api/v1/links': { response: { id: 5 } } })
  await prepare({ url, key: 'k' })
  expect(await send({})).toMatchObject({ method: 'POST' })
  expect(await send({ note: 'x' })).toMatchObject({ method: 'PUT', url: `${url}/api/v1/links/5` })
  await prepare({ url: 'http://links', key: 'k' })
  expect(await send({ note: 'y' })).toMatchObject({
    method: 'POST',
    url: 'http://links/api/v1/links',
  })
})

test('changes a link that the first versions saved without the name of their Linkwarden', async () => {
  const link = { id: 5, url: 'https://site.example/a' }
  const { names, prepare, send } = connect('linkwarden', { '/api/v1/links': { response: link } })
  await prepare({ url, key: 'k' })
  names.set('a1', { path: '5', hash: '' })
  expect(await send({ note: 'x' })).toMatchObject({ method: 'PUT', url: `${url}/api/v1/links/5` })
  link.url = 'https://site.example/other'
  expect(await send({ note: 'y' })).toMatchObject({ method: 'POST', url: `${url}/api/v1/links` })
})

test.each([401, 403, 404])('adds a link when its number is refused with %s', async (status) => {
  const { names, prepare, send } = connect('linkwarden', {
    GET: [status, { response: 'Collection is not accessible.' }],
    POST: { response: { id: 6 } },
  })
  await prepare({ url, key: 'k' })
  names.set('a1', { path: '5', hash: '' })
  expect(await send({ note: 'x' })).toMatchObject({ method: 'POST', url: `${url}/api/v1/links` })
  expect(names.get('a1')).toEqual({ path: '6', hash: url })
})

test('believes Pinboard only when it is done, and keeps the address short', async () => {
  const done = connect('pinboard', { pinboard: { result_code: 'done' } })
  await done.prepare({ key: 'ada:1234' })
  for (const letter of ['a', 'Ж', 'こ', '🚂'])
    expect((await done.send({ note: letter.repeat(9000) })).url.length).toBeLessThan(4100)
  await expect(
    connect('pinboard', { pinboard: { result_code: 'missing url' } }).send(),
  ).rejects.toThrow('missing url')
  await expect(connect('instapaper', { instapaper: [403, ''] }).send()).rejects.toThrow(
    'did not accept the name or password',
  )
})

test('names the columns that a table does not have', async () => {
  const missing = 'These columns are missing in the table: Link, Tags.'
  const some = names.filter(({ name }) => name !== 'Link' && name !== 'Tags')
  const table = 'https://baserow.io/database/1/table/22/3'
  await expect(connect('baserow', { '/fields/': some }).prepare({ table })).rejects.toThrow(missing)
  const baserow = connect('baserow', { '/fields/': names })
  await baserow.prepare({ table })
  const { url: rows, json } = await baserow.send({ ...summary, markdown: 'All **of** it.' })
  expect(rows).toBe('https://api.baserow.io/api/database/rows/table/22/?user_field_names=true')
  expect(json.Text).toBe('All of it.')

  const page = 'https://coda.io/d/News_dAbCdEf1234/All_suXyz'
  const coda = (items: object[]) =>
    connect('coda', {
      '/columns': { items },
      'GET ': { id: 'view-1', tableType: 'view', parentTable: { id: 'grid-1' } },
    })
  await expect(coda(some).prepare({ page, table: 'All' })).rejects.toThrow(missing)
  const doc = coda(names)
  await doc.prepare({ page, table: 'All' })
  expect((await doc.send()).url).toBe('https://coda.io/apis/v1/docs/AbCdEf1234/tables/grid-1/rows')

  const nocodb = connect('nocodb')
  await nocodb.prepare({ url: `${url}/dashboard/#/nc/p1/m1`, table: 'm1' })
  expect(nocodb.sent[0]?.url).toBe(
    `${url}/api/v2/tables/m1/records?limit=1&fields=Title,Link,Text,Outlet,Tags`,
  )
  expect((await nocodb.send()).url).toBe(`${url}/api/v2/tables/m1/records`)
})

test('writes into the repository that a person copied from anywhere', async () => {
  const file = {
    path: 'Articles/A.md',
    otherPath: 'Articles/A (b).md',
    content: '# A',
    source: { kind: 'article', id: 'a1' },
  } as const
  for (const repo of [
    'ada/vault',
    'https://github.com/ada/vault?tab=readme-ov-file#readme',
    'git@github.com:ada/vault.git',
    'ssh://git@github.com/ada/vault',
  ]) {
    const github = connect('github-files', { 'GET ': [404, ''] })
    await github.prepare({ repo, key: 'k', folder: 'news' })
    expect(await github.send({ file, title: 'A fixes #12' })).toMatchObject({
      method: 'PUT',
      url: 'https://api.github.com/repos/ada/vault/contents/news/Articles/A.md',
      // Without the sign that nobody sees, this would close an issue of the person.
      json: { message: 'Save A fixes #\u200b12' },
    })
  }
  const closed = connect('github-files', { github: [404, { message: 'Not Found' }] })
  await closed.prepare({ repo: 'ada/vault', key: 'k' })
  await expect(closed.send({ file })).rejects.toThrow('that the token has access to it')
})

test('gives Zotero all of a summary, and no name that is too long', async () => {
  const zotero = connect('zotero')
  const { json } = await zotero.send({
    ...summary,
    markdown: '# First\n\nSecond.',
    author: 'Ada Lovelace, '.repeat(40),
  })
  expect(json[0].abstractNote).toBe('First\n\nSecond.')
  expect(json[0].creators[0].name.length).toBeLessThanOrEqual(255)
})
