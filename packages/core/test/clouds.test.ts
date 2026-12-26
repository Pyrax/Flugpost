import { createHash } from 'node:crypto'
import { expect, test } from 'vitest'
import { registrationsFrom } from '../src/clouds/registrations.ts'
import { type CloudKind, cloudKinds } from '../src/clouds/types.ts'
import { httpOver } from '../src/http.ts'
import type { Host } from '../src/index.ts'
import { sha256 } from '../src/sha256.ts'
import {
  createClouds,
  createDropbox,
  createGoogle,
  createWebdav,
  type Service,
} from './services.ts'
import { rss, setup, sharedFiles } from './setup.ts'

const feed = 'https://alpha.example/feed'
const pages = () => ({
  [feed]: rss('Alpha', [{ title: 'One', text: '<p>First text</p>' }, { title: 'Two' }]),
})
const clouds: Host['clouds'] = {
  drive: { id: 'google-id', secret: 'google-secret' },
  dropbox: { id: 'dropbox-id' },
  onedrive: { id: 'microsoft-id' },
}

const device = (service: Service, host: Partial<Host> = {}) =>
  setup(pages(), { kind: 'phone', clouds, ...host }, service.http)
type Device = Awaited<ReturnType<typeof device>>

/** Everything a person does to connect. */
async function connect({ client }: Device, service: Service, kind: CloudKind) {
  const { code, url } = await client.call('sync.startCloud', { kind })
  const { open, code: shown } = service as ReturnType<typeof createDropbox>
  if (code) service.person = 'agrees'
  else open(url)
  expect(
    await client.call('sync.finishCloud', { kind, code: code ? undefined : ` ${shown} ` }),
  ).toEqual({ state: 'done' })
  return client.call('sync.now', {})
}

/** What one device did reaches the other, in both directions. */
async function expectSame(laptop: Device, phone: Device) {
  await phone.engine.tick()
  const id = (await phone.client.call('articles.list', {})).articles.find(
    ({ title }) => title === 'One',
  )?.id as string
  phone.pass(1)
  await phone.client.call('articles.mark', { ids: [id], read: true, bookmarked: true })
  await phone.client.call('articles.note', { id, text: 'Remember this' })
  laptop.pass(2)
  await laptop.client.call('settings.update', { theme: 'station' })
  await phone.client.call('sync.now', {})
  await laptop.client.call('sync.now', {})
  await phone.client.call('sync.now', {})
  expect(await laptop.client.call('articles.get', { id })).toMatchObject({
    read: true,
    bookmarked: true,
    noteText: 'Remember this',
  })
  expect((await phone.client.call('settings.get', {})).theme).toBe('station')
}

test.each(cloudKinds)('two devices meet in the cloud: %s', async (kind) => {
  const service = createClouds[kind]()
  const [laptop, phone] = [await device(service), await device(service)]
  await laptop.client.call('feeds.add', { url: feed })
  for (const one of [laptop, phone])
    expect(await connect(one, service, kind)).toMatchObject({ kind, error: undefined })
  expect(service.files.size).toBe(2)
  await expectSame(laptop, phone)

  // Whoever has nothing new sends nothing, and what is known already is not fetched again.
  await laptop.client.call('sync.now', {})
  service.log.length = 0
  const told: string[] = []
  phone.engine.subscribe((event) => event.type === 'changed' && told.push(...event.topics))
  await phone.client.call('sync.now', {})
  await laptop.client.call('sync.now', {})
  await phone.client.call('sync.now', {})
  // Settings would load again whatever is open.
  expect(told).toEqual(['connections', 'connections'])
  expect(service.log.filter((line) => !/list_folder|children|v3\/files$/.test(line))).toEqual([])
  // The open list of a folder has to hear that a feed left it.
  const [{ id } = { id: '' }] = (await laptop.client.call('feeds.list', {})).feeds
  await laptop.client.call('feeds.move', { ids: [id], folder: 'Elsewhere' })
  for (const { client } of [laptop, phone]) await client.call('sync.now', {})
  expect(told).toContain('lists')

  // Tokens end after an hour, and sooner when the provider wants it.
  for (let round = 0; round < 3; round++) {
    for (const { pass, client } of [laptop, phone]) {
      pass(70)
      if (round === 1) service.expire()
      expect(await client.call('sync.now', {})).toMatchObject({ kind, error: undefined })
    }
  }
  expect(JSON.stringify(await phone.client.call('data.export', {}))).not.toMatch(/refresh-|access-/)
})

test.each(cloudKinds)('asks to sign in again when the permission is gone: %s', async (kind) => {
  const service = createClouds[kind]()
  const phone = await device(service)
  await connect(phone, service, kind)
  service.revoke()
  const state = await phone.client.call('sync.now', {})
  expect(state).toMatchObject({ kind, signedOut: true })
  expect(state.error).toMatch(/sign in again/)

  // On its own, it only tries once a day until the person did it.
  service.log.length = 0
  await phone.client.call('feeds.add', { url: feed })
  phone.pass(23 * 60)
  await phone.engine.tick()
  expect(service.log).toEqual([])
  phone.pass(2 * 60)
  await phone.engine.tick()
  expect(service.log.length).toBeGreaterThan(0)
  await connect(phone, service, kind)
  expect(await phone.client.call('sync.state', {})).toMatchObject({ kind, error: undefined })
  expect([...service.files.values()][0]?.text).toContain(feed)
})

