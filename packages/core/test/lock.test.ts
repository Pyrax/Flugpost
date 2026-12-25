import { beforeEach, expect, onTestFinished, test, vi } from 'vitest'
import { createUser } from '../src/accounts.ts'
import type { CloudKind } from '../src/clouds/types.ts'
import type { HttpResponse } from '../src/http.ts'
import type { Host } from '../src/index.ts'
import { createClouds, createWebdav, type Service } from './services.ts'
import { fakeAi, rss, setup } from './setup.ts'

const feed = 'https://alpha.example/feed'
const first = ['One', 'Two']
const news = [...first, 'Three', 'Four', 'Five']
const page = (titles: string[]) =>
  rss(
    'Alpha',
    titles.map((title) => ({ title })),
  )
const hour = 60

const clouds: Host['clouds'] = {
  drive: { id: 'google-id', secret: 'google-secret' },
  dropbox: { id: 'dropbox-id' },
  onedrive: { id: 'microsoft-id' },
}
type Place = 'a server' | 'an older server' | 'a WebDAV storage' | 'a folder' | CloudKind
const places: Place[] = ['a server', 'a WebDAV storage', 'a folder', 'drive', 'dropbox', 'onedrive']

/** A moment in which a storage could have more than one device at its lock takes seconds, and no test waits for that. */
beforeEach(() => {
  vi.useFakeTimers({
    toFake: ['setTimeout', 'clearTimeout', 'setInterval', 'clearInterval'],
    shouldAdvanceTime: true,
  })
  onTestFinished(() => void vi.useRealTimers())
})

/** Waits for all of it, while the clock runs faster. */
async function all<T>(...work: Promise<T>[]): Promise<T[]> {
  let isOver = false
  const done = Promise.all(work)
  done.then(
    () => (isOver = true),
    () => (isOver = true),
  )
  while (!isOver) await vi.advanceTimersByTimeAsync(500)
  return done
}

/** What an AI connects with. */
const service = { provider: 'custom', baseUrl: 'https://ai.example/v1', key: 'k' }

