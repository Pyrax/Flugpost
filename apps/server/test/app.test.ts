import { createECDH, randomBytes } from 'node:crypto'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { createServer } from 'node:http'
import type { AddressInfo } from 'node:net'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createEngine, type Db, type Host, httpOver } from '@flugpost/core'
import { migrate } from '@flugpost/core/schema'
import { openNodeDb } from '@flugpost/core/sqlite-node'
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
import { createApp } from '../src/app.ts'
import { visitorOf } from '../src/limit.ts'
import { createFetch, isPrivate } from '../src/network.ts'
import { programs } from '../src/programs.ts'
import { createPush } from '../src/push.ts'
import { restore } from '../src/restore.ts'

const open = async (
  setupCode?: string,
  now?: () => number,
  sendPush?: Host['sendPush'],
  db: Db = openNodeDb(':memory:'),
) => {
  const engine = await createEngine({
    now,
    db,
    http: async () => {
      throw new Error('No network in this test')
    },
    host: { kind: 'server', fetch, sendPush },
  })
  const app = createApp({ engine, setupCode, addressOf: () => '203.0.113.5' })
  const post = (path: string, body: unknown, headers: Record<string, string> = {}) =>
    app.request(path, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...headers },
      body: JSON.stringify(body),
    })
  const cookieOf = (response: Response) => ({
    Cookie: response.headers.get('set-cookie')?.split(';')[0] ?? '',
  })
  return { app, engine, post, cookieOf }
}

const password = 'correct horse battery'

it('says why it answers nothing, and when it goes on', async () => {
  let problem = ''
  const db = openNodeDb(':memory:')
  const all: Db['all'] = (sql, params) =>
    problem ? Promise.reject(new Error(problem)) : db.all(sql, params)
  const now = Date.UTC(2026, 11, 25, 23)
  const { app, post, cookieOf } = await open(undefined, () => now, undefined, { ...db, all })
  const cookie = cookieOf(await post('/api/setup', { name: 'Ada', password }))
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  const ask = async (said: string) => {
    problem = said
    const door = await app.request('/api/door', { headers: cookie })
    const list = await post('/api/call/feeds.list', {}, cookie)
    expect([door.status, door.headers.get('retry-after')]).toEqual([
      list.status,
      list.headers.get('retry-after'),
    ])
    const { stopped } = await door.json()
    expect((await list.json()).stopped).toEqual(stopped)
    return { status: door.status, retry: door.headers.get('retry-after'), stopped }
  }
  expect(await ask('Exceeded allowed rows read in Durable Objects free tier.')).toEqual({
    status: 503,
    retry: '3600',
    stopped: { kind: 'limit', until: Date.UTC(2026, 11, 26) },
  })
  expect((await ask('database or disk is full: SQLITE_FULL')).stopped).toEqual({ kind: 'full' })
  expect((await ask('database disk image is malformed')).stopped).toEqual({ kind: 'damaged' })
  expect(await ask('no such table: feeds')).toEqual({ status: 500, retry: null })
  log.mockRestore()
})