test.each(cloudKinds)('writes its file again when someone deleted it: %s', async (kind) => {
  const service = createClouds[kind]()
  const phone = await device(service)
  await connect(phone, service, kind)
  service.files.clear()
  await phone.client.call('sync.now', {})
  expect(service.files.size).toBe(1)
})

test('waits for the person, more slowly when Google wants it, and through a break in the connection', async () => {
  const google = createGoogle()
  const { client } = await device(google)
  expect(await client.call('sync.startCloud', { kind: 'drive' })).toEqual({
    code: 'GQVQ-JKEC',
    url: 'https://www.google.com/device',
    interval: 5,
  })
  const ask = () => client.call('sync.finishCloud', { kind: 'drive' })
  expect(await ask()).toEqual({ state: 'waiting' })
  expect(await ask()).toEqual({ state: 'slower' })
  google.isOffline = true
  expect(await ask()).toEqual({ state: 'waiting' })
  google.isOffline = false
  google.person = 'refuses'
  await expect(ask()).rejects.toThrow('You said no')
  expect((await client.call('sync.state', {})).kind).toBeUndefined()
  await expect(ask()).rejects.toThrow('too old')
})

test.each([true, false])(
  'finishes a sign-in whose screen was closed, with a feed: %s',
  async (hasFeed) => {
    const google = createGoogle()
    const phone = await device(google)
    if (hasFeed) await phone.client.call('feeds.add', { url: feed })
    await phone.client.call('sync.startCloud', { kind: 'drive' })
    await phone.engine.tick()
    // The screen, and not the work in the background, tells about a no.
    google.person = 'refuses'
    await phone.engine.tick()
    await expect(phone.client.call('sync.finishCloud', { kind: 'drive' })).rejects.toThrow(
      'You said no',
    )

    google.person = 'waits'
    await phone.client.call('sync.startCloud', { kind: 'drive' })
    google.person = 'agrees'
    phone.pass(1)
    await phone.engine.tick()
    expect(await phone.client.call('sync.state', {})).toMatchObject({
      kind: 'drive',
      error: undefined,
    })
    expect(google.files.size).toBe(1)
    // The screen that is still open hears of it.
    expect(await phone.client.call('sync.finishCloud', { kind: 'drive' })).toEqual({
      state: 'done',
    })
  },
)

test('a wrong code from Dropbox can be corrected', async () => {
  const dropbox = createDropbox()
  const { client } = await device(dropbox)
  const { code, url } = await client.call('sync.startCloud', { kind: 'dropbox' })
  expect(code).toBeUndefined()
  dropbox.open(url)
  const finish = (code: string) => client.call('sync.finishCloud', { kind: 'dropbox', code })
  await expect(finish('the-c')).rejects.toThrow('Copy the whole code')
  await expect(finish(' ')).rejects.toThrow('Enter the code')
  expect(await finish('the-code')).toEqual({ state: 'done' })
})

test('says what is wrong with a storage, and goes on later', async () => {
  const google = createGoogle()
  const phone = await device(google)
  await connect(phone, google, 'drive')
  const errorWith = async (status: number, json: unknown) => {
    google.trouble = { status, text: JSON.stringify(json) }
    return (await phone.client.call('sync.now', {})).error
  }
  expect(await errorWith(403, { error: { errors: [{ reason: 'storageQuotaExceeded' }] } })).toBe(
    'Google Drive is full. Make some room there.',
  )
  expect((await phone.client.call('sync.state', {})).isFull).toBe(true)
  expect(
    await errorWith(403, {
      error: { message: 'Google Drive API has not been used in project 1.' },
    }),
  ).toContain('Google Drive API has not been used in project 1.')
  expect(await errorWith(503, {})).toContain('tries again later')
  google.trouble = undefined
  google.isOffline = true
  expect(await phone.client.call('sync.now', {})).toMatchObject({
    error: 'Google Drive could not be reached.',
    signedOut: undefined,
    isFull: undefined,
  })
  google.isOffline = false
  expect((await phone.client.call('sync.now', {})).error).toBeUndefined()
})

