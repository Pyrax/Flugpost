import { createEngine } from '@flugpost/core'
import { createUser, pairDevice, setPassword } from '@flugpost/core/accounts'
import { openNodeDb } from '@flugpost/core/sqlite-node'
import { expect, it } from 'vitest'
import { createApp } from '../src/app.ts'

const text = '<p>The first line starts in March & goes on. </p>'.repeat(40)
const feed = `<?xml version="1.0"?><rss version="2.0"><channel><title>Post &amp; Port</title><link>https://a.example</link>
  ${['Zürich & Köln', 'Smile 😀 "quoted"'].map(
    (title, index) => `<item><title><![CDATA[${title}]]></title><guid>${index}</guid>
      <pubDate>Wed, 23 Dec 2026 10:00:00 GMT</pubDate><description><![CDATA[${text}]]></description></item>`,
  )}</channel></rss>`

/** A server with a person who follows a feed, and what their computer sends. */
async function open(url?: string) {
  const engine = await createEngine({
    now: () => Date.UTC(2026, 11, 23, 12),
    db: openNodeDb(':memory:'),
    http: async (url) => ({
      ok: url === 'https://a.example/feed',
      status: url === 'https://a.example/feed' ? 200 : 404,
      url,
      text: feed,
      headers: new Headers(),
    }),
    host: { kind: 'server', fetch, url },
  })
  const app = createApp({ engine, addressOf: () => '203.0.113.5' })
  const userId = await createUser(engine.system, { name: 'Ada', password, role: 'owner' })
  const ada = engine.client(userId, 'owner')
  await ada.call('feeds.add', { url: 'https://a.example/feed' })
  const { id, key } = await ada.call('accounts.addDevice', { name: 'Laptop' })
  const ask = (
    method: string,
    path: string,
    headers: Record<string, string> = {},
    body?: string,
    secret = key,
  ) =>
    app.request(path, {
      method,
      headers: { Authorization: `Basic ${btoa(`Ada:${secret}`)}`, ...headers },
      body,
    })
  const list = async (path: string, body?: string, depth = '1') => {
    const response = await ask('PROPFIND', path, { Depth: depth }, body)
    expect(response.status).toBe(207)
    expect(response.headers.get('content-type')).toBe('application/xml; charset=utf-8')
    return response.text()
  }
  const hrefs = async (path: string) =>
    [...(await list(path)).matchAll(/<D:href>(.*?)<\/D:href>/g)].map(([, href]) => href as string)
  return { app, ada, engine, userId, id, key, ask, list, hrefs }
}
const password = 'correct horse battery'
const month = '/dav/Feeds/Post%20%26%20Port/2026-12/'
const article = `${month}2026-12-23%20Z%C3%BCrich%20%26%20K%C3%B6ln.md`

it('lets a computer in with a key, and with nothing else', async () => {
  const { app, ada, engine, userId, id, key, ask } = await open()
  expect((await ask('OPTIONS', '/dav')).headers.get('dav')).toBe('1')
  expect((await ask('PROPFIND', '/dav', { Depth: '0' })).status).toBe(207)

  const { code } = await ada.call('accounts.pairPhone', {})
  const { code: invitation } = await ada.call('accounts.invite', { name: 'Ben' })
  const signIn = await app.request('/api/login', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ name: 'Ada', password }),
  })
  const cookie = signIn.headers.get('set-cookie')?.split(';')[0] ?? ''
  const refused = [
    ...['', password, code, invitation, cookie.split('=')[1] ?? '', `${key}x`].map((secret) =>
      ask('OPTIONS', '/dav/', {}, undefined, secret),
    ),
    ask('GET', '/dav', { Authorization: '', Cookie: cookie }),
    ask('GET', '/dav', { Authorization: `Bearer ${key}` }),
    ask('GET', '/dav', { Authorization: 'Basic %%%' }),
    app.request('/dav', { method: 'PUT', body: 'x' }),
  ]
  for (const answer of await Promise.all(refused)) {
    expect(answer.status).toBe(401)
    expect(answer.headers.get('www-authenticate')).toMatch(/^Basic realm="Flugpost"/)
    expect(answer.headers.get('dav')).toBeNull()
  }
  // The name is up to the person, and some have a colon.
  for (const name of ['', 'Ada: Lokales', 'Zoë'])
    expect(
      (
        await ask('GET', '/dav', {
          Authorization: `Basic ${Buffer.from(`${name}:${key}`).toString('base64')}`,
        })
      ).status,
    ).toBe(200)

  // The code of a phone is still good after somebody has tried it here.
  expect(await pairDevice(engine.system, code, 'Phone')).toBeTruthy()

  // A name and a password open nothing else.
  const list = await ask('POST', '/api/call/feeds.list', {}, '{}')
  expect(list.status).toBe(401)

  await ada.call('accounts.removeDevice', { id })
  expect((await ask('PROPFIND', '/dav', { Depth: '0' })).status).toBe(401)
  const { key: next } = await ada.call('accounts.addDevice', { name: 'Other' })
  expect((await ask('GET', '/dav', {}, undefined, next)).status).toBe(200)
  await setPassword(engine.system, userId, 'another long password', { devices: true })
  expect((await ask('GET', '/dav', {}, undefined, next)).status).toBe(401)
})