describe('the door of the server', () => {
  it('lets the first person in only with the code from the log, and only once', async () => {
    const { app, post, cookieOf } = await open('ABCD1234')
    expect(await (await app.request('/api/door')).json()).toEqual({
      fresh: true,
      needsCode: true,
      signedIn: false,
    })
    expect((await post('/api/setup', { name: 'Ada', password, code: 'nope' })).status).toBe(403)
    const first = await post('/api/setup', { name: 'Ada', password, code: 'abcd1234' })
    expect(first.status).toBe(200)
    expect(first.headers.get('set-cookie')).toMatch(/HttpOnly.*SameSite=Lax/)
    expect((await post('/api/setup', { name: 'Eve', password, code: 'ABCD1234' })).status).toBe(403)

    const other = await open()
    const both = ['Ada', 'Eve'].map((name) => other.post('/api/setup', { name, password }))
    expect((await Promise.all(both)).map(({ status }) => status).sort()).toEqual([200, 403])

    const me = await post('/api/call/accounts.me', {}, cookieOf(first))
    expect(await me.json()).toMatchObject({ name: 'Ada', role: 'owner', host: 'server' })
    expect((await post('/api/call/accounts.me', {})).status).toBe(401)
  })

  it('answers a window from before the folders on Home could be chosen', async () => {
    const { post, cookieOf } = await open()
    const cookie = cookieOf(await post('/api/setup', { name: 'Ada', password }))
    const sections = await post('/api/call/articles.sections', { limit: 8 }, cookie)
    expect([sections.status, await sections.json()]).toEqual([200, []])
    expect((await post('/api/call/articles.sections', {})).status).toBe(401)
  })

  it('calls browsers and systems by their own names, whatever else they say they are', async () => {
    const { post, cookieOf } = await open()
    const chrome = 'AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0'
    const phone = `Mozilla/5.0 (Linux; Android 15; Pixel 8) ${chrome} Mobile Safari/537.36`
    const laptop = `Mozilla/5.0 (Windows NT 10.0; Win64; x64) ${chrome} Safari/537.36 Edg/140.0`
    const owner = { name: 'Ada', password }
    const cookie = cookieOf(await post('/api/setup', owner, { 'User-Agent': phone }))
    await post('/api/login', owner, { 'User-Agent': laptop })
    const devices = await (await post('/api/call/accounts.devices', {}, cookie)).json()
    const names = devices.map(({ name }: { name: string }) => name).sort()
    expect(names).toEqual(['Chrome, Android', 'Edge, Windows'])
  })

  it('takes nothing from a window that is still open for someone who was signed in before', async () => {
    const { app, post, cookieOf } = await open()
    const cookie = cookieOf(await post('/api/setup', { name: 'Zoë', password }))
    const door = await app.request('/api/door', { headers: cookie })
    expect(await door.json()).toMatchObject({ signedIn: true, name: 'Zoë' })
    const ask = (name: string) =>
      post('/api/call/feeds.list', {}, { ...cookie, 'X-Flugpost-Person': encodeURIComponent(name) })
    expect((await ask('Zoë')).status).toBe(200)
    expect((await ask('Ben')).status).toBe(401)
  })

  it('keeps a browser signed in for as long as it is used', async () => {
    let time = Date.parse('2026-12-01T08:00:00Z')
    const { app, post, cookieOf } = await open(undefined, () => time)
    const cookie = cookieOf(await post('/api/setup', { name: 'Ada', password }))
    const visit = () => post('/api/call/feeds.list', {}, cookie)
    expect((await visit()).headers.get('set-cookie')).toBeNull()
    for (let month = 0; month < 6; month++) {
      time += 30 * 86_400_000
      const answer = await visit()
      expect(answer.status).toBe(200)
      // The browser forgets the cookie after its own time, so it gets it again.
      expect(cookieOf(answer)).toEqual(cookie)
      expect(answer.headers.get('set-cookie')).toMatch(/Max-Age=\d{7}/)
      // The web app asks this first at every start.
      expect(cookieOf(await app.request('/api/door', { headers: cookie }))).toEqual(cookie)
    }
    expect((await app.request('/api/door')).headers.get('set-cookie')).toBeNull()
  })

  it('lets people read while nothing can be stored', async () => {
    let time = Date.parse('2026-12-01T08:00:00Z')
    const { engine, post, cookieOf } = await open(undefined, () => time)
    const cookie = cookieOf(await post('/api/setup', { name: 'Ada', password }))
    await engine.system.db.run('PRAGMA query_only = ON')
    time += 7_200_000
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    expect((await post('/api/call/feeds.list', {}, cookie)).status).toBe(200)
    expect(log).toHaveBeenCalledOnce()
    log.mockRestore()
  })

  it('refuses requests from other websites', async () => {
    const { post, cookieOf } = await open()
    const cookie = cookieOf(await post('/api/setup', { name: 'Ada', password }))
    const from = (headers: object) => post('/api/call/feeds.list', {}, { ...cookie, ...headers })
    expect((await from({ 'Sec-Fetch-Site': 'same-origin' })).status).toBe(200)
    expect((await from({ 'Sec-Fetch-Site': 'cross-site' })).status).toBe(403)
    expect((await from({ Origin: 'https://evil.example', Host: 'news.example' })).status).toBe(403)

    const evil = { Origin: 'https://evil.example', Host: 'news.example' }
    for (const path of ['login', 'logout', 'invite', 'invited', 'setup'])
      expect((await post(`/api/${path}`, {}, evil)).status, path).toBe(403)
    expect((await post('/api/login', null)).status).toBe(403)
    // A key is not sent on its own as a cookie is, so scripts and apps may come from anywhere.
    const added = await post('/api/call/accounts.addDevice', { name: 'Script' }, cookie)
    const { key } = await added.json()
    const withKey = { ...evil, Authorization: `Bearer ${key}` }
    expect((await post('/api/call/feeds.list', {}, withKey)).status).toBe(200)
    // A phone signs itself up for messages, but may not manage anything.
    const phone = { endpoint: 'https://push.example/1', keys: { p256dh: 'p', auth: 'a' } }
    expect((await post('/api/call/push.add', phone, withKey)).status).toBe(200)
    expect((await post('/api/call/accounts.devices', {}, withKey)).status).toBe(403)

    // The password of a web server in front counts for nothing, so the cookie has to be right and come from here.
    const statusOf = async (headers: Record<string, string>) =>
      (await post('/api/call/feeds.list', {}, headers)).status
    const inFront = { Authorization: `Basic ${btoa('ada:secret')}` }
    expect(await statusOf({ ...cookie, ...inFront })).toBe(200)
    expect(await statusOf(inFront)).toBe(401)
    expect(await statusOf({ ...cookie, ...inFront, ...evil })).toBe(403)
    expect(await statusOf({ ...cookie, ...inFront, 'Sec-Fetch-Site': 'cross-site' })).toBe(403)
    expect(await statusOf({ ...cookie, Authorization: 'Bearer wrong' })).toBe(401)
  })

  it('slows down guessing', async () => {
    const { post } = await open()
    await post('/api/setup', { name: 'Ada', password })
    const tries = []
    for (let i = 0; i < 14; i++)
      tries.push((await post('/api/login', { name: 'Ada', password: `guess number ${i}` })).status)
    expect(tries[0]).toBe(403)
    expect(tries.at(-1)).toBe(429)
    // Someone else in the same office can still sign in.
    expect((await post('/api/login', { name: 'Ben', password: 'a wrong one' })).status).toBe(403)
    // Sixteen passwords take their time on purpose, on a busy computer more than the usual five seconds.
  }, 20_000)

  it('counts all addresses of one home as one visitor', () => {
    for (const address of ['2001:db8:1:2::1', '2001:db8:1:2:aaaa:bbbb:cccc:dddd'])
      expect(visitorOf(address)).toBe('2001:db8:1:2')
    expect(visitorOf('2001:db8::1')).toBe('2001:db8:0:0')
    expect(visitorOf('2001::2:3:4:5:6:7')).toBe('2001:0:2:3')
    // These have no such network of their own.
    for (const address of [
      '203.0.113.5',
      '::ffff:203.0.113.5',
      '::ffff:cb00:7105',
      '::1',
      'unknown',
    ])
      expect(visitorOf(address)).toBe(address)
  })

  it('turns an invitation into an account that manages nobody', async () => {
    const { post, cookieOf } = await open()
    const owner = cookieOf(await post('/api/setup', { name: 'Ada', password }))
    const { code } = await (await post('/api/call/accounts.invite', { name: 'Ben' }, owner)).json()
    // The invitation itself opens nothing.
    expect(
      (await post('/api/call/feeds.list', {}, { Authorization: `Bearer ${code}` })).status,
    ).toBe(401)
    expect(await (await post('/api/invited', { code })).json()).toEqual({
      name: 'Ben',
      isReset: false,
    })
    const joined = await post('/api/invite', { code, password })
    expect(joined.status).toBe(200)
    expect((await post('/api/invite', { code, password })).status).toBe(403)
    const ben = cookieOf(joined)
    expect((await post('/api/call/feeds.list', {}, ben)).status).toBe(200)
    expect((await post('/api/call/accounts.list', {}, ben)).status).toBe(403)
  })
})