test('stops at once, also while a round is waiting for the storage', async () => {
  const google = createGoogle()
  const [laptop, phone] = [await device(google), await device(google)]
  for (const one of [laptop, phone]) await connect(one, google, 'drive')
  await laptop.client.call('feeds.add', { url: feed })
  await laptop.client.call('sync.now', {})
  await phone.client.call('settings.update', { theme: 'station' })
  phone.pass(70)
  const before = JSON.stringify([...google.files])
  let goOn = () => {}
  google.pause = new Promise((resolve) => {
    goOn = resolve
  })
  google.log.length = 0
  const round = phone.client.call('sync.now', {})
  await expect.poll(() => google.log.length).toBeGreaterThan(0)
  await phone.client.call('sync.disconnect', {})
  expect((await phone.client.call('sync.state', {})).kind).toBeUndefined()
  goOn()
  expect((await round).kind).toBeUndefined()
  expect((await phone.client.call('feeds.list', {})).feeds).toEqual([])
  expect(JSON.stringify([...google.files])).toBe(before)
})

test('goes on with a sign-in after the app was closed', async () => {
  for (const kind of cloudKinds) {
    const service = createClouds[kind]()
    const { client, pass } = await device(service)
    const first = await client.call('sync.startCloud', { kind })
    pass(5)
    const requests = service.log.length
    expect(await client.call('sync.startCloud', { kind })).toEqual(first)
    expect(service.log.length).toBe(requests)
    pass(2 * 60)
    await client.call('sync.startCloud', { kind })
    expect(service.log.length).toBe(kind === 'dropbox' ? 0 : requests + 1)
  }
})

test('knows which storages are in this build', async () => {
  const { client } = await setup({}, { clouds: registrationsFrom({ DROPBOX_CLIENT_ID: ' key\n' }) })
  expect((await client.call('sync.state', {})).can).toMatchObject({
    drive: false,
    dropbox: true,
    onedrive: false,
  })
  await expect(client.call('sync.startCloud', { kind: 'drive' })).rejects.toThrow(
    'built without Google Drive',
  )
  // One half is not enough, and an empty secret of a workflow is none.
  expect(registrationsFrom({ GOOGLE_CLIENT_ID: 'a', GOOGLE_CLIENT_SECRET: '' })).toEqual({})
})

test.each(['d', 'D'])('two devices meet in a WebDAV storage that writes <%s:…>', async (prefix) => {
  const storage = createWebdav(prefix)
  const place = { kind: 'webdav', user: 'ada', password: 'app password' } as const
  const [laptop, phone] = [await device(storage), await device(storage)]
  await laptop.client.call('feeds.add', { url: feed })
  for (const { client } of [laptop, phone])
    await client.call('sync.connect', { ...place, url: 'https://cloud.example/dav/' })
  expect(storage.files.size).toBe(2)
  await expectSame(laptop, phone)
  await laptop.client.call('sync.now', {})
  storage.log.length = 0
  for (const { client } of [phone, laptop, phone]) await client.call('sync.now', {})
  expect(new Set(storage.log)).toEqual(new Set(['PROPFIND https://cloud.example/dav/']))
})

test('also takes the one file that Flugpost used to write into a WebDAV storage', async () => {
  const storage = createWebdav()
  const old = await device(storage)
  await old.client.call('settings.update', { theme: 'station' })
  const text = JSON.stringify(await old.client.call('data.export', {}))
  storage.files.set('flugpost.json', { id: 'old', text, version: 1 })
  // Of another program, and one that another device has not finished yet.
  storage.files.set('flugpost-notes.txt', { id: 'notes', text: 'Milk', version: 1 })
  storage.files.set('flugpost-abc.json', { id: 'abc', text: text.slice(0, 90), version: 1 })
  const { client, pass } = await device(storage)
  pass(1)
  await client.call('sync.connect', {
    kind: 'webdav',
    user: 'ada',
    password: 'app password',
    url: 'https://cloud.example/dav',
  })
  expect((await client.call('settings.get', {})).theme).toBe('station')
  storage.files.set('flugpost-abc.json', { id: 'abc', text, version: 1 })
  storage.log.length = 0
  await client.call('sync.now', {})
  expect(storage.log).toContain('GET https://cloud.example/dav/flugpost-abc.json')
  expect(storage.log).not.toContain('GET https://cloud.example/dav/flugpost.json')
})

test('says what is wrong with a WebDAV address', async () => {
  const storage = createWebdav()
  const { client } = await device(storage)
  // The keyboard of a phone adds the space, and some pages a sign that nobody sees.
  const connect = (url: string, password = 'app password\u200b ') =>
    client.call('sync.connect', { kind: 'webdav', user: 'ada ', password, url })
  await expect(connect('https://cloud.example')).rejects.toThrow('no WebDAV storage')
  await expect(connect('https://cloud.example/files')).rejects.toThrow('does not exist')
  await expect(connect('https://cloud.example/dav', 'wrong')).rejects.toThrow('password')
  expect((await client.call('sync.state', {})).kind).toBeUndefined()
  expect((await connect('https://cloud.example/dav')).kind).toBe('webdav')

  // Neither has to do with the password, so the next round tries again.
  await client.call('feeds.add', { url: feed })
  storage.trouble = { status: 403, text: '', method: 'PUT' }
  expect(await client.call('sync.now', {})).toMatchObject({
    error: expect.stringContaining('may not write'),
    signedOut: undefined,
  })
  storage.trouble = { status: 429, text: '' }
  expect((await client.call('sync.now', {})).error).toContain('no more requests for now')
  storage.trouble = undefined
  expect((await client.call('sync.now', {})).error).toBeUndefined()
})