it('shows folders and files as file managers want them', async () => {
  const { hrefs, list, ask } = await open()
  expect(await hrefs('/dav')).toEqual([
    '/dav/',
    '/dav/Bookmarks/',
    '/dav/Feeds/',
    '/dav/Summaries/',
  ])
  expect(await hrefs('/dav/')).toEqual(await hrefs('/dav'))
  expect(await hrefs('/dav/Feeds')).toEqual(['/dav/Feeds/', '/dav/Feeds/Post%20%26%20Port/'])
  const [folder, ...files] = await hrefs(month)
  expect(folder).toBe(month)
  expect(files).toContain(article)
  expect(files).toHaveLength(2)

  const all = await list(article, undefined, '0')
  expect(all).toContain('<D:displayname>2026-12-23 Zürich &#38; Köln.md</D:displayname>')
  expect(all).toContain('<D:creationdate>2026-12-23T10:00:00.000Z</D:creationdate>')
  for (const href of files) {
    const answer = await ask('GET', href)
    const content = await answer.arrayBuffer()
    const said = await list(href, undefined, '0')
    expect(said).toContain(`<D:getcontentlength>${content.byteLength}</D:getcontentlength>`)
    expect(said).toContain(`<D:getetag>${answer.headers.get('etag')}</D:getetag>`)
    expect(new TextDecoder().decode(content)).toContain('The first line starts in March & goes on.')
  }

  for (const depth of [{}, { Depth: 'infinity' }]) {
    const everything = await ask('PROPFIND', '/dav', depth as Record<string, string>)
    expect(everything.status).toBe(403)
    expect(await everything.text()).toContain('<D:propfind-finite-depth/>')
  }
  for (const path of [`${month}desktop.ini`, '/dav/Nothing', '/dav/%E0%A4%A', `${article}/x`])
    expect((await ask('PROPFIND', path, { Depth: '0' })).status, path).toBe(404)
})

it('answers what a program asks for, and says what it does not know', async () => {
  const { ask, list } = await open()
  const some = await list(
    article,
    `<?xml version="1.0"?><!-- quota? --><propfind xmlns="DAV:" xmlns:a="http://apple.example/&quot;&lt;"><prop>
      <resourcetype/><getcontentlength/><quota-used-bytes/><a:getetag/><a:header><a:inner/></a:header></prop></propfind>`,
    '0',
  )
  expect(some).toMatch(
    /<D:prop><D:resourcetype><\/D:resourcetype><D:getcontentlength>\d+<\/D:getcontentlength><\/D:prop><D:status>HTTP\/1.1 200 OK/,
  )
  const apple = 'xmlns="http://apple.example/&#34;&#60;"'
  expect(some).toContain(
    `<D:prop><quota-used-bytes xmlns="DAV:"/><getetag ${apple}/><header ${apple}/></D:prop><D:status>HTTP/1.1 404 Not Found`,
  )
  const names = await list('/dav', '<D:propfind xmlns:D="DAV:"><D:propname/></D:propfind>', '0')
  expect(names).toContain('<D:prop><D:resourcetype/><D:displayname/></D:prop>')
  const all = await list(
    article,
    '<D:propfind xmlns:D="DAV:"><D:allprop/><D:include><D:x/></D:include></D:propfind>',
    '0',
  )
  expect(all).toContain('getlastmodified')
  for (const body of ['nonsense', '<propfind><prop/></propfind>', '<D:x xmlns:D="DAV:"/>'])
    expect((await ask('PROPFIND', '/dav', { Depth: '0' }, body)).status, body).toBe(400)
  const large = await ask('PROPFIND', '/dav', { Depth: '0' }, ' '.repeat(200_000))
  expect(large.status).toBe(413)

  // Every file of a folder repeats the question, so a small one could fill all the memory of the server.
  const question = (inside: string, space: string) =>
    `<propfind xmlns="DAV:" ${space}><prop>${inside}</prop></propfind>`
  const long = question('<x:a/><x:b/>', `xmlns:x="${'n'.repeat(4000)}"`)
  const deep = question(
    '<a>'.repeat(1500),
    Array.from({ length: 300 }, (_, index) => `xmlns:n${index}="x"`).join(' '),
  )
  for (const [body, status] of [
    [long, 400],
    [deep, 207],
  ] as const)
    expect((await ask('PROPFIND', '/dav', { Depth: '0' }, body)).status).toBe(status)
  const often = await list('/dav', question('<displayname/><x:a/>'.repeat(300), 'xmlns:x="x"'), '0')
  expect(often.match(/<D:displayname>|<a /g)).toHaveLength(2)
  // Names that every object in JavaScript knows are no prefixes.
  const odd = await list('/dav', question('<constructor:a/><__proto__:b/>', ''), '0')
  expect(odd).toContain('<a xmlns=""/><b xmlns=""/>')
})