it.each([
  ['phone', 'Phone'],
  ['desktop', 'Computer'],
] as const)('gives a %s a key of its own for a code, once', async (kind, name) => {
  const { app, post, cookieOf } = await open()
  const owner = cookieOf(await post('/api/setup', { name: 'Ada', password }))
  const { code } = await (await post('/api/call/accounts.pairPhone', {}, owner)).json()
  const bearer = (key: string) => ({ Authorization: `Bearer ${key}` })
  expect((await post('/api/call/feeds.list', {}, bearer(code))).status).toBe(401)

  const phone = await createEngine({
    db: openNodeDb(':memory:'),
    http: httpOver(async (url, init) => app.request(url, init)),
    host: { kind, fetch },
  })
  const connect = () =>
    phone
      .client()
      .call('sync.connect', { kind: 'server', url: 'https://news.example', token: code })
  await connect()
  await expect(connect()).rejects.toThrow('used already')
  const devices = await (await post('/api/call/accounts.devices', {}, owner)).json()
  expect(devices.map(({ kind }: { kind: string }) => kind).sort()).toEqual(['device', 'web'])
  expect(devices.map((device: { name: string }) => device.name)).toContain(name)
})

it('is found again soon after another device had its address, but not by a phone without a key', async () => {
  let [now, away] = [Date.now(), 0]
  const { app, post, cookieOf } = await open(undefined, () => now)
  const owner = cookieOf(await post('/api/setup', { name: 'Ada', password }))
  const { code } = await (await post('/api/call/accounts.pairPhone', {}, owner)).json()
  const keys: (string | null)[] = []
  const phone = await createEngine({
    db: openNodeDb(':memory:'),
    now: () => now,
    http: httpOver(async (url, init) => {
      keys.push(new Headers(init.headers).get('authorization'))
      const headers = { 'WWW-Authenticate': 'Basic realm="Printer"' }
      return away ? new Response('', { status: away, headers }) : app.request(url, init)
    }),
    host: { kind: 'phone', fetch },
  })
  const client = phone.client()
  await client.call('sync.connect', { kind: 'server', url: 'http://192.168.1.5', token: code })
  const wait = async (minutes: number) => {
    keys.length = 0
    for (let minute = 0; minute < minutes; minute++) {
      now += 60_000
      await phone.tick()
    }
    const { signedOut = false } = await client.call('sync.state', {})
    return { signedOut, tries: keys.filter(Boolean).length }
  }
  away = 401
  expect(await wait(60)).toEqual({ signedOut: true, tries: 1 })
  away = 0
  expect(await wait(5)).toMatchObject({ signedOut: false })

  const devices = await (await post('/api/call/accounts.devices', {}, owner)).json()
  const { id } = devices.find(({ kind }: { kind: string }) => kind === 'device')
  expect((await post('/api/call/accounts.removeDevice', { id }, owner)).status).toBe(200)
  expect(await wait(3 * 60)).toEqual({ signedOut: true, tries: 1 })
  away = 403
  expect(await wait(60)).toEqual({ signedOut: true, tries: 0 })
  away = 0
  expect(await wait(60)).toEqual({ signedOut: true, tries: 0 })
})