/** Devices of one person that meet in one place. The AI of each calls every article "New" and its title. */
async function world(kind: Place) {
  const isServer = kind === 'a server' || kind === 'an older server'
  const disk = new Map<string, string>()
  const storage: Service | undefined =
    isServer || kind === 'a folder'
      ? undefined
      : kind === 'a WebDAV storage'
        ? createWebdav()
        : createClouds[kind]()
  /** What each device asked of the place, such as "phone POST lock" or "phone PUT flugpost.lock". */
  const log: string[] = []
  /** The articles that an AI was asked about, each with the device that asked. */
  const paid: string[] = []

  const aiOf = (name: string, state: { minutes: number }): Host['fetch'] => {
    const { fetch } = fakeAi(({ messages, stream }) => {
      const { content } = messages[1]
      if (stream || content.startsWith('Question:')) {
        paid.push(`${name}: ${stream ? 'summary' : 'question'}`)
        return stream ? 'All is well [1].' : '{"article_0": 1, "article_1": 1, "article_2": 1}'
      }
      const articles: { id: string; title: string }[] = JSON.parse(content)
      paid.push(...articles.map(({ title }) => `${name}: ${title}`))
      return JSON.stringify(
        articles.map(({ id, title }) => ({ id, title: `New ${title}`, summary: null })),
      )
    })
    return async (url, init) => {
      const answer = await fetch(url, init)
      if (state.minutes) await new Promise((done) => setTimeout(done, state.minutes * 60_000))
      return answer
    }
  }
  const server = isServer
    ? await setup({ [feed]: page(first) }, { fetch: aiOf('server', { minutes: 0 }) })
    : undefined

  /** The server as it answers to the key of a device. */
  const askServer = async (url: string, body: string): Promise<HttpResponse> => {
    const name = url.split('/').at(-1) as 'sync.exchange'
    const isOld = kind === 'an older server'
    const input = JSON.parse(body)
    if (isOld) delete input.data?.thinker
    const answer = (value: unknown, status = 200) => {
      const text = JSON.stringify(value)
      return { ok: status === 200, status, url, text, headers: new Headers() }
    }
    if (isOld && name !== 'sync.exchange') return answer({ error: 'There is no command' }, 404)
    const person = { userId: 'local', role: 'owner', isForOthers: true } as const
    const result = await server?.engine.call(person, name, input)
    return answer(isOld ? { ...result, thinker: undefined } : result)
  }

  const device = async (name: string, isWrong = 0) => {
    /** Without a network, or switched off in the middle of its work. And how long its AI thinks about each question. */
    const state = {
      isGone: false,
      minutes: 0,
      /** What happens elsewhere while the website of the feed takes its time. */
      meanwhile: undefined as (() => Promise<unknown>) | undefined,
    }
    const files: Host['files'] = {
      read: async (folder, path) => disk.get(`${folder}/${path}`),
      write: async (folder, path, content) => void disk.set(`${folder}/${path}`, content),
      list: async () => [...disk.keys()].map((path) => path.split('/')[1] as string),
    }
    const one = await setup(
      { [feed]: page(first) },
      {
        kind: kind === 'a folder' ? 'desktop' : 'phone',
        clouds,
        files,
        fetch: aiOf(name, state),
      },
      (url, options) => {
        const { meanwhile } = state
        if (url === feed && meanwhile) {
          state.meanwhile = undefined
          const text = one.pages[feed] ?? ''
          return meanwhile().then(() => ({
            ok: true,
            status: 200,
            url,
            text,
            headers: new Headers(),
          }))
        }
        // The feed and the pages of its articles.
        if (/^https:\/\/(alpha|site)\.example/.test(url)) return undefined
        const what = url.split('?')[0]?.split('/').at(-1)
        log.push(`${name} ${options?.method ?? 'GET'} ${what?.replace('sync.', '')}`)
        if (state.isGone) return Promise.reject(new TypeError('fetch failed'))
        return isServer ? askServer(url, options?.body ?? '{}') : storage?.http(url, options)
      },
    )
    one.pass(isWrong)
    const { client, engine } = one
    const connect = async () => {
      if (isServer)
        return client.call('sync.connect', {
          kind: 'server',
          url: 'https://news.example',
          token: 'the key of this device',
        })
      if (kind === 'a folder')
        return client.call('sync.connect', { kind: 'folder', folder: 'sync' })
      if (kind === 'a WebDAV storage')
        return client.call('sync.connect', {
          kind: 'webdav',
          user: 'ada',
          password: 'app password',
          url: 'https://cloud.example/dav',
        })
      const cloud = kind as CloudKind
      const { code, url } = await client.call('sync.startCloud', { kind: cloud })
      const { open, code: shown } = storage as ReturnType<typeof createClouds.dropbox> & {
        code: string
        open(url: string): void
      }
      if (code && storage) storage.person = 'agrees'
      else open(url)
      await client.call('sync.finishCloud', { kind: cloud, code: code ? undefined : shown })
      return client.call('sync.now', {})
    }
    return {
      ...one,
      name,
      state,
      connect,
      think: () => client.call('ai.connect', service),
      tick: () => engine.tick(),
      titles: async () =>
        (await client.call('articles.list', {})).articles.map(({ title }) => title).toSorted(),
      alerts: async () =>
        (await client.call('notices.list', {}))
          .filter(({ kind }) => kind === 'alert')
          .map(({ title }) => title),
    }
  }
  type Device = Awaited<ReturnType<typeof device>>

  /** All have the feed, and those in `thinkers` an AI. They know of each other, and the first articles have their titles. */
  const meet = async (devices: Device[], thinkers = devices) => {
    await server?.client.call('feeds.add', { url: feed })
    if (!server) await devices[0]?.client.call('feeds.add', { url: feed })
    for (const { name, connect, client, think } of devices) {
      await connect()
      await client.call('settings.update', { ai: { titles: 'always' }, digests: { daily: false } })
      if (thinkers.some((one) => one.name === name)) await think()
    }
    for (let round = 0; round < 3; round++)
      for (const { pass, tick } of devices) {
        pass(6)
        await all(tick())
      }
    paid.length = 0
    log.length = 0
  }
  /** The feed has new articles, and it is time to look for them. */
  const publish = (devices: Device[], titles = news) => {
    for (const { pages, pass } of devices) {
      pages[feed] = page(titles)
      pass(2 * hour)
    }
    if (!server) return
    server.pages[feed] = page(titles)
    server.pass(2 * hour)
  }
  /** So many minutes go by, with a round of each device in each of them. */
  const live = async (devices: Device[], minutes: number) => {
    for (let minute = 0; minute < minutes; minute++) {
      for (const { pass } of devices) pass(1)
      server?.pass(1)
      await all(...devices.filter(({ state }) => !state.isGone).map(({ tick }) => tick()))
    }
  }
  return { server, storage, disk, log, paid, device, meet, publish, live }
}