test('never sends a password where the address only leads somewhere else', async () => {
  const storage = createWebdav()
  const seen: string[] = []
  // As a website that sends everyone on, and an http that leaves out the password on the way to another host.
  const web = httpOver(async (url, init) => {
    const { protocol, host, pathname } = new URL(url)
    const headers = Object.fromEntries(new Headers(init.headers))
    seen.push(
      `${init.method} ${protocol}//${host}${headers.authorization ? ' with the password' : ''}`,
    )
    if (protocol === 'http:' || host !== 'cloud.example')
      return new Response(null, {
        status: host.startsWith('www.') ? 308 : 301,
        headers: {
          Location: `https://${/example.com$/.test(host) ? 'cloud.example' : host}${pathname}`,
        },
      })
    const answer = await storage.http(url, {
      ...(init as object),
      headers: { Authorization: headers.authorization ?? '', Depth: headers.depth ?? '' },
    })
    return new Response(answer?.text, { status: answer?.status })
  })
  const { client } = await setup({}, { kind: 'phone' }, web)
  const connect = (url: string) =>
    client.call('sync.connect', { kind: 'webdav', user: 'ada', password: 'app password', url })
  expect(await connect('http://cloud.example/dav')).toMatchObject({
    url: 'https://cloud.example/dav',
  })
  await client.call('sync.now', {})
  expect(seen).toContain('PROPFIND https://cloud.example with the password')
  for (const host of ['example.com', 'www.example.com', 'www.xn--mller-kva.example.com'])
    for (const protocol of ['https', 'http'])
      await expect(connect(`${protocol}://${host}/dav`)).rejects.toThrow(
        `${host} leads to another address: https://cloud.example. Enter that one.`,
      )
  expect(seen.filter((line) => / http:.* with the password/.test(line))).toEqual([])
})

test('a new password is enough, and a wrong one changes nothing', async () => {
  const storage = createWebdav()
  const { client } = await device(storage)
  const url = 'https://cloud.example/dav'
  const connect = (password: string) =>
    client.call('sync.connect', { kind: 'webdav', user: 'ada', password, url })
  await connect('app password')
  storage.password = 'another one'
  const signedOut = { kind: 'webdav', signedOut: true, url, user: 'ada' }
  expect(await client.call('sync.now', {})).toMatchObject(signedOut)
  await expect(connect('wrong')).rejects.toThrow('did not accept')
  expect(await client.call('sync.state', {})).toMatchObject(signedOut)
  expect(JSON.stringify(await client.call('sync.state', {}))).not.toContain('app password')
  await connect('another one')
  expect(await client.call('sync.state', {})).toMatchObject({ error: undefined })
})

/** A phone whose storage has an address at home, where something else may answer in another network. */
async function away() {
  const storage = createWebdav()
  const home = 'http://192.168.1.5/dav'
  const feed = 'http://alpha.example/feed'
  /** Who got the password. */
  let got: string[] = []
  let looks = 0
  let isTired = false
  const world = {
    /** What answers in place of the storage, or of all addresses that fit. */
    stranger: undefined as Stranger | undefined,
    isOffline: false,
    /** The storage at home is still there without the internet. */
    isInternetGone: false,
    /** The storage has no time for the next request after one with a password. */
    isBusyAfter: false,
  }
  const { client, engine, pass } = await setup(
    { [feed]: rss('Alpha', [{ title: 'One' }]) },
    { kind: 'phone' },
    (url, options) => {
      const isHome = url.startsWith(home)
      if (world.isOffline || (world.isInternetGone && !isHome))
        return Promise.reject(new TypeError('fetch failed'))
      const { stranger } = world
      const { places = /192/, status = 0, realm, unasked = status } = stranger ?? {}
      const hasPassword = Boolean(options?.headers?.Authorization)
      if (stranger?.since && stranger.since === options?.method) stranger.since = undefined
      const isStranger = status && places.test(url) && !stranger?.since
      const isBusy = isTired && !hasPassword
      if (isHome) isTired = world.isBusyAfter && hasPassword
      if (isHome && hasPassword) got.push(isStranger ? 'stranger' : 'storage')
      if (isHome && !hasPassword) looks++
      if (isStranger || (isHome && isBusy))
        return Promise.resolve({
          ok: false,
          status: isBusy ? 429 : hasPassword ? status : unasked,
          url,
          text: '<html><title>No</title></html>',
          headers: new Headers(realm ? { 'WWW-Authenticate': `Basic realm="${realm}"` } : {}),
        })
      if (!isHome) return undefined
      const answer = storage.http(url.replace(home, 'https://cloud.example/dav'), options)
      return answer?.then((response) => ({ ...response, url }))
    },
  )
  await client.call('feeds.add', { url: feed })
  await client.call('sync.connect', {
    kind: 'webdav',
    user: 'ada',
    password: 'app password',
    url: home,
  })
  /** The app stays open for so long. Returns who got the password meanwhile. */
  const wait = async (minutes: number) => {
    got = []
    looks = 0
    for (let minute = 0; minute < minutes; minute++) {
      pass(1)
      await engine.tick()
    }
    return got
  }
  const state = () => client.call('sync.state', {})
  return { storage, world, client, engine, pass, wait, state, looks: () => looks, got: () => got }
}
interface Stranger {
  status: number
  realm?: string
  places?: RegExp
  /** What it answers to someone without a password. */
  unasked?: number
  /** The first request that it answers. The device changes the network there. */
  since?: string
}