describe('keys and MCP', () => {
  it('hears that something changed, but not the words of a chat or a note', async () => {
    const { app, engine, post, cookieOf } = await open()
    const owner = cookieOf(await post('/api/setup', { name: 'Ada', password }))
    const { key } = await (
      await post('/api/call/accounts.addDevice', { name: 'Script' }, owner)
    ).json()
    const [{ id: userId } = { id: '' }] = await engine.system.db.all<{ id: string }>(
      "SELECT id FROM users WHERE name = 'Ada'",
    )
    const hear = async (headers: Record<string, string>) => {
      const reader = (await app.request('/api/events', { headers })).body?.getReader()
      const read = async () => new TextDecoder().decode((await reader?.read())?.value)
      await read()
      engine.system.emit({ type: 'chat', chatId: 'c', messageId: 'm', text: 'Secret', userId })
      const marks = { ids: ['mail-1'], note: true, noteText: 'Secret' }
      engine.system.emit({ type: 'changed', topics: ['articles'], userId, marks })
      return read()
    }
    expect(await hear(owner)).toContain('Secret')
    expect(await hear({ Authorization: `Bearer ${key}` })).toBe(
      'data: {"type":"changed","topics":["articles"]}\n\n',
    )
  })

  it('lists commands as tools and runs them, but never manages accounts', async () => {
    const { post, cookieOf } = await open()
    const owner = cookieOf(await post('/api/setup', { name: 'Ada', password }))
    const { key } = await (
      await post('/api/call/accounts.addDevice', { name: 'Script' }, owner)
    ).json()
    const auth = { Authorization: `Bearer ${key}` }
    expect((await post('/api/call/accounts.list', {}, auth)).status).toBe(403)
    expect((await post('/api/call/accounts.addDevice', { name: 'More' }, auth)).status).toBe(403)

    const ask = async (method: string, params?: object) =>
      (await post('/mcp', { jsonrpc: '2.0', id: 1, method, params }, auth)).json()
    expect((await ask('initialize', { protocolVersion: '2025-06-18' })).result).toMatchObject({
      protocolVersion: '2025-06-18',
    })
    const { tools } = (await ask('tools/list')).result
    const names = tools.map(({ name }: { name: string }) => name)
    expect(names).toContain('articles_list')
    expect(names.some((name: string) => name.startsWith('accounts'))).toBe(false)
    // So that programs ask a person first, like the assistant of the app does.
    const hintsOf = (wanted: string) =>
      tools.find(({ name }: { name: string }) => name === wanted).annotations
    for (const change of ['folders_add', 'feeds_move', 'feeds_add', 'settings_update'])
      expect(hintsOf(change)).toMatchObject({ readOnlyHint: false, destructiveHint: true })
    expect(hintsOf('feeds_list')).toMatchObject({ readOnlyHint: true, destructiveHint: false })
    const { result } = await ask('tools/call', { name: 'folders_add', arguments: { name: 'Tech' } })
    expect(result.isError).toBeUndefined()
    const list = await (await post('/api/call/feeds.list', {}, auth)).json()
    expect(list.folders[0].name).toBe('Tech')
    // What would do nothing is no success. Scripts may go on sending it.
    const { id } = list.folders[0]
    for (const [wrong, reason] of [
      [{ id, title: 'News' }, 'no field title'],
      [{ id: 'Tech', name: 'News' }, 'None of the folders has the id Tech'],
      [{ id, name: 'Tech' }, 'would change nothing'],
    ] as const) {
      const { result } = await ask('tools/call', { name: 'folders_update', arguments: wrong })
      expect([result.isError, result.content[0].text]).toEqual([
        true,
        expect.stringContaining(reason),
      ])
      expect((await post('/api/call/folders.update', wrong, auth)).status).toBe(200)
    }
    expect((await ask('tools/call', { name: 'accounts_list' })).error.code).toBe(-32602)

    // Older clients ask for several things at once, and what has no id is only told.
    const ping = { jsonrpc: '2.0', id: 1, method: 'ping' }
    const several = await post('/mcp', [ping, { method: 'notifications/initialized' }, null], auth)
    expect(await several.json()).toMatchObject([{ id: 1, result: {} }, { error: { code: -32600 } }])
    expect((await post('/mcp', [], auth)).status).toBe(202)
    expect((await post('/mcp', null, auth)).status).toBe(200)
  })
})