const renamed = [...first, 'Three', 'Four', 'Five'].map((title) => `New ${title}`).toSorted()
/** Without the name of who paid. */
const articlesOf = (paid: string[]) => paid.map((entry) => entry.split(': ')[1]).toSorted()
const eachOnce = ['Five', 'Four', 'Three']

test.each(places)('devices that find news at the same moment pay once: %s', async (kind) => {
  const { device, meet, publish, live, paid } = await world(kind)
  // Their clocks are hours apart, and that changes nothing.
  const devices = [await device('laptop', -2 * hour), await device('phone', 3 * hour)]
  devices.push(await device('tablet'))
  await meet(devices)
  publish(devices)
  await all(...devices.map(({ tick }) => tick()))
  expect(articlesOf(paid)).toEqual(eachOnce)
  expect(new Set(paid.map((entry) => entry.split(':')[0])).size).toBe(1)
  // The others look again some minutes later, and find the work done.
  await live(devices, 8)
  expect(articlesOf(paid)).toEqual(eachOnce)
  for (const { titles } of devices) expect(await titles()).toEqual(renamed)
})

/** Lets the clock run until something has happened. */
async function until(isTrue: () => boolean) {
  while (!isTrue()) await vi.advanceTimersByTimeAsync(500)
}

test.each(places)('whoever comes a minute later finds the work done: %s', async (kind) => {
  const { device, meet, publish, live, paid } = await world(kind)
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  publish([laptop, phone])
  // It has just synced, so it does not know what the laptop does after that.
  await all(phone.client.call('sync.now', {}))
  await all(laptop.tick())
  await live([phone], 1)
  expect(articlesOf(paid)).toEqual(eachOnce)
  expect(paid.every((entry) => entry.startsWith('laptop'))).toBe(true)
  expect(await phone.titles()).toEqual(renamed)
})

test.each(places)('a device that is gone in the middle of it stops nobody: %s', async (kind) => {
  const { device, meet, publish, live, paid } = await world(kind)
  const [laptop, phone] = [await device('laptop', 5 * hour), await device('phone')]
  await meet([laptop, phone])
  publish([laptop, phone])
  laptop.state.minutes = 10_000
  void laptop.tick()
  await until(() => paid.length === 3)
  laptop.state.isGone = true
  await live([phone], 4)
  expect(paid).toHaveLength(3)
  await live([phone], 5)
  expect(paid.slice(3).toSorted()).toEqual(eachOnce.map((title) => `phone: ${title}`))
  expect(await phone.titles()).toEqual(renamed)
})

test.each(places)('a device whose AI is slow keeps its turn: %s', async (kind) => {
  const { device, meet, publish, paid, server } = await world(kind)
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  // It gets eight at a time.
  const many = Array.from({ length: 12 }, (_, index) => `Many ${index}`)
  publish([laptop, phone], many)
  laptop.state.minutes = 4
  let isDone = false
  const round = laptop.tick().then(() => {
    isDone = true
  })
  await until(() => paid.length === 8)
  for (let minute = 0; !isDone; minute++) {
    expect(minute).toBeLessThan(12)
    for (const { pass } of [laptop, phone]) pass(1)
    server?.pass(1)
    await vi.advanceTimersByTimeAsync(60_000)
    await all(phone.tick())
  }
  await round
  for (const { pass, tick } of [phone, laptop]) {
    pass(6)
    await all(tick())
  }
  expect(paid.toSorted()).toEqual(many.map((title) => `laptop: ${title}`).toSorted())
  expect((await phone.titles()).filter((title) => title.startsWith('New Many'))).toHaveLength(12)
})