const printer: Stranger = { status: 401, realm: 'Printer' }

test.each<{ name: string; stranger: Stranger }>([
  { name: 'another device', stranger: printer },
  { name: 'a firewall', stranger: { status: 403 } },
  { name: 'a network that refuses everything', stranger: { status: 403, places: /^http:/ } },
  {
    name: 'one that has no clear answer without it',
    stranger: { status: 401, unasked: 500 },
  },
])('syncs again soon after $name refused the password', async ({ stranger }) => {
  const { world, wait, state } = await away()
  expect(await wait(6)).toEqual(['storage'])
  world.stranger = stranger
  // Nobody there gets it every five minutes.
  expect((await wait(3 * 60)).length).toBeLessThanOrEqual(2)
  expect(await state()).toMatchObject({ signedOut: true })
  world.isOffline = true
  expect(await wait(30)).toEqual([])
  Object.assign(world, { isOffline: false, stranger: undefined })
  await wait(5)
  expect(await state()).toMatchObject({ signedOut: undefined, error: undefined })
})

test('syncs again soon after a strange network came in the middle of a round', async () => {
  const { storage, world, client, wait, state } = await away()
  // The pause after this has nothing to do with the stranger.
  await client.call('settings.update', { theme: 'station' })
  storage.trouble = { status: 413, text: '', method: 'PUT' }
  await wait(day + 3 * 60)
  storage.trouble = undefined
  world.stranger = { ...printer, since: 'PUT' }
  await client.call('sync.now', {})
  expect(await state()).toMatchObject({ signedOut: true })
  world.stranger = undefined
  await wait(5)
  expect(await state()).toMatchObject({ signedOut: undefined, error: undefined })
})

test('syncs again soon when the network changes in the round that began at home', async () => {
  const { world, client, wait, state } = await away()
  await wait(6)
  world.stranger = printer
  await wait(60)
  await client.call('settings.update', { theme: 'station' })
  world.stranger = { ...printer, since: 'PUT' }
  expect(await wait(5)).toEqual(['storage', 'stranger'])
  expect(await state()).toMatchObject({ signedOut: true })
  world.stranger = undefined
  await wait(5)
  expect(await state()).toMatchObject({ signedOut: undefined, error: undefined })
})

test('sends a wrong password to its own storage once a day, wherever the phone was meanwhile', async () => {
  const { storage, world, wait, state, looks } = await away()
  storage.password = 'another one'
  expect(await wait(6)).toEqual(['storage'])
  expect(await state()).toMatchObject({ signedOut: true })
  // It only looks who is there, and not more often than it would sync.
  expect(await wait(3 * 60)).toEqual([])
  expect(looks()).toBeLessThanOrEqual(36)
  const others: Stranger[] = [
    printer,
    ...[403, 404, 429, 503].map((status) => ({ status })),
    { status: 404, unasked: 401 },
    { status: 500, unasked: 403 },
  ]
  for (const stranger of [...others, ...others]) {
    world.stranger = stranger
    await wait(20)
    world.stranger = undefined
    expect(await wait(20)).toEqual([])
  }
  // 12 hours and 26 minutes have passed since the first time.
  expect(await wait(11 * 60 + 20)).toEqual([])
  expect((await wait(20)).length).toBe(1)
  expect(await wait(day - 60)).toEqual([])
})

test('a pull to refresh does not send a wrong password again while the storage takes its time', async () => {
  const { storage, client, engine, pass, wait, got } = await away()
  expect(await wait(1)).toEqual([])
  storage.password = 'another one'
  let goOn = () => {}
  storage.pause = new Promise((resolve) => {
    goOn = resolve
  })
  pass(6)
  const work = engine.tick()
  await expect.poll(() => got()).toEqual(['storage'])
  for (let pull = 0; pull < 3; pull++) {
    pass(1)
    await client.call('feeds.refresh', {})
  }
  goOn()
  await work
  await client.call('sync.now', { isAsked: false })
  expect(got()).toEqual(['storage'])
})

test('a storage that is busy after a wrong password does not get it again soon', async () => {
  const { storage, world, wait } = await away()
  await wait(6)
  storage.password = 'another one'
  world.isBusyAfter = true
  // Once more, because nobody knows yet who has refused it.
  expect(await wait(3 * 60)).toEqual(['storage', 'storage'])
})