describe('addresses on the own network', () => {
  it('knows private addresses in every spelling', () => {
    for (const address of [
      '127.0.0.1',
      '10.1.2.3',
      '192.168.1.1',
      '169.254.169.254',
      '100.100.1.1',
      '::1',
      'fd00::1',
      'fe80::1',
      '::ffff:127.0.0.1',
      '::ffff:7f00:1',
    ])
      expect(isPrivate(address), address).toBe(true)
    for (const address of ['93.184.216.34', '2606:2800:220:1::1'])
      expect(isPrivate(address), address).toBe(false)
  })

  let port = 0
  const server = createServer((request, response) => {
    if (request.url === '/moved') response.writeHead(301, { Location: '/new' }).end()
    else response.end(`hello ${request.headers.authorization ?? 'nobody'}`)
  })
  beforeAll(async () => {
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done))
    port = (server.address() as AddressInfo).port
  })
  afterAll(() => {
    server.close()
  })

  it('blocks them, by number and by name, unless the administrator allows them', async () => {
    const strict = httpOver(createFetch(false))
    await expect(strict(`http://127.0.0.1:${port}/`)).rejects.toThrow('own network')
    await expect(strict(`http://localhost:${port}/`)).rejects.toThrow('own network')
    await expect(strict(`http://[::ffff:127.0.0.1]:${port}/`)).rejects.toThrow('own network')
    await expect(strict('file:///etc/passwd')).rejects.toThrow('web addresses')
    await expect(
      httpOver(createFetch(['localhost:1']))(`http://localhost:${port}/`),
    ).rejects.toThrow('own network')
    const named = httpOver(createFetch([`localhost:${port}`]))
    expect((await named(`http://localhost:${port}/`)).ok).toBe(true)
    await expect(named(`http://127.0.0.1:${port}/`)).rejects.toThrow('own network')
    const answer = await httpOver(createFetch(true))(`http://localhost:${port}/moved`)
    expect(answer).toMatchObject({ ok: true, text: 'hello nobody' })
    expect(answer.movedTo).toMatch(/\/new$/)
  })
})