/** The same as without all this: every device with an AI works for itself. */
const eachTwice = ['laptop', 'phone'].flatMap((name) =>
  eachOnce.map((title) => `${name}: ${title}`),
)

test('works as before with a server that knows nothing of it', async () => {
  const { device, meet, publish, paid, log } = await world('an older server')
  const devices = [await device('laptop'), await device('phone')]
  await meet(devices)
  publish(devices)
  await all(...devices.map(({ tick }) => tick()))
  expect(paid.toSorted()).toEqual(eachTwice)
  expect(log).not.toContain('phone POST lock')
})

test.each(places)('a person with only one AI pays nothing for it: %s', async (kind) => {
  const { device, meet, publish, live, paid, log } = await world(kind)
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone], [laptop])
  publish([laptop, phone])
  await all(laptop.client.call('sync.now', {}), phone.client.call('sync.now', {}))
  log.length = 0
  await live([laptop, phone], 1)
  expect(articlesOf(paid)).toEqual(eachOnce)
  // It is not yet time to sync again.
  expect(log).toEqual([])
  await live([laptop, phone], 10)
  expect(await phone.titles()).toEqual(renamed)
  expect(log.filter((line) => /lock$/.test(line))).toEqual([])
})

test('devices take turns from the moment when the second one gets an AI', async () => {
  const { device, meet, publish, live, paid } = await world('a WebDAV storage')
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone], [laptop])
  await phone.think()
  await live([laptop, phone], 11)
  publish([laptop, phone])
  await all(laptop.tick(), phone.tick())
  expect(articlesOf(paid)).toEqual(eachOnce)
})

test('a server with an AI takes turns with the devices, and each person has a lock of their own', async () => {
  const { device, meet, publish, paid, server } = await world('a server')
  if (!server) throw new Error('There is no server.')
  const { engine, client } = server
  await client.call('ai.connect', service)
  const phone = await device('phone')
  await meet([phone])
  publish([phone])
  await all(phone.tick(), engine.tick())
  expect(articlesOf(paid)).toEqual(eachOnce)
  for (const { pass } of [phone, server]) pass(6)
  await all(phone.tick(), engine.tick())
  await all(phone.tick(), engine.tick())
  expect(articlesOf(paid)).toEqual(eachOnce)
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ title }) => title).toSorted()).toEqual(renamed)
  expect(await phone.titles()).toEqual(renamed)

  const ben = engine.client(await createUser(engine.system, { name: 'Ben', role: 'member' }))
  const lock = async (person: typeof ben, name: string, isDone = false) =>
    (await person.call('sync.lock', { device: name, isDone })).isMine
  expect(await lock(client, 'a')).toBe(true)
  expect(await lock(client, 'b')).toBe(false)
  expect(await lock(ben, 'b')).toBe(true)
  // Nobody frees what somebody else holds.
  await lock(client, 'b', true)
  await lock(ben, 'a', true)
  expect(await lock(client, 'b')).toBe(false)
  await lock(client, 'a', true)
  expect(await lock(client, 'b')).toBe(true)
  // A clock that was hours ahead holds up nobody.
  server.pass(-3 * hour)
  expect(await lock(client, 'c')).toBe(true)
})

test.each([
  ['takes no notice of the conditions of a request', true],
  ['refuses each request with a condition', false],
])('two devices do not both take the lock of a storage that %s', async (_, isCareless) => {
  const { device, meet, publish, live, paid, storage } = await world('a WebDAV storage')
  if (!storage) throw new Error('There is no storage.')
  storage.isCareless = isCareless
  const { http } = storage
  if (!isCareless)
    storage.http = (url, options) => {
      const answer = { ok: false, status: 412, url, text: '', headers: new Headers() }
      const isAsked = Object.keys(options?.headers ?? {}).some((name) => name.startsWith('If-'))
      return isAsked ? Promise.resolve(answer) : http(url, options)
    }
  const devices = [await device('laptop'), await device('phone'), await device('tablet')]
  await meet(devices)
  for (const more of [news, [...news, 'Six', 'Seven']]) {
    paid.length = 0
    publish(devices, more)
    await all(...devices.map(({ tick }) => tick()))
    await live(devices, 8)
    expect(articlesOf(paid)).toEqual(more.slice(more === news ? 2 : 5).toSorted())
  }
})