it('sends a file whole, in parts, or not again', async () => {
  const { ask } = await open()
  const whole = await ask('GET', article)
  const content = await whole.text()
  const size = new TextEncoder().encode(content).length
  const etag = whole.headers.get('etag') ?? ''
  expect(Object.fromEntries(whole.headers)).toMatchObject({
    'content-type': 'text/markdown; charset=utf-8',
    'content-length': String(size),
    'cache-control': 'private, no-cache, no-transform',
    'last-modified': 'Wed, 23 Dec 2026 12:00:00 GMT',
    'x-content-type-options': 'nosniff',
  })
  const head = await ask('HEAD', article)
  expect([head.status, head.headers.get('content-length'), await head.text()]).toEqual([
    200,
    String(size),
    '',
  ])
  const same = await ask('GET', article, { 'If-None-Match': `"x", W/${etag}` })
  expect([same.status, await same.text()]).toEqual([304, ''])
  expect((await ask('GET', article, { 'If-None-Match': '"x"' })).status).toBe(200)

  const part = async (Range: string, more = {}) => {
    const answer = await ask('GET', article, { Range, ...more })
    return [answer.status, answer.headers.get('content-range'), await answer.text()]
  }
  const bytes = (from: number, to?: number) =>
    new TextDecoder().decode(new TextEncoder().encode(content).subarray(from, to))
  expect(await part('bytes=0-2')).toEqual([206, `bytes 0-2/${size}`, '---'])
  expect(await part('bytes=100-')).toEqual([206, `bytes 100-${size - 1}/${size}`, bytes(100)])
  expect(await part('bytes=-9')).toEqual([206, `bytes ${size - 9}-${size - 1}/${size}`, bytes(-9)])
  expect(await part(`bytes=3-${size * 2}`)).toEqual([206, `bytes 3-${size - 1}/${size}`, bytes(3)])
  expect(await part('bytes=0-0', { 'If-Range': etag })).toEqual([206, `bytes 0-0/${size}`, '-'])
  expect((await part('bytes=0-0', { 'If-Range': '"old"' }))[0]).toBe(200)
  for (const none of [`bytes=${size}-`, 'bytes=-0'])
    expect(await part(none)).toEqual([416, `bytes */${size}`, ''])
  for (const other of ['bytes=5-2', 'bytes=0-1,4-5', 'lines=1-2', 'bytes=-'])
    expect((await part(other))[0], other).toBe(200)
})

it('takes nothing, and explains itself in a browser', async () => {
  const { ask, list } = await open()
  for (const method of [
    'PUT',
    'DELETE',
    'POST',
    'PATCH',
    'MKCOL',
    'MOVE',
    'COPY',
    'PROPPATCH',
    'LOCK',
  ])
    expect((await ask(method, article)).status, method).toBe(403)
  expect(await list(article, undefined, '0')).toContain('.md</D:displayname>')
  expect(await (await ask('GET', '/dav/Feeds')).text()).toContain('file manager')
})

it('leads Windows to the drive, and knows the address that a proxy cut off', async () => {
  const { app, ask, hrefs } = await open('https://news.example/flugpost/')
  const windows = await app.request('/', {
    method: 'OPTIONS',
    headers: { 'User-Agent': 'DavClnt' },
  })
  expect([windows.status, windows.headers.get('location')]).toEqual([302, '/flugpost/dav/'])
  expect((await app.request('/', { method: 'OPTIONS' })).status).toBe(404)
  expect(await hrefs('/dav/Feeds')).toEqual([
    '/flugpost/dav/Feeds/',
    '/flugpost/dav/Feeds/Post%20%26%20Port/',
  ])
  expect((await ask('GET', article)).status).toBe(200)
  expect((await ask('GET', '/david')).status).toBe(404)

  // On Cloudflare, nobody checks this address.
  for (const url of ['news.example', 'news.example:8443', 'https://news.example:70000'])
    expect((await (await open(url)).hrefs('/dav'))[0], url).toBe('/dav/')
})