it('tells nothing more to a browser that signed out', async () => {
  const { app, post, cookieOf } = await open()
  const cookie = cookieOf(await post('/api/setup', { name: 'Ada', password }))
  const stream = await app.request('/api/events', { headers: cookie })
  const reader = stream.body?.getReader()
  const read = async () => new TextDecoder().decode((await reader?.read())?.value)
  await read()
  await post('/api/call/settings.update', { theme: 'station' }, cookie)
  expect(await read()).toContain('settings')
  const other = cookieOf(await post('/api/login', { name: 'Ada', password }))
  await post('/api/logout', {}, cookie)
  // It looks once a second whether the person is still signed in.
  await new Promise((done) => setTimeout(done, 1100))
  await post('/api/call/settings.update', { theme: 'archive' }, other)
  expect((await reader?.read())?.done).toBe(true)
})

it('restores a backup, and keeps the old database when the file is none', async () => {
  const folder = await mkdtemp(join(tmpdir(), 'flugpost-'))
  const [file, backup] = [join(folder, 'flugpost.db'), join(folder, 'backup.db')]
  const names = async (path: string, add?: string) => {
    const db = openNodeDb(path)
    const engine = await createEngine({
      db,
      http: async () => {
        throw new Error('No network in this test')
      },
      host: { kind: 'server', fetch },
    })
    const client = engine.client()
    if (add) await client.call('folders.add', { name: add })
    const { folders } = await client.call('feeds.list', {})
    await db.run('VACUUM')
    await db.run('PRAGMA wal_checkpoint(TRUNCATE)')
    return folders.map(({ name }) => name)
  }
  await names(backup, 'From the backup')
  await names(file, 'Newer')
  await writeFile(join(folder, 'letter.txt'), 'Dear Ada')
  await expect(restore(join(folder, 'letter.txt'), file)).rejects.toThrow('no backup')
  expect(await names(file)).toEqual(['Newer'])
  await restore(backup, file)
  expect(await names(file)).toEqual(['From the backup'])
})