test('a storage that shows an older text for some seconds does not stop the AI', async () => {
  const { device, meet, publish, live, paid, storage } = await world('a WebDAV storage')
  if (!storage) throw new Error('There is no storage.')
  const devices = [await device('laptop'), await device('phone')]
  await meet(devices)
  const { http, files } = storage
  let old: string | undefined
  let timer: ReturnType<typeof setTimeout> | undefined
  storage.http = async (url, options) => {
    const before = files.get('flugpost.lock')?.text
    const answer = (await http(url, options)) as HttpResponse
    if (!url.endsWith('.lock')) return answer
    if (options?.method !== 'PUT') return { ...answer, text: old ?? answer.text }
    old = before
    clearTimeout(timer)
    timer = setTimeout(() => (old = undefined), 10_000)
    return answer
  }
  const more = [...news, 'Six', 'Seven']
  for (const titles of [news, more]) {
    publish(devices, titles)
    await live(devices, 15)
  }
  expect([...new Set(articlesOf(paid))]).toEqual(more.slice(2).toSorted())
})

test('a lock is over although the storage names another version of it each time', async () => {
  const { device, meet, publish, live, paid, storage } = await world('a WebDAV storage')
  if (!storage) throw new Error('There is no storage.')
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  const { http, files } = storage
  storage.http = (url, options) => {
    if (options?.method === 'PROPFIND') for (const file of files.values()) file.version++
    return http(url, options)
  }
  publish([laptop, phone])
  laptop.state.minutes = 10_000
  void laptop.tick()
  await until(() => paid.length === 3)
  laptop.state.isGone = true
  await live([phone], 9)
  expect(paid.slice(3).toSorted()).toEqual(eachOnce.map((title) => `phone: ${title}`))
})

test('a device that comes out of a long round of sync leaves the lock to the next one', async () => {
  const { device, meet, publish, paid, storage, log } = await world('a WebDAV storage')
  if (!storage) throw new Error('There is no storage.')
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  const { http } = storage
  let isSlow = false
  storage.http = async (url, options) => {
    // What the laptop asks for once it has the lock.
    if (!isSlow && url.endsWith('/') && log.at(-2) === 'laptop GET flugpost.lock') {
      isSlow = true
      await new Promise((done) => setTimeout(done, 12 * 60_000))
      log.push('It is through.')
    }
    return http(url, options) as Promise<HttpResponse>
  }
  publish(
    [laptop, phone],
    Array.from({ length: 24 }, (_, index) => `Many ${index}`),
  )
  for (const { state } of [laptop, phone]) state.minutes = 4
  void laptop.tick()
  await until(() => paid.length === 8)
  for (let minute = 0; !log.includes('It is through.'); minute++) {
    expect(minute).toBeLessThan(15)
    for (const { pass } of [laptop, phone]) pass(1)
    void phone.tick()
    await vi.advanceTimersByTimeAsync(60_000)
  }
  const takes = log.filter((line) => line.endsWith('PUT flugpost.lock'))
  expect(takes[0]).toBe('laptop PUT flugpost.lock')
  expect(new Set(takes.slice(1))).toEqual(new Set(['phone PUT flugpost.lock']))
})

test('news that trickle in take one turn in two minutes', async () => {
  const { device, meet, publish, live, paid, log } = await world('a WebDAV storage')
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  publish([laptop, phone])
  await live([laptop], 1)
  expect(paid).toHaveLength(3)
  const count = () => log.filter((line) => line.endsWith('PUT flugpost.lock')).length
  const before = count()
  const other = 'https://alpha.example/other'
  laptop.pages[other] = page(['Six'])
  await laptop.client.call('feeds.add', { url: other })
  await live([laptop], 1)
  expect([paid.length, count()]).toEqual([3, before])
  await live([laptop], 1)
  expect(paid.at(-1)).toBe('laptop: Six')
})