test('sends a wrong password once a day also while the internet is gone', async () => {
  const { storage, world, client, wait, got } = await away()
  await wait(6)
  world.isInternetGone = true
  storage.password = 'another one'
  expect(await wait(3 * 60)).toEqual(['storage'])
  // The app on a computer also does this when someone turns to another window.
  await client.call('sync.now', { isAsked: false })
  expect(got()).toEqual(['storage'])
})

/** Two devices that share a storage, and a round on each of them that sees what the other one did. */
async function pair() {
  const storage = createWebdav()
  const place = { kind: 'webdav', user: 'ada', password: 'app password' } as const
  const join = async () => {
    const one = await device(storage)
    await one.client.call('sync.connect', { ...place, url: 'https://cloud.example/dav' })
    return one
  }
  const [laptop, phone] = [await join(), await join()]
  const sync = async () => {
    for (const { client } of [laptop, phone, laptop, phone])
      expect(await client.call('sync.now', {})).toMatchObject({ error: undefined })
  }
  const idOf = async ({ client }: Device, name: string) =>
    (await client.call('articles.list', {})).articles.find(({ title }) => title === name)
      ?.id as string
  return { storage, laptop, phone, sync, idOf }
}
const day = 24 * 60

test('a device without feeds gets them on its own', async () => {
  const { laptop, phone } = await pair()
  await laptop.client.call('feeds.add', { url: feed })
  for (const { engine, pass } of [laptop, phone]) {
    pass(6)
    await engine.tick()
  }
  expect((await phone.client.call('feeds.list', {})).feeds).toHaveLength(1)
})

test('the file of a device that is no longer used brings nothing back', async () => {
  const { laptop, sync, storage, idOf } = await pair()
  await laptop.client.call('feeds.add', { url: feed })
  const id = await idOf(laptop, 'One')
  await laptop.client.call('articles.note', { id, text: 'A private thought' })
  await sync()
  const [old] = [...storage.files.keys()].slice(-1) as [string]
  await laptop.client.call('articles.note', { id, text: '' })
  await laptop.client.call('feeds.remove', {
    id: (await laptop.client.call('feeds.list', {})).feeds[0]?.id as string,
  })
  // From now on, nobody uses the phone.
  for (let week = 0; week < 30; week++) {
    laptop.pass(7 * day)
    await laptop.client.call('sync.now', {})
    await laptop.engine.prune()
  }
  expect(storage.files.get(old)?.text).toContain('A private thought')
  const tablet = await device(storage)
  tablet.pass(30 * 7 * day)
  await tablet.client.call('sync.connect', {
    kind: 'webdav',
    user: 'ada',
    password: 'app password',
    url: 'https://cloud.example/dav',
  })
  expect((await tablet.client.call('feeds.list', {})).feeds).toEqual([])
  expect(JSON.stringify(await tablet.client.call('data.export', {}))).not.toContain('private')
})

test('a restored backup takes what its own file has, and a copy gets a file of its own', async () => {
  const { laptop, storage, sync } = await pair()
  await laptop.client.call('settings.update', { theme: 'station' })
  await sync()
  const copy = async ({ engine }: Device, { engine: other }: Device) => {
    const rows = await engine.system.db.all<{ key: string; value: string }>(
      "SELECT key, value FROM settings WHERE key IN ('device:id', 'device:sync', 'secret:sync')",
    )
    for (const { key, value } of rows)
      await other.system.db.run(
        `INSERT INTO settings (user_id, key, value, updated_at) VALUES ('local', ?, ?, 0)
          ON CONFLICT (user_id, key) DO UPDATE SET value = excluded.value`,
        [key, value],
      )
  }
  const twin = await device(storage)
  await copy(laptop, twin)
  const files = storage.files.size
  laptop.pass(1)
  await laptop.client.call('settings.update', { theme: 'archive' })
  await laptop.client.call('sync.now', {})
  expect(await twin.client.call('sync.now', {})).toMatchObject({ error: undefined })
  expect((await twin.client.call('settings.get', {})).theme).toBe('archive')
  expect(storage.files.size).toBe(files + 1)
  twin.pass(2)
  await twin.client.call('settings.update', { volume: 0.1 })
  await twin.client.call('sync.now', {})
  await laptop.client.call('sync.now', {})
  expect(await laptop.client.call('settings.get', {})).toMatchObject({
    theme: 'archive',
    volume: 0.1,
  })
})

test('an upload whose answer got lost does not leave another file behind', async () => {
  const { laptop, storage } = await pair()
  await laptop.client.call('settings.update', { theme: 'station' })
  storage.losesAnswer = true
  expect((await laptop.client.call('sync.now', {})).error).toMatch(/could not be reached/)
  storage.losesAnswer = false
  storage.isOffline = true
  expect((await laptop.client.call('sync.now', {})).error).toMatch(/could not be reached/)
  storage.isOffline = false
  expect((await laptop.client.call('sync.now', {})).error).toBeUndefined()
  expect(storage.files.size).toBe(3)
  storage.log.length = 0
  await laptop.client.call('sync.now', {})
  expect(storage.log).toHaveLength(1)
})