it('keeps two devices of one person in step', async () => {
  const feed =
    '<rss version="2.0"><channel><title>Alpha</title><item><title>One</title><guid>1</guid></item></channel></rss>'
  const { app, post, cookieOf } = await open()
  const owner = cookieOf(await post('/api/setup', { name: 'Ada', password }))
  const http = httpOver(async (url, init) =>
    url.startsWith('https://news.example/')
      ? app.request(url, init)
      : new Response(feed, { headers: { 'Content-Type': 'application/rss+xml' } }),
  )
  const device = async (name: string) => {
    const engine = await createEngine({
      db: openNodeDb(':memory:'),
      http,
      host: { kind: 'desktop', fetch },
    })
    const { key } = await (await post('/api/call/accounts.addDevice', { name }, owner)).json()
    const client = engine.client()
    const connect = () =>
      client.call('sync.connect', { kind: 'server', url: 'https://news.example', token: key })
    const lock = async () =>
      (
        await post('/api/call/sync.lock', { device: name }, { Authorization: `Bearer ${key}` })
      ).json()
    return { client, connect, lock }
  }
  const laptop = await device('Laptop')
  const phone = await device('Phone')
  await laptop.client.call('feeds.add', { url: 'https://alpha.example/feed' })
  await laptop.connect()
  await phone.connect()
  await phone.client.call('feeds.refresh', {})
  const [article] = (await phone.client.call('articles.list', {})).articles
  const id = article?.id ?? ''
  await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
  await phone.client.call('sync.now', {})
  await laptop.client.call('sync.now', {})
  expect(await laptop.client.call('articles.get', { id })).toMatchObject({ bookmarked: true })
  // Only the AI of one of them works by itself at a time.
  expect([await laptop.lock(), await phone.lock()]).toEqual([{ isMine: true }, { isMine: false }])
  await expect(
    phone.client.call('sync.connect', {
      kind: 'server',
      url: 'https://news.example',
      token: 'not the right key',
    }),
  ).rejects.toThrow()
})

it('sends a notification again when the push service had trouble', async () => {
  let time = Date.parse('2026-12-01T12:00:00Z')
  const db = openNodeDb(':memory:')
  await migrate(db)
  let trouble = 503
  const arrived: string[] = []
  const push = await createPush(db, async (url) => {
    const status = url.endsWith('/old') ? 410 : trouble
    if (status === 201) arrived.push(url)
    return new Response(null, { status })
  })
  const engine = await createEngine({
    now: () => time,
    db,
    http: async () => {
      throw new Error('No network in this test')
    },
    host: { kind: 'server', fetch, sendPush: push.send },
  })
  const client = engine.client()
  const browser = createECDH('prime256v1')
  const keys = {
    p256dh: browser.generateKeys('base64url'),
    auth: randomBytes(16).toString('base64url'),
  }
  for (const name of ['old', 'phone'])
    await client.call('push.add', { endpoint: `https://push.example/${name}`, keys })
  await client.call('settings.update', { notifications: { channels: ['push'] } })
  await client.call('feeds.import', {
    opml: '<opml><body><outline xmlUrl="https://alpha.example/feed"/></body></opml>',
  })
  await db.run(
    "INSERT INTO notices (id, user_id, kind, title, body, status, created_at) VALUES ('1', 'local', 'alert', 'Volcano', '', 'new', ?)",
    [time],
  )
  await engine.tick()
  expect(arrived).toEqual([])
  trouble = 201
  for (let i = 0; i < 5; i++) {
    time += 60_000
    await engine.tick()
  }
  expect(arrived).toEqual(['https://push.example/phone'])
})