test('works as before where a storage does not take the file, and does not ask each minute', async () => {
  const { device, meet, publish, live, paid, log, storage } = await world('a WebDAV storage')
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  const { http } = storage as Service
  if (storage)
    storage.http = (url, options) =>
      url.endsWith('.lock')
        ? Promise.resolve({ ok: false, status: 403, url, text: '', headers: new Headers() })
        : http(url, options)
  publish([laptop, phone])
  await all(laptop.tick(), phone.tick())
  expect(paid.toSorted()).toEqual(eachTwice)
  const count = () => log.filter((line) => line.startsWith('phone') && /lock$/.test(line)).length
  const before = count()
  publish([laptop, phone], [...news, 'Six'])
  await live([laptop, phone], 1)
  const { length } = paid
  expect(length).toBe(8)
  phone.pages[feed] = page([...news, 'Six', 'Seven'])
  await phone.client.call('feeds.refresh', {})
  await live([laptop, phone], 3)
  expect(count()).toBe(before + 1)
})

test('alerts do not wait, also those that find their word only in a title by an AI', async () => {
  const { device, meet, publish, live, paid } = await world('a WebDAV storage')
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  const alert = (name: string, spec: object) =>
    phone.client.call('rules.save', { kind: 'alert', name, spec })
  await alert('Asked', { terms: ['four'], question: 'Does it matter?' })
  await alert('In a title', { terms: ['new five'] })
  await live([phone, laptop], 11)
  publish([laptop, phone])
  laptop.state.minutes = 4
  const round = laptop.tick()
  await until(() => paid.includes('laptop: Four'))
  await live([phone], 1)
  expect(paid.filter((entry) => entry.startsWith('phone'))).toEqual(['phone: question'])
  expect(await phone.alerts()).toEqual(['Four'])
  await all(round)
  // The laptop called it so, and the phone rings as well.
  await live([phone], 6)
  expect(paid.filter((entry) => entry.startsWith('phone'))).toEqual(['phone: question'])
  expect((await phone.alerts()).toSorted()).toEqual(['Four', 'New Five'])
})

test.each(places)('a summary is written once, and at once when a person asks: %s', async (kind) => {
  const { device, meet, live, paid, server } = await world(kind)
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  await laptop.client.call('settings.update', { digests: { daily: true, at: '19:00' } })
  await live([laptop, phone], 11)
  expect(paid).toEqual([])
  for (const { pass } of [laptop, phone]) pass(8 * hour)
  server?.pass(8 * hour)
  laptop.state.minutes = 3
  const round = all(laptop.tick(), phone.tick())
  await until(() => paid.length === 1)
  phone.state.minutes = 0
  await phone.client.call('summaries.create', { period: 'week' })
  expect(paid).toHaveLength(2)
  await round
  await live([laptop, phone], 8)
  expect(paid).toHaveLength(2)
  for (const { client } of [laptop, phone])
    expect((await client.call('summaries.list', {})).map(({ kind }) => kind)).toContain('day')
})

test('an alert also rings when the title by an AI is here before its article', async () => {
  const { device, meet, publish, live, paid } = await world('a WebDAV storage')
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  const alert = { kind: 'alert', name: 'In a title', spec: { terms: ['new five'] } } as const
  await phone.client.call('rules.save', alert)
  await live([phone, laptop], 11)
  publish([laptop])
  await all(laptop.tick())
  await live([phone], 6)
  expect(await phone.alerts()).toEqual([])
  publish([phone])
  await all(phone.tick())
  await live([phone], 6)
  expect(articlesOf(paid)).toEqual(eachOnce)
  expect(await phone.alerts()).toEqual(['New Five'])
})

test('an alert rings in the round in which the turn brings the title by another AI', async () => {
  const { device, meet, publish, live, paid } = await world('a WebDAV storage')
  const [laptop, phone] = [await device('laptop'), await device('phone')]
  await meet([laptop, phone])
  const alert = { kind: 'alert', name: 'In a title', spec: { terms: ['new five'] } } as const
  await phone.client.call('rules.save', alert)
  await live([phone, laptop], 11)
  publish([laptop, phone])
  phone.state.meanwhile = () => laptop.tick()
  await all(phone.tick())
  expect(articlesOf(paid)).toEqual(eachOnce)
  expect(await phone.alerts()).toEqual(['New Five'])
})