test('an upload that only reached the login page of a hotel is sent again', async () => {
  const { laptop, phone, storage } = await pair()
  await laptop.client.call('settings.update', { theme: 'station' })
  storage.trouble = { status: 200, text: '<!doctype html><title>Login</title>', method: 'PUT' }
  expect((await laptop.client.call('sync.now', {})).error).toMatch(/could not be reached/)
  storage.trouble = undefined
  for (const { client } of [laptop, phone])
    expect((await client.call('sync.now', {})).error).toBeUndefined()
  expect((await phone.client.call('settings.get', {})).theme).toBe('station')
})

test('a file from a newer version does not keep this device from sending its own', async () => {
  const { laptop, phone, storage } = await pair()
  storage.files.set('flugpost-new.json', {
    id: 'new',
    text: '{"format":"flugpost","version":2}',
    version: 1,
  })
  await laptop.client.call('feeds.add', { url: feed })
  expect((await laptop.client.call('sync.now', {})).error).toContain('newer version')
  await phone.client.call('sync.now', {})
  expect((await phone.client.call('feeds.list', {})).feeds).toHaveLength(1)
})

test('a change wins although the clock of the other device is ahead', async () => {
  const { laptop, phone, sync, idOf } = await pair()
  await laptop.client.call('feeds.add', { url: feed })
  await sync()
  await phone.engine.tick()
  const id = await idOf(laptop, 'One')
  laptop.pass(5)
  await laptop.client.call('articles.mark', { ids: [id], bookmarked: true })
  await sync()
  phone.pass(2)
  await phone.client.call('articles.mark', { ids: [id], bookmarked: false })
  await sync()
  for (const { client } of [laptop, phone])
    expect((await client.call('articles.get', { id })).bookmarked).toBe(false)

  // Also when a rule hides the article right after that.
  await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
  await sync()
  await phone.client.call('articles.mark', { ids: [id], bookmarked: false })
  await phone.client.call('rules.save', { kind: 'mute', name: 'One', spec: { terms: ['One'] } })
  await sync()
  const { bookmarks } = await laptop.client.call('data.export', {})
  expect(bookmarks).toEqual([])
})

test('what an AI wrote waits for the feed to bring the article', async () => {
  const { laptop, phone, sync, idOf } = await pair()
  await laptop.client.call('feeds.add', { url: feed })
  const id = await idOf(laptop, 'One')
  const time = laptop.engine.system.now()
  await laptop.engine.system.db.run(
    `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, created_at) VALUES ('local', ?, 'A plain title', 'm', 'p', ?)`,
    [id, time],
  )
  await sync()
  await phone.engine.prune()
  await phone.engine.tick()
  expect((await phone.client.call('articles.get', { id })).title).toBe('A plain title')
})

test.each(['before', 'after'])(
  'a rule leaves alone what the person did on another device, which arrives %s the article',
  async (when) => {
    const { laptop, phone, sync, idOf } = await pair()
    await laptop.client.call('feeds.add', { url: feed })
    await laptop.client.call('rules.save', {
      kind: 'save',
      name: 'Rockets',
      spec: { terms: ['rocket'] },
    })
    await sync()
    await phone.engine.tick()
    for (const { pages } of [laptop, phone])
      pages[feed] = rss('Alpha', [{ title: 'A rocket starts' }, { title: 'One' }, { title: 'Two' }])
    phone.pass(3 * 60)
    await phone.engine.tick()
    const id = await idOf(phone, 'A rocket starts')
    expect((await phone.client.call('articles.get', { id })).bookmarked).toBe(true)
    await phone.client.call('articles.mark', { ids: [id], read: true, bookmarked: false })
    await phone.client.call('sync.now', {})
    laptop.pass(8 * 60)
    if (when === 'before') await laptop.client.call('sync.now', {})
    await laptop.engine.tick()
    await sync()
    for (const { client } of [laptop, phone])
      expect(await client.call('articles.get', { id })).toMatchObject({
        read: true,
        bookmarked: false,
      })
  },
)

test('hashes like everyone else', () => {
  for (const length of [0, 1, 55, 56, 63, 64, 65, 200]) {
    const bytes = new Uint8Array(length).map((_, index) => (index * 37) % 256)
    expect([...sha256(bytes)]).toEqual([...createHash('sha256').update(bytes).digest()])
  }
})

const days = 24 * 60
const webdav = {
  kind: 'webdav',
  url: 'https://cloud.example/dav',
  user: 'ada',
  password: 'app password',
} as const
const filesOf = (service: Service) => [...service.files.keys()].sort()