it('shows no more titles in a browser that was signed out', async () => {
  let time = Date.parse('2026-12-01T12:00:00Z')
  const arrived: string[] = []
  const { engine, post, cookieOf } = await open(
    undefined,
    () => time,
    async ({ endpoint }) => {
      arrived.push(endpoint)
      return true
    },
  )
  const signIn = async () => cookieOf(await post('/api/login', { name: 'Ada', password }))
  const call = async (cookie: { Cookie: string }, name: string, input: object) => {
    const response = await post(`/api/call/${name}`, input, cookie)
    expect(response.status).toBe(200)
    return response.json()
  }
  const signUp = (cookie: { Cookie: string }, name: string) =>
    call(cookie, 'push.add', {
      endpoint: `https://push.example/${name}`,
      keys: { p256dh: name, auth: name },
    })
  const reached = async () => {
    time += 60_000
    arrived.length = 0
    await engine.system.db.run(
      `INSERT INTO notices (id, user_id, kind, title, body, status, created_at)
        SELECT ?, id, 'alert', 'Volcano', '', 'new', ? FROM users WHERE name = 'Ada'`,
      [String(time), time],
    )
    await engine.tick()
    return arrived.map((endpoint) => new URL(endpoint).pathname.slice(1)).sort()
  }

  const here = cookieOf(await post('/api/setup', { name: 'Ada', password }))
  await call(here, 'settings.update', { notifications: { channels: ['push'] } })
  await call(here, 'feeds.import', {
    opml: '<opml><body><outline xmlUrl="https://alpha.example/feed"/></body></opml>',
  })
  await signUp(here, 'here')
  const there = await signIn()
  await signUp(there, 'there')
  expect(await reached()).toEqual(['here', 'there'])

  const devices = (await call(here, 'accounts.devices', {})) as { id: string; isHere: boolean }[]
  const other = devices.find(({ isHere }) => !isHere)?.id
  await call(here, 'accounts.removeDevice', { id: other })
  expect(await reached()).toEqual(['here'])

  // A browser keeps its address, and brings it again after the next sign-in.
  await signUp(await signIn(), 'there')
  expect(await reached()).toEqual(['here', 'there'])
  // Those from before the session was kept with them could be anybody's.
  await engine.system.db.run(
    `UPDATE settings SET value = replace(value, '"session"', '"other"') WHERE key = 'secret:push'`,
  )
  expect(await reached()).toEqual(['here', 'there'])
  await call(here, 'accounts.changePassword', { current: password, next: `${password} 2` })
  expect(await reached()).toEqual([])
})

describe('programs of the administrator', () => {
  it('get no secrets, and tell why they failed', async () => {
    const run = programs(['sh', 'nowhere'])
    const script = (text: string, input = '') => run('sh', ['-c', text], input)
    process.env.FLUGPOST_SETUP_CODE = 'ABCD1234'
    expect(await script('cat; echo "$FLUGPOST_SETUP_CODE$OPENCODE_PERMISSION"', 'Hi ')).toBe(
      'Hi {"*":"deny"}\n',
    )
    delete process.env.FLUGPOST_SETUP_CODE
    await expect(run('ls', [], '')).rejects.toThrow('does not run ls')
    await expect(run('nowhere', [], '')).rejects.toThrow('nowhere is not installed on this server')
    // One that stops before it has read a long text must not take the server with it.
    const text = 'x'.repeat(300_000)
    await expect(
      script('echo "Codex v1" >&2; echo "ERROR: No credit" >&2; exit 1', text),
    ).rejects.toThrow(/^ERROR: No credit$/)
    const answer = '{"is_error":true,"result":"Log in"}'
    expect(await script(`echo '${answer}'; exit 1`)).toBe(`${answer}\n`)
  })
})