test.each([...cloudKinds, 'webdav', 'folder'] as const)(
  'the files of a device that is gone are cleaned up, and come back with it: %s',
  async (kind) => {
    const { disk, files } = sharedFiles()
    const service = kind === 'webdav' || kind === 'folder' ? createWebdav() : createClouds[kind]()
    const names = () =>
      kind === 'folder' ? [...disk.keys()].map((path) => path.slice(5)).sort() : filesOf(service)
    const enter = (one: Device) =>
      kind === 'webdav'
        ? one.client.call('sync.connect', webdav)
        : kind === 'folder'
          ? one.client.call('sync.connect', { kind, folder: 'sync' })
          : connect(one, service, kind)
    const [laptop, phone] = [
      await device(service, { kind: 'desktop', files }),
      await device(service, { kind: 'desktop', files }),
    ]
    // A file that a person put there, and one that another program left.
    const others = ['flugpost-backup.json', 'flugpost.json']
    const own = JSON.stringify(await phone.client.call('data.export', {}))
    for (const name of others)
      if (kind === 'folder') disk.set(`sync/${name}`, own)
      else service.files.set(name, { id: name.replace(/\W/g, ''), text: own, version: 1 })

    await phone.client.call('feeds.add', { url: feed })
    await phone.client.call('settings.update', { theme: 'station' })
    const { articles } = await phone.client.call('articles.list', {})
    const id = articles.find(({ title }) => title === 'One')?.id as string
    await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
    for (const one of [phone, laptop]) await enter(one)
    await laptop.engine.tick()
    await phone.client.call('sync.now', {})
    const all = names()
    const ofPhone = all.filter((name) => /b\d{6}/.test(name))
    expect(ofPhone).toHaveLength(2)

    const daily = async (one: Device, count: number) => {
      for (let day = 0; day < count; day++) {
        one.pass(days)
        // Something is different each day, so the device writes its large file.
        await one.client.call('articles.mark', { ids: [id], read: day % 2 === 0 })
        expect(await one.client.call('sync.now', {})).toMatchObject({ error: undefined })
      }
    }
    await daily(laptop, 58)
    expect(names()).toEqual(expect.arrayContaining(all))
    await daily(laptop, 5)
    const left = names()
    expect(left).toEqual(expect.arrayContaining(others))
    expect(left.length).toBeLessThan(all.length)
    expect(left.filter((name) => /b\d{6}/.test(name))).toHaveLength(1)

    // A new device gets everything from the one that is left.
    const tablet = await device(service, { kind: 'desktop', files })
    tablet.pass(63 * days)
    await enter(tablet)
    expect((await tablet.client.call('settings.get', {})).theme).toBe('station')
    expect(await tablet.client.call('articles.get', { id })).toMatchObject({ bookmarked: true })

    phone.pass(64 * days)
    await phone.client.call('sync.now', {})
    expect(await phone.client.call('sync.now', {})).toMatchObject({ error: undefined })
    expect(names()).toEqual(expect.arrayContaining(all))
  },
  20_000,
)

test('a device whose clock is wrong keeps its files, and so does one with a newer version', async () => {
  const service = createWebdav()
  const [laptop, phone] = [await device(service), await device(service)]
  // The phone believes that it is a hundred days ago.
  laptop.pass(100 * days)
  await phone.client.call('feeds.add', { url: feed })
  for (const { client } of [phone, laptop]) await client.call('sync.connect', webdav)
  const all = filesOf(service)
  const [name = ''] = all.filter((name) => service.files.get(name)?.text.includes(feed))
  const themes = ['station', 'archive'] as const
  for (let day = 0; day < 80; day++) {
    if (day < 5 || day % 9 === 0)
      await phone.client.call('settings.update', { theme: themes[day % 2] ?? 'station' })
    for (const one of [phone, laptop]) {
      one.pass(days)
      await one.client.call('sync.now', {})
    }
  }
  expect(filesOf(service)).toEqual(expect.arrayContaining(all))

  // Nobody knows what is in a file that this version cannot read.
  const file = service.files.get(name)
  if (file)
    service.files.set(name, { ...file, version: 999, text: '{"format":"flugpost","version":2}' })
  for (let day = 0; day < 70; day++) {
    laptop.pass(days)
    await laptop.client.call('settings.update', { theme: themes[day % 2] ?? 'station' })
    await laptop.client.call('sync.now', {})
  }
  expect(filesOf(service)).toContain(name)
}, 20_000)

test('a browser that forgets everything each week does not fill the storage', async () => {
  const service = createWebdav()
  const phone = await device(service)
  await phone.client.call('feeds.add', { url: feed })
  await phone.client.call('sync.connect', webdav)
  let most = 0
  for (let week = 1; week <= 30; week++) {
    const browser = await device(service, { kind: 'browser' })
    browser.pass(week * 7 * days)
    await browser.client.call('sync.connect', webdav)
    await browser.client.call('settings.update', { theme: week % 2 ? 'station' : 'archive' })
    await browser.client.call('sync.now', {})
    for (let day = 0; day < 7; day++) {
      phone.pass(days)
      await phone.client.call('sync.now', {})
    }
    most = Math.max(most, service.files.size)
  }
  expect(most).toBeLessThan(30)
}, 20_000)
