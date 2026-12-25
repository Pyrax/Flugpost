import { expect, onTestFinished, test, vi } from 'vitest'
import { followAlerts } from '../src/alerting.ts'
import { forUser } from '../src/context.ts'
import { createEngine, type Host } from '../src/index.ts'
import { noticeStatement } from '../src/notices.ts'
import { indexStatement } from '../src/search.ts'
import { createWebdav } from './services.ts'
import { fakeAi, redirected, rss, setup } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const beta = 'https://beta.example/feed'
const hour = 60
const place = {
  kind: 'webdav',
  user: 'ada',
  password: 'app password',
  url: 'https://cloud.example/dav',
} as const
const messages = 'https://hook.example/in'
type Silence = Promise<void>

/** A laptop and a phone that share a storage and an alert for trains. */
async function pair(
  reply: Parameters<typeof fakeAi>[0] = () => '[]',
  spec: object = {},
  host: Partial<Host> = {},
) {
  const storage = createWebdav()
  const ai = fakeAi(reply)
  const pages = { [alpha]: rss('Alpha', [{ title: 'One' }]), [beta]: rss('Beta', []) }
  let isOffline = false
  /** What each of them waits for before it answers the phone. */
  const waits: Partial<
    Record<'storage' | 'file' | 'ai' | 'messages' | 'pages' | 'alpha' | 'beta', Silence>
  > = {}
  /** The passwords that the phone has sent to the storage. */
  const passwords: string[] = []
  const device = async (kind: 'phone' | 'desktop') => {
    const fetch: typeof ai.fetch = async (...request) => {
      await waits.ai
      return ai.fetch(...request)
    }
    const one = await setup(pages, { kind, fetch, ...host }, (...request) => {
      const [url, { headers, method } = {}] = request
      if (waits.pages && url.startsWith('https://site.example'))
        return waits.pages.then(() => redirected(url))
      if (isOffline && kind === 'phone') throw new TypeError('fetch failed')
      if (waits.alpha && url === alpha) return waits.alpha.then(() => redirected(url, pages[alpha]))
      if (waits.beta && url === beta) return waits.beta.then(() => redirected(url, pages[beta]))
      if (url === messages) return Promise.resolve(waits.messages).then(() => redirected(url, 'ok'))
      const answer = storage.http(...request)
      if (kind === 'phone' && answer && headers?.Authorization)
        passwords.push(headers.Authorization)
      if (kind !== 'phone' || !answer) return answer
      const slow = method ? undefined : waits.file
      // Only the first file is that slow.
      if (slow) waits.file = undefined
      const silence = slow ?? waits.storage
      return silence ? silence.then(() => answer) : answer
    })
    const settings = { notifications: { quiet: false }, digests: { daily: false } }
    await one.client.call('settings.update', settings)
    return one
  }
  const [laptop, phone] = [await device('desktop'), await device('phone')]
  for (const url of [alpha, beta]) await laptop.client.call('feeds.add', { url })
  const terms = { terms: ['train'], maxPerDay: 5, ...spec }
  const rule = { kind: 'alert', name: 'Trains', spec: terms } as const
  const { id } = await laptop.client.call('rules.save', rule)
  for (const { client } of [laptop, phone]) await client.call('sync.connect', place)
  await phone.engine.tick()

  const passAll = (minutes: number) => {
    for (const { pass } of [laptop, phone]) pass(minutes)
  }
  /** What the app would tell: all that is new whenever it hears of something. */
  const heard: string[] = []
  const known = new Set<string>()
  const listen = async () => {
    const list = await phone.client.call('notices.list', { status: 'new' })
    for (const { id, title, body } of list) if (!known.has(id)) heard.push(`${title} (${body})`)
    // The app forgets what is no longer new, see `sortNotices`.
    known.clear()
    for (const { id } of list) known.add(id)
  }
  phone.engine.subscribe((event) => {
    if (event.type === 'changed' && event.topics.includes('notices')) void listen()
  })
  return {
    /** One of them is silent until the end of this. With an error, all that waits for it fails. */
    silence: (what: keyof typeof waits) => {
      const { promise, resolve, reject } = Promise.withResolvers<void>()
      waits[what] = promise
      return (error?: Error) => {
        waits[what] = undefined
        if (error) reject(error)
        else resolve()
      }
    },
    ...ai,
    storage,
    passwords,
    pages,
    laptop,
    phone,
    id,
    passAll,
    heard,
    publish: (...titles: string[]) => {
      pages[alpha] = rss(
        'Alpha',
        [...titles, 'One'].map((title) => ({ title })),
      )
    },
    change: async (rule: object) => {
      await laptop.client.call('rules.save', { id, ...rule })
      await laptop.client.call('sync.now', {})
    },
    offline: (value: boolean) => {
      isOffline = value
    },
    listed: async () =>
      (await phone.client.call('notices.list', {})).map(
        ({ title, status }) => `${title}: ${status}`,
      ),
  }
}
type World = Awaited<ReturnType<typeof pair>>

const variants: [string, (world: World) => Promise<unknown>, string[]][] = [
  [
    'with other words',
    ({ change }) => change({ name: 'Planes', spec: { terms: ['plane'] } }),
    ['A plane (Planes · Alpha)'],
  ],
  ['that was paused', ({ change }) => change({ enabled: false }), []],
  [
    'that was deleted',
    async ({ laptop, id }) => {
      await laptop.client.call('rules.remove', { id })
      await laptop.client.call('sync.now', {})
    },
    [],
  ],
  [
    'with another name',
    ({ change }) => change({ name: 'Railway' }),
    ['A night train (Railway · Alpha)', 'A train (Railway · Alpha)'],
  ],
  [
    'with fewer messages a day',
    ({ change }) => change({ spec: { maxPerDay: 1 } }),
    ['A night train (Trains · Alpha)'],
  ],
  [
    'only for another feed',
    async ({ change, laptop }) => {
      const { feeds } = await laptop.client.call('feeds.list', {})
      const feed = feeds.find(({ title }) => title === 'Beta')?.id
      await change({ spec: { feeds: [feed] } })
    },
    [],
  ],
  ['that is now a filter', ({ change }) => change({ kind: 'mute' }), []],
  [
    'beside a filter',
    async ({ change }) => {
      await change({ id: 'night', kind: 'mute', name: 'Night', spec: { terms: ['night'] } })
    },
    ['A train (Trains · Alpha)'],
  ],
  [
    'with another name beside a filter',
    async ({ change }) => {
      await change({ id: 'night', kind: 'mute', name: 'Night', spec: { terms: ['night'] } })
      await change({ name: 'Railway' })
    },
    ['A train (Railway · Alpha)'],
  ],
  [
    'for a feed that was removed',
    async ({ laptop }) => {
      const { feeds } = await laptop.client.call('feeds.list', {})
      const id = feeds.find(({ title }) => title === 'Alpha')?.id ?? ''
      await laptop.client.call('feeds.remove', { id })
      await laptop.client.call('sync.now', {})
    },
    [],
  ],
  [
    'that is new',
    ({ change }) =>
      change({ id: 'other', kind: 'alert', name: 'Planes', spec: { terms: ['plane'] } }),
    ['A night train (Trains · Alpha)', 'A train (Trains · Alpha)', 'A plane (Planes · Alpha)'],
  ],
]

test.each(variants)(
  'after a flight, an alert %s counts in its new form',
  async (_, change, expected) => {
    const world = await pair()
    const { phone, passAll, publish, heard } = world
    passAll(hour)
    await change(world)
    passAll(2 * hour)
    publish('A night train', 'A train', 'A plane')
    await phone.engine.tick()
    await expect.poll(() => heard).toEqual(expected)
    // Later rounds find nothing more.
    passAll(6)
    await phone.engine.tick()
    expect(heard).toEqual(expected)
  },
)

test('a phone that is open without a network syncs as soon as it is back, and not only with its next round', async () => {
  const { phone, passAll, publish, heard, change, offline } = await pair()
  offline(true)
  passAll(3 * hour)
  await phone.engine.tick()
  publish('A train', 'A plane')
  await change({ name: 'Planes', spec: { terms: ['plane'] } })
  offline(false)
  passAll(1)
  await phone.engine.tick()
  await expect.poll(() => heard).toEqual(['A plane (Planes · Alpha)'])
  // Also when the old form had found nothing.
  await change({ name: 'Boats', spec: { terms: ['boat'] } })
  passAll(2 * hour)
  publish('A boat')
  await phone.engine.tick()
  await expect.poll(() => heard.slice(1)).toEqual(['A boat (Boats · Alpha)'])
})

test('the background of a phone syncs first when it begins soon after a round without a network', async () => {
  const { storage, phone, passAll, publish, change, offline } = await pair()
  const { system } = phone.engine
  const start = () => createEngine({ ...system, db: { ...system.db } })
  offline(true)
  passAll(3 * hour)
  await phone.engine.tick()
  publish('A train', 'A plane')
  await change({ name: 'Planes', spec: { terms: ['plane'] } })
  offline(false)
  passAll(1)
  // Android gives it an engine of its own, and other feeds are due by then.
  await system.db.run('UPDATE feeds SET next_fetch_at = 0')
  const background = await start()
  await background.tick()
  expect(await background.client().call('notices.list', { status: 'new' })).toMatchObject([
    { title: 'A plane', body: 'Planes · Alpha' },
  ])
  // After a good round, the next one is not due earlier than ever.
  passAll(1)
  const count = storage.log.length
  await (await start()).tick()
  expect(storage.log).toHaveLength(count)
})

test('a server that starts anew does not ask a storage again that has just failed', async () => {
  const { storage, phone, passAll, offline } = await pair()
  const { system } = phone.engine
  offline(true)
  passAll(3 * hour)
  await phone.engine.tick()
  offline(false)
  passAll(1)
  const count = storage.log.length
  const server = { ...system, host: { ...system.host, kind: 'server' as const } }
  await (await createEngine(server)).tick()
  expect(storage.log).toHaveLength(count)
})

test('a storage with an error is not asked all the time after the clock was ahead at the start', async () => {
  const { storage, phone, passAll } = await pair()
  const { system } = phone.engine
  let ahead = 24 * hour * 60_000
  const engine = await createEngine({ ...system, now: () => system.now() + ahead })
  ahead = 0
  storage.trouble = { status: 500, text: '' }
  passAll(10)
  await engine.tick()
  const count = storage.log.length
  for (const _ of [1, 2, 3]) {
    passAll(1)
    await engine.tick()
  }
  expect(storage.log).toHaveLength(count)
})

test.each([
  ['sync.now', 'before the app knows of the network', true],
  ['feeds.refresh', 'before the app knows of the network', true],
  ['sync.now', 'when none was due', false],
] as const)(
  'a round of sync that a person began (%s) %s holds the alerts of the round beside it',
  async (command, _, isAfterFlight) => {
    const { silence, phone, passAll, publish, heard, change, offline } = await pair()
    offline(isAfterFlight)
    passAll(3 * hour)
    await phone.engine.tick()
    publish('A train', 'A plane')
    await change({ name: 'Planes', spec: { terms: ['plane'] } })
    offline(false)
    passAll(1)
    await phone.engine.system.db.run('UPDATE feeds SET next_fetch_at = 0')
    const goOn = silence('storage')
    const count = phone.requests.length
    const work = phone.client.call(command, {})
    await expect.poll(() => phone.requests.length).toBeGreaterThan(count)
    const round = phone.engine.tick()
    await expect.poll(() => phone.client.call('notices.list', {})).toHaveLength(1)
    goOn()
    await Promise.all([work, round])
    await expect.poll(() => heard).toEqual(['A plane (Planes · Alpha)'])
    const state = await phone.client.call('sync.state', {})
    expect(state).toMatchObject({ at: phone.engine.system.now(), error: undefined })
  },
)

test('a long round that finds the network again brings in the change before it tells the news', async () => {
  const { silence, phone, passAll, publish, heard, change, offline } = await pair()
  await phone.engine.system.db.run('UPDATE articles SET looked_up = 0')
  passAll(hour)
  offline(true)
  const goOn = silence('pages')
  const first = phone.engine.tick()
  await expect.poll(() => phone.requests.at(-1)?.url).toContain('https://site.example')
  passAll(1)
  const count = phone.requests.length
  const second = phone.engine.tick()
  await expect.poll(() => phone.requests.length).toBeGreaterThan(count)
  await new Promise((done) => setTimeout(done, 20))
  await change({ name: 'Planes', spec: { terms: ['plane'] } })
  publish('A train', 'A plane')
  passAll(1)
  offline(false)
  goOn()
  await Promise.all([first, second])
  await expect.poll(() => heard).toEqual(['A plane (Planes · Alpha)'])
})

test('a password that the storage has refused is not sent again whenever the network is back', async () => {
  const { storage, passwords, phone, passAll, offline } = await pair()
  storage.password = 'another password'
  passAll(6)
  await phone.engine.tick()
  const count = passwords.length
  for (const _ of [1, 2]) {
    offline(true)
    passAll(2 * hour)
    await phone.engine.tick()
    offline(false)
    passAll(1)
    await phone.engine.tick()
  }
  expect((await phone.client.call('sync.state', {})).signedOut).toBe(true)
  expect(passwords).toHaveLength(count)
})

/** What the phone found at 21:30 and at 22:30, when quiet hours are from 22:15 to 07:00. */
async function untilNight(notifications: object = {}, ...options: Parameters<typeof pair>) {
  const world = await pair(...options)
  const { phone, passAll, publish } = world
  await phone.client.call('settings.update', {
    timeZone: 'Asia/Kolkata',
    notifications: { quiet: true, quietFrom: '22:15', quietTo: '07:00', ...notifications },
  })
  // It is 17:30 there.
  passAll(4 * hour)
  publish('A day train')
  await phone.engine.tick()
  passAll(hour)
  publish('A night train', 'A day train')
  await phone.engine.tick()
  return world
}
const hidden = { id: 'hidden', kind: 'mute', name: 'Trains', spec: { terms: ['train'] } }
const paused = { enabled: false }
const settle = async () => {
  for (let step = 0; step < 100; step++) await new Promise((done) => setImmediate(done))
}
const story = 'The night train from Vienna to Paris stops running in December'
const early = 'A day train: new'
const both = ['A night train: new', early]
test.each([
  ['that waits for the morning does not ring when it was paused', {}, paused, 6, [early]],
  ['that waits for the morning does not ring beside a new filter', {}, hidden, 6, [early]],
  ['does not ring after a night without a network when it was paused', {}, paused, 12, [early]],
  ['that rang at night stays when it was paused', { alertsAnytime: true }, paused, 6, both],
  ['that rang at night stays beside a new filter', { alertsAnytime: true }, hidden, 6, both],
])('an alert %s on another device', async (_, choices, rule, hours, notices) => {
  const { phone, passAll, change, offline, listed } = await untilNight(choices)
  offline(true)
  passAll(6)
  await change(rule)
  passAll(hours * hour)
  offline(false)
  await phone.engine.tick()
  expect(await listed()).toEqual(notices)
})

test('an alert that rang stays when it was paused elsewhere, where quiet hours began at the same time', async () => {
  const { laptop, phone, passAll, change, listed } = await untilNight({ quiet: false })
  passAll(6)
  const notifications = { quiet: true, quietFrom: '20:00', quietTo: '07:00' }
  await laptop.client.call('settings.update', { notifications })
  await change(paused)
  await phone.engine.tick()
  expect((await phone.client.call('settings.get', {})).notifications).toMatchObject(notifications)
  expect(await listed()).toEqual(both)
})

test.each([
  ['paused and switched on again', paused, { enabled: true }],
  [
    'given other words and the old ones again',
    { spec: { terms: ['boat'] } },
    { spec: { terms: ['train'] } },
  ],
])('an alert that was %s in the same night rings in the morning', async (_, first, second) => {
  const { phone, passAll, change, listed } = await untilNight()
  for (const rule of [first, second]) {
    passAll(6)
    await change(rule)
    await phone.engine.tick()
    expect(await listed()).toEqual(rule === first ? [early] : both)
  }
})

test('an alert that a filter hides at night comes back only without that filter', async () => {
  const { phone, passAll, change, listed } = await untilNight()
  for (const [rule, notices] of [
    [hidden, [early]],
    [{ name: 'Railway' }, [early]],
    [{ ...hidden, enabled: false }, both],
  ] as const) {
    passAll(6)
    await change(rule)
    await phone.engine.tick()
    expect(await listed()).toEqual(notices)
  }
})

test.each([
  ['in the next evening', 24 * hour, undefined],
  ['in the early morning of another time zone', 12 * hour, 'Europe/Vienna'],
  ['in the late morning of another time zone', 16 * hour, 'Europe/Vienna'],
  ['in the evening of another time zone', 10 * hour, 'America/New_York'],
])(
  'an alert that waits for the morning does not ring when it was paused and the phone is back %s',
  async (_, minutes, timeZone) => {
    const { phone, passAll, change, offline, listed } = await untilNight()
    offline(true)
    passAll(6)
    await change(paused)
    passAll(minutes)
    offline(false)
    // The app does this before its first round there.
    if (timeZone) await phone.client.call('settings.update', { timeZone })
    await phone.engine.tick()
    expect(await listed()).toEqual([early])
  },
)

test.each([
  ['is taken back when the last round was at 06:57', 1, [early], false],
  ['stays when it rang at 07:00', 4, both, false],
  ['stays when it rang in a short round at 07:00', 4, both, true],
])(
  'an alert of the night that was paused in the morning %s',
  async (_, rounds, notices, isShort) => {
    const { phone, passAll, change, listed } = await untilNight()
    passAll(8 * hour + 26)
    for (let round = 0; round < rounds; round++) {
      passAll(1)
      await phone.engine.tick(isShort)
    }
    passAll(20)
    await change(paused)
    passAll(10)
    await phone.engine.tick()
    expect(await listed()).toEqual(notices)
  },
)

test('an alert that waits for the morning on a server does not ring when it was paused elsewhere', async () => {
  const world = await untilNight({}, undefined, {}, { kind: 'server' })
  const { phone, passAll, change, listed } = world
  passAll(6)
  await change(paused)
  await phone.engine.tick()
  expect(await listed()).toEqual([early])
})

test('an alert that rang in the morning without a network stays when it was paused elsewhere', async () => {
  const { phone, passAll, change, offline, listed } = await untilNight()
  offline(true)
  passAll(6)
  await change(paused)
  for (let count = 0; count < 24; count++) {
    passAll(hour)
    await phone.engine.tick()
  }
  offline(false)
  passAll(6)
  await phone.engine.tick()
  expect(await listed()).toEqual(both)
})

test('an alert of the night does not ring beside a slow sync in the morning that brings its pause', async () => {
  const { silence, phone, passAll, change, offline, listed } = await untilNight()
  offline(true)
  passAll(6)
  await change(paused)
  passAll(12 * hour)
  offline(false)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  onTestFinished(() => void vi.useRealTimers())
  const goOn = silence('file')
  const round = phone.engine.tick()
  await settle()
  await vi.advanceTimersByTimeAsync(40_000)
  await settle()
  goOn()
  await round
  expect(await listed()).toEqual([early])
})

test.each([
  ['a filter was added', () => hidden, () => ({ ...hidden, enabled: false })],
  ['its feed was removed', undefined, undefined],
])(
  'an alert of the night rings in the morning when %s elsewhere for a moment',
  async (_, first, second) => {
    const { laptop, phone, passAll, change, listed } = await untilNight()
    const { feeds } = await laptop.client.call('feeds.list', {})
    const id = feeds.find(({ title }) => title === 'Alpha')?.id ?? ''
    for (const isGone of [true, false]) {
      passAll(6)
      const rule = isGone ? first : second
      if (!rule) await laptop.client.call(isGone ? 'feeds.remove' : 'feeds.restore', { id })
      await (rule ? change(rule()) : laptop.client.call('sync.now', {}))
      await phone.engine.tick()
      expect(await listed()).toEqual(isGone ? [early] : both)
    }
  },
)

test('after a flight, an alert rings for an article that a filter hides no longer', async () => {
  const { phone, passAll, publish, heard, change } = await pair()
  passAll(hour)
  await change(hidden)
  passAll(6)
  await phone.engine.tick()
  passAll(hour)
  await change({ ...hidden, spec: { terms: ['night train'] } })
  passAll(2 * hour)
  publish('A night train', 'A train')
  await phone.engine.tick()
  await expect.poll(() => heard).toEqual(['A train (Trains · Alpha)'])
})

test.each([
  [
    'a new filter hides the first',
    { id: 'late', kind: 'mute', name: 'Late', spec: { terms: ['late'] } },
    [],
  ],
  ['more of them may ring', { spec: { maxPerDay: 5 } }, ['A late train: new']],
])(
  'at night, an alert over the maximum of the day rings in the morning when %s',
  async (_, rule, others) => {
    const { phone, passAll, publish, change, listed } = await untilNight({}, undefined, {
      maxPerDay: 2,
    })
    await phone.client.call('notices.see', {})
    passAll(24 * hour)
    publish('A late train', 'A train', 'A slow train', 'A night train', 'A day train')
    await phone.engine.tick()
    const some = async () =>
      (await listed()).filter((one) => !both.some((old) => old.startsWith(one.split(':')[0] ?? '')))
    expect(await some()).toEqual(['A late train: new', 'A train: new', 'A slow train: held'])
    passAll(6)
    await change(rule)
    await phone.engine.tick()
    expect(await some()).toEqual([...others, 'A train: new', 'A slow train: new'])
  },
)

test('an alert waits for the morning although the storage has been at its daily limit since the evening', async () => {
  const { phone, passAll, publish, change, listed } = await untilNight({ quietFrom: '22:36' })
  const { db, now } = phone.engine.system
  await db.run(
    "UPDATE settings SET value = json_set(value, '$.limitedUntil', ?) WHERE key = 'device:sync'",
    [now() + 20 * 60_000],
  )
  // It is 22:37.
  passAll(7)
  publish('A late train', 'A night train', 'A day train')
  await db.run('UPDATE feeds SET next_fetch_at = 0')
  await phone.engine.tick()
  expect(await listed()).toEqual(['A late train: new', ...both])
  passAll(15)
  await change(paused)
  await phone.engine.tick()
  expect(await listed()).toEqual(both)
})

test('an alert that rang stays, also when the last answer of the storage is from another night', async () => {
  const { storage, phone, passAll, publish, listed, change } = await untilNight()
  storage.password = 'another password'
  passAll(6)
  await phone.engine.tick()
  expect((await phone.client.call('sync.state', {})).signedOut).toBe(true)
  passAll(12 * hour)
  publish('A morning train')
  await phone.engine.tick()
  storage.password = place.password
  await change(paused)
  // It is morning again.
  passAll(22 * hour)
  await phone.engine.tick()
  expect((await phone.client.call('sync.state', {})).signedOut).toBeUndefined()
  expect(await listed()).toEqual(['A morning train: new', ...both])
})

test('an article takes the place of one that a new filter hides, up to the maximum of the day', async () => {
  const { phone, passAll, publish, heard, listed, change } = await pair(undefined, { maxPerDay: 1 })
  passAll(hour)
  await change({ id: 'night', kind: 'mute', name: 'Night', spec: { terms: ['night'] } })
  passAll(2 * hour)
  publish('A night train', 'A train')
  await phone.engine.tick()
  await expect.poll(() => heard).toEqual(['A train (Trains · Alpha)'])
  expect(await listed()).toEqual(['A train: new'])
})

test.each([
  ['rings', false, ['A night train: new', 'A train: new']],
  ['only is in the list when it was read there', true, ['A night train: new', 'A train: seen']],
])('an alert over the maximum of the day that was raised elsewhere %s', async (_, isRead, all) => {
  const world = await pair(undefined, { maxPerDay: 1 })
  const { laptop, phone, passAll, publish, heard, listed, change } = world
  passAll(hour)
  publish('A night train', 'A train')
  if (isRead) {
    await laptop.engine.tick()
    const { articles } = await laptop.client.call('articles.list', {})
    const ids = articles.filter(({ title }) => title === 'A train').map(({ id }) => id)
    await laptop.client.call('articles.mark', { ids, read: true })
  }
  await change({ spec: { maxPerDay: 5 } })
  passAll(hour)
  await phone.engine.tick()
  await expect.poll(() => heard).toHaveLength(isRead ? 1 : 2)
  expect((await listed()).toSorted()).toEqual(all)
})

test('an alert with other words says the title that an AI wrote on another device', async () => {
  const { laptop, phone, passAll, publish, heard, change } = await pair()
  passAll(hour)
  await change({ name: 'Planes', spec: { terms: ['plane'] } })
  publish('Ein Flugzeug')
  await laptop.engine.tick()
  await writeTitle(laptop, 'Ein Flugzeug', 'A plane')
  passAll(hour)
  await phone.engine.tick()
  await expect.poll(() => heard).toEqual(['A plane (Planes · Alpha)'])
})

test('a filter hides an alert because of a title that an AI wrote on another device', async () => {
  const { silence, laptop, phone, passAll, publish, heard, listed, change } = await pair()
  passAll(hour)
  await change({ id: 'night', kind: 'mute', name: 'Night', spec: { terms: ['night'] } })
  passAll(6)
  await phone.engine.tick()
  passAll(hour)
  publish('A train')
  await laptop.engine.tick()
  await writeTitle(laptop, 'A train', 'Through the night')
  passAll(hour)
  const goOn = silence('storage')
  const round = phone.engine.tick()
  await expect.poll(() => phone.client.call('notices.list', {})).toHaveLength(1)
  goOn()
  await round
  expect(heard).toEqual([])
  expect(await listed()).toEqual([])
})

test('the same story from another feed rings when a filter hides the first article', async () => {
  const { pages, laptop, phone, passAll, heard, change } = await pair()
  const { feeds } = await laptop.client.call('feeds.list', {})
  const feed = feeds.find(({ title }) => title === 'Alpha')?.id
  passAll(hour)
  await change({
    id: 'some',
    kind: 'mute',
    name: 'Alpha',
    spec: { feeds: [feed], terms: ['train'] },
  })
  passAll(hour)
  pages[alpha] = rss('Alpha', [{ title: story, age: 2 }, { title: 'One' }])
  pages[beta] = rss('Beta', [{ title: story, age: 1 }])
  await phone.engine.system.db.run('UPDATE feeds SET next_fetch_at = 0')
  await phone.engine.tick()
  await expect.poll(() => heard).toEqual([`${story} (Trains · Beta)`])
})

test('an old article that a feed shows only now is no news for an alert with other words', async () => {
  const { pages, phone, passAll, heard, listed, change } = await pair()
  await phone.client.call('settings.update', { keepDays: 0 })
  passAll(hour)
  await change({ name: 'Planes', spec: { terms: ['plane'] } })
  passAll(hour)
  pages[alpha] = rss('Alpha', [{ title: 'An old plane', age: 200 * 24 }, { title: 'One' }])
  await phone.engine.tick()
  const { articles } = await phone.client.call('articles.list', {})
  expect(articles.map(({ title }) => title)).toContain('An old plane')
  expect(heard).toEqual([])
  expect(await listed()).toEqual([])
})

test('an alert for a folder does not ring for a feed that has left it on another device', async () => {
  const { laptop, phone, passAll, publish, heard, change } = await pair()
  passAll(1)
  const { id: folder } = await laptop.client.call('folders.add', { name: 'Rail' })
  const { feeds } = await laptop.client.call('feeds.list', {})
  const id = feeds.find(({ title }) => title === 'Alpha')?.id ?? ''
  await laptop.client.call('feeds.update', { id, folderId: folder })
  await change({ spec: { folders: [folder] } })
  passAll(hour)
  publish('A fast train')
  await phone.engine.tick()
  await expect.poll(() => heard).toEqual(['A fast train (Trains · Alpha)'])
  await laptop.client.call('feeds.update', { id, folderId: null })
  await laptop.client.call('sync.now', {})
  passAll(2 * hour)
  publish('A slow train', 'A fast train')
  await phone.engine.tick()
  expect(heard).toHaveLength(1)
})

test('a round of sync that hangs since the network was gone gives way to one that brings the change', async () => {
  const { silence, phone, passAll, publish, heard, change, offline } = await pair()
  passAll(6)
  const end = silence('storage')
  const first = phone.engine.tick()
  await expect.poll(() => phone.requests.at(-1)?.url).toContain(place.url)
  offline(true)
  passAll(3 * hour)
  const second = phone.engine.tick()
  const errors = async () =>
    (await phone.client.call('feeds.list', {})).feeds.filter(({ error }) => error)
  await expect.poll(errors).not.toEqual([])
  await change({ name: 'Planes', spec: { terms: ['plane'] } })
  publish('A train', 'A plane')
  offline(false)
  passAll(1)
  const third = phone.engine.tick()
  await expect.poll(() => phone.client.call('notices.list', {})).toHaveLength(1)
  expect(heard).toEqual([])
  end(new TypeError('fetch failed'))
  await Promise.all([first, second, third])
  await expect.poll(() => heard).toEqual(['A plane (Planes · Alpha)'])
})

test.each([true, false])(
  'a round of sync that breaks off after a night gives way to one that brings the change (short round: %s)',
  async (isShort) => {
    const { silence, phone, passAll, publish, heard, change } = await pair()
    passAll(6)
    const end = silence('storage')
    const first = phone.engine.tick()
    await expect.poll(() => phone.requests.at(-1)?.url).toContain(place.url)
    passAll(8 * hour)
    await change({ name: 'Planes', spec: { terms: ['plane'] } })
    publish('A train', 'A plane')
    const second = phone.engine.tick(isShort)
    await expect.poll(() => phone.client.call('notices.list', {})).toHaveLength(1)
    end(new TypeError('fetch failed'))
    await Promise.all([first, second])
    await expect.poll(() => heard).toEqual(['A plane (Planes · Alpha)'])
  },
)

test('whoever looks for news by hand hears only of the alert as it is now, and of nothing old in another feed', async () => {
  const { silence, pages, phone, passAll, publish, heard, change } = await pair()
  passAll(hour)
  await change({ name: 'Planes', spec: { terms: ['plane'] } })
  publish('A train', 'A plane')
  passAll(hour)
  const end = silence('storage')
  await phone.client.call('feeds.refresh', {})
  Object.assign(pages, {
    'https://gamma.example/feed': rss('Gamma', [{ title: 'One more plane' }]),
  })
  await phone.client.call('feeds.add', { url: 'https://gamma.example/feed' })
  expect(heard).toEqual([])
  end()
  await expect.poll(() => heard).toEqual(['A plane (Planes · Alpha)'])
})

test('an alert counts for private emails also when an assistant starts the sync, and asks no AI about them', async () => {
  const { phone, id } = await pair()
  const context = forUser(phone.engine.system, 'local')
  const { db, now } = context
  const mail = 'mail-abcdefghijklmnopqrstuvwx-1'
  await db.batch([
    {
      sql: "INSERT INTO feeds (id, url, fetch_url, title, mail) VALUES (?, ?, ?, 'Inbox', '{}')",
      params: [mail, mail, mail],
    },
    {
      sql: 'INSERT INTO subscriptions (user_id, feed_id, added_at, updated_at) VALUES (?, ?, 1, 1)',
      params: ['local', mail],
    },
    ...['Your train is late', 'The next train'].flatMap((title) => [
      {
        sql: `INSERT INTO articles (id, feed_id, guid, url, title, excerpt, content, tags, words, published_at, fetched_at, story_id, terms)
          VALUES (?, ?, ?, '', ?, '', '', '[]', 4, ?, ?, ?, '|')`,
        params: [title, mail, title, title, now(), now(), title],
      },
      indexStatement(title, title, '', ''),
    ]),
    noticeStatement({
      userId: 'local',
      kind: 'alert',
      title: 'Your train is late',
      body: 'Trains · Inbox',
      articleId: 'Your train is late',
      ruleId: id,
      status: 'new',
      now: now(),
    }),
  ])
  await phone.client.call('rules.save', { id, name: 'Railway', spec: { question: 'Is it late?' } })
  const settings = await phone.client.call('settings.get', {})
  const others = { ...context, isForOthers: true }
  await followAlerts(others, new Map([[id, undefined]]), settings, now())
  const about = { status: 'new', body: 'Railway · Inbox' }
  expect(await phone.client.call('notices.list', {})).toMatchObject([about, about])
})

test('an alert that rang before its change arrives stays as it was, and does not ring again', async () => {
  const { phone, passAll, publish, heard, laptop, id } = await pair()
  const rules = {
    'A night train': { name: 'Railway' },
    'A slow train': { spec: { question: 'Is it slow?' } },
    'A fast train': { spec: { terms: ['plane'], question: undefined } },
  }
  for (const [title, rule] of Object.entries(rules)) {
    passAll(hour)
    await laptop.client.call('rules.save', { id, ...rule })
    // The laptop has not told the others yet.
    publish(title)
    await phone.engine.tick()
    await expect.poll(() => heard.at(-1)).toContain(title)
    await laptop.client.call('sync.now', {})
    passAll(6)
    await phone.engine.tick()
  }
  expect(heard).toEqual([
    'A night train (Trains · Alpha)',
    'A slow train (Railway · Alpha)',
    'A fast train (Railway · Alpha)',
  ])
  expect(await phone.client.call('notices.list', { status: 'new' })).toHaveLength(3)
})

test('an alert with another name still finds its word at the end of a long text', async () => {
  const { pages, phone, passAll, heard, change } = await pair()
  const text = '<p><a href="https://site.example/a-long-address-for-each-link">One</a></p>'.repeat(
    600,
  )
  passAll(hour)
  await change({ name: 'Railway' })
  passAll(hour)
  pages[alpha] = rss('Alpha', [{ title: 'A letter', text: `${text}<p>The train is late.</p>` }])
  await phone.engine.tick()
  await expect.poll(() => heard).toEqual(['A letter (Railway · Alpha)'])
})

test('an old article that someone bookmarked on another device is no news for an alert from there', async () => {
  const { pages, laptop, phone, passAll, publish, heard, change } = await pair()
  passAll(hour)
  pages[alpha] = rss('Alpha', [{ title: 'An old plane', age: 20 * 24 }, { title: 'One' }])
  await laptop.engine.tick()
  const { articles } = await laptop.client.call('articles.list', {})
  const ids = articles.filter(({ title }) => title === 'An old plane').map(({ id }) => id)
  await laptop.client.call('articles.mark', { ids, bookmarked: true })
  passAll(hour)
  await change({ name: 'Planes', spec: { terms: ['plane'] } })
  publish('A plane')
  await phone.engine.tick()
  await expect.poll(() => heard).toEqual(['A plane (Planes · Alpha)'])
  expect(await phone.client.call('articles.list', { view: 'bookmarks' })).toMatchObject({
    articles: [{ title: 'An old plane' }],
  })
})

test.each([
  [
    'another alert',
    { name: 'Planes', spec: { terms: ['plane'] } },
    ['A plane: new'],
    ['A train', 'A plane', 'One'],
  ],
  ['a filter', { kind: 'mute' }, [], ['A plane', 'One']],
])(
  'an alert that becomes %s while its news are being stored counts as it is then',
  async (_, rule, notices, titles) => {
    const { laptop, phone, passAll, publish, listed, change } = await pair()
    passAll(hour)
    await change(rule)
    const rules = await laptop.client.call('rules.list', {})
    passAll(2 * hour)
    let sync: Promise<unknown> | undefined
    publish('A train', 'A plane')
    const { db } = phone.engine.system
    const { batch } = db
    db.batch = async (statements) => {
      if (statements.some(({ sql }) => sql.includes('INTO articles '))) {
        db.batch = batch
        sync = phone.client.call('sync.now', {})
        await expect.poll(() => phone.client.call('rules.list', {})).toEqual(rules)
      }
      return batch.call(db, statements)
    }
    const [feed] = (await phone.client.call('feeds.list', {})).feeds
    await phone.client.call('feeds.refresh', { id: feed?.id })
    await sync
    expect(await listed()).toEqual(notices)
    const { articles } = await phone.client.call('articles.list', {})
    expect(articles.map(({ title }) => title).toSorted()).toEqual(titles.toSorted())
  },
)

/** As if its AI had done so. */
async function writeTitle(
  { client, engine: { system } }: World['laptop'],
  old: string,
  title: string,
) {
  await system.db.run(
    `INSERT INTO ai_texts (user_id, article_id, title, model, prompt, created_at)
      SELECT 'local', id, ?, 'm', 'p', ? FROM articles WHERE title = ?`,
    [title, system.now(), old],
  )
  await client.call('sync.now', {})
}

/** An alert with a question, and an AI that says yes to trains and no to fast ones. */
const asking: Parameters<typeof pair> = [
  ({ messages }) => {
    const asked = JSON.stringify(messages)
    return asked.includes('Question: ')
      ? `{"article_0": ${asked.includes('Is it fast?') ? 0.1 : 0.9}}`
      : '[]'
  },
  { question: 'Is it a train?' },
]
const custom = { provider: 'custom', baseUrl: 'https://ai.example/v1', key: 'k' } as const
const questionsIn = (bodies: unknown[]) => JSON.stringify(bodies).match(/Question: [^\\"]*/g) ?? []

/** Whether the question is on its way. The round has synced before that. */
const isAsking = async ({ engine }: World['phone']) => {
  await new Promise((done) => setTimeout(done, 20))
  const rows = await engine.system.db.all("SELECT 1 FROM notices WHERE status = 'asking'")
  return rows.length === 1
}

test('an AI is asked the question of an alert as it is now, and the same one only once', async () => {
  const world = await pair(...asking)
  const { phone, laptop, passAll, publish, heard, listed, change, bodies } = world
  await phone.client.call('ai.connect', custom)
  const questions = () => questionsIn(bodies)
  // Another name changes nothing about the answer.
  passAll(hour)
  await laptop.client.call('rules.save', { id: world.id, name: 'Railway' })
  publish('A train')
  await phone.engine.tick()
  passAll(6)
  await laptop.client.call('sync.now', {})
  await phone.engine.tick()
  expect(questions()).toEqual(['Question: Is it a train?'])
  expect(heard).toEqual(['A train (Trains · Alpha)'])

  passAll(hour)
  await change({ spec: { question: 'Is it fast?' } })
  passAll(hour)
  publish('A slow train')
  await phone.engine.tick()
  expect(questions().slice(1)).toEqual(['Question: Is it fast?'])
  expect(heard).toHaveLength(1)
  expect(await listed()).toEqual(['A train: new'])
})

test.each([
  ['another name', { name: 'Railway' }, asking[1], 'Is it a train?', 1],
  ['its first question', { spec: { question: 'Is it fast?' } }, {}, 'Is it fast?', 0],
])(
  'an alert that got %s on another device rings only after an AI said yes',
  async (_, rule, spec, question, count) => {
    const { phone, passAll, publish, heard, change, bodies } = await pair(asking[0], spec)
    await phone.client.call('ai.connect', custom)
    passAll(hour)
    await change(rule)
    passAll(2 * hour)
    publish('A train')
    await phone.engine.tick()
    expect(questionsIn(bodies)).toEqual([`Question: ${question}`])
    expect(heard).toHaveLength(count)
  },
)

test.each([
  ['with other words', { name: 'Planes', spec: { terms: ['plane'] } }, 1],
  ['with another question', { spec: { question: 'Is it fast?' } }, 2],
])(
  'an alert %s does not ring because an AI said yes to its old question after that',
  async (_, rule, count) => {
    const { silence, laptop, phone, passAll, publish, heard, change, bodies } = await pair(
      ...asking,
    )
    await phone.client.call('ai.connect', custom)
    passAll(hour)
    publish('A train')
    const answer = silence('ai')
    const first = phone.engine.tick()
    await expect.poll(() => isAsking(phone)).toBe(true)
    passAll(6)
    await change(rule)
    const second = phone.engine.tick()
    const rules = await laptop.client.call('rules.list', {})
    await expect.poll(() => phone.client.call('rules.list', {})).toEqual(rules)
    answer()
    await Promise.all([first, second])
    await phone.engine.tick()
    expect(questionsIn(bodies)).toHaveLength(count)
    expect(heard).toEqual([])
  },
)

test.each([
  ['yes rings', 'Is it a train?', ['A train: new'], ['A train (Railway · Alpha)']],
  ['no does not ring', 'Is it fast?', [], []],
])(
  'an alert to which an AI said %s with another name, without asking again',
  async (_, question, all, rung) => {
    const world = await pair(asking[0], { question })
    const { silence, phone, passAll, publish, heard, change, bodies, listed } = world
    await phone.client.call('ai.connect', custom)
    passAll(hour)
    await change({ name: 'Railway' })
    passAll(hour)
    publish('A train')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    onTestFinished(() => void vi.useRealTimers())
    const goOn = silence('storage')
    const round = phone.engine.tick()
    const { db } = phone.engine.system
    await expect.poll(() => db.all('SELECT 1 FROM notices')).toHaveLength(1)
    // The AI does not wait longer for a slow storage.
    await vi.advanceTimersByTimeAsync(31_000)
    await expect.poll(() => db.all("SELECT 1 FROM notices WHERE status = 'asking'")).toEqual([])
    expect(await listed()).toEqual(all)
    expect(heard).toEqual([])
    goOn()
    await round
    await expect.poll(() => heard).toEqual(rung)
    passAll(6)
    await phone.engine.tick()
    expect(questionsIn(bodies)).toHaveLength(1)
  },
)

test('an alert that waits for an AI and is a filter now does not ring', async () => {
  const { silence, phone, passAll, publish, heard, change, bodies } = await pair(...asking)
  await phone.client.call('ai.connect', custom)
  passAll(hour)
  publish('A train')
  const answer = silence('ai')
  const rounds = [phone.engine.tick()]
  await expect.poll(() => isAsking(phone)).toBe(true)
  passAll(6)
  await change({ kind: 'mute', name: 'Boats', spec: { terms: ['boat'] } })
  rounds.push(phone.engine.tick())
  await expect.poll(() => phone.client.call('rules.list', {})).toMatchObject([{ kind: 'mute' }])
  answer()
  await Promise.all(rounds)
  passAll(6)
  await phone.engine.tick()
  expect(questionsIn(bodies)).toHaveLength(1)
  expect(heard).toEqual([])
})

test('an alert to which an AI says yes only at night waits for the morning', async () => {
  const { silence, phone, passAll, publish, change, listed } = await untilNight({}, ...asking)
  await phone.client.call('ai.connect', custom)
  passAll(20 * hour)
  publish('A late train', 'A night train', 'A day train')
  // At half past six in the evening, the AI does not answer.
  const gone = silence('ai')
  const round = phone.engine.tick()
  await expect.poll(() => isAsking(phone)).toBe(true)
  gone(new TypeError('fetch failed'))
  await round
  passAll(5 * hour)
  await phone.engine.tick()
  await expect.poll(listed).toEqual(['A late train: new', ...both])
  passAll(6)
  await change(paused)
  await phone.engine.tick()
  expect(await listed()).toEqual(both)
})

test('a service gets no old alert to which an AI says yes only after days', async () => {
  const { silence, phone, passAll, publish, listed } = await pair(...asking)
  await phone.client.call('ai.connect', custom)
  await phone.client.call('connections.save', {
    connector: 'webhook',
    values: { url: messages },
    sends: { bookmarks: false, summaries: false, alerts: true, news: false },
    test: false,
  })
  passAll(hour)
  publish('A train')
  const gone = silence('ai')
  const round = phone.engine.tick()
  await expect.poll(() => isAsking(phone)).toBe(true)
  gone(new TypeError('fetch failed'))
  await round
  passAll(48 * hour)
  for (const _ of [1, 2]) await phone.engine.tick()
  expect(await listed()).toEqual(['A train: new'])
  expect(phone.requests.map(({ url }) => url)).not.toContain(messages)
})

test.each([5, 40])(
  'an alert that an AI has not answered before a flight does not ring beside a sync of %i seconds that brings its pause',
  async (seconds) => {
    const { silence, phone, passAll, publish, heard, listed, change } = await pair(...asking)
    await phone.client.call('ai.connect', custom)
    passAll(hour)
    publish('A train')
    const gone = silence('ai')
    const first = phone.engine.tick()
    await expect.poll(() => isAsking(phone)).toBe(true)
    gone(new TypeError('fetch failed'))
    await first
    passAll(hour)
    await change(paused)
    passAll(3 * hour)
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    onTestFinished(() => void vi.useRealTimers())
    const goOn = silence('storage')
    const round = phone.engine.tick()
    await settle()
    await vi.advanceTimersByTimeAsync(seconds * 1000)
    await settle()
    goOn()
    await round
    expect(heard).toEqual([])
    expect(await listed()).toEqual([])
  },
)

test('an AI is asked about an alert that did not fit for a while in the same night', async () => {
  const world = await untilNight({}, ...asking)
  const { silence, phone, passAll, publish, change, listed, bodies } = world
  await phone.client.call('ai.connect', custom)
  passAll(hour)
  publish('A late train')
  const answer = silence('ai')
  const rounds = [phone.engine.tick()]
  await expect.poll(() => isAsking(phone)).toBe(true)
  for (const terms of [['boat'], ['late']]) {
    passAll(6)
    await change({ spec: { terms } })
    rounds.push(phone.engine.tick())
    await expect.poll(() => isAsking(phone)).toBe(terms[0] === 'late')
  }
  answer()
  await Promise.all(rounds)
  passAll(6)
  await phone.engine.tick()
  expect(questionsIn(bodies).length).toBeGreaterThan(0)
  await expect.poll(listed).toEqual(['A late train: new', early])
})

test('an alert that rang when the clock was ahead does not ring again with another question', async () => {
  const { phone, passAll, publish, heard, change } = await pair(...asking)
  await phone.client.call('ai.connect', custom)
  passAll(hour)
  phone.pass(5 * hour)
  publish('A train')
  await phone.engine.tick()
  await expect.poll(() => heard).toHaveLength(1)
  phone.pass(-5 * hour)
  passAll(hour)
  for (const rule of [{ spec: { question: 'Is it really a train?' } }, hidden]) {
    await change(rule)
    passAll(6)
    await phone.engine.tick()
    expect(await phone.client.call('notices.list', { status: 'new' })).toHaveLength(1)
  }
  expect(heard).toHaveLength(1)
})

test('an alert that waits for an AI goes on after it was paused on another device', async () => {
  const { silence, phone, passAll, publish, heard, change } = await pair(...asking)
  await phone.client.call('ai.connect', custom)
  passAll(hour)
  publish('A train')
  const answer = silence('ai')
  const rounds = [phone.engine.tick()]
  await expect.poll(() => isAsking(phone)).toBe(true)
  for (const enabled of [false, true]) {
    passAll(6)
    await change({ enabled })
    rounds.push(phone.engine.tick())
    await expect.poll(() => phone.client.call('rules.list', {})).toMatchObject([{ enabled }])
  }
  answer()
  await Promise.all(rounds)
  await expect.poll(() => heard).toEqual(['A train (Trains · Alpha)'])
})

test.each([
  [true, 15],
  [false, 80],
])(
  'a storage and a service that give no answer hold up no alert (short round: %s)',
  async (isShort, seconds) => {
    const { silence, phone, passAll, publish, heard } = await pair()
    await phone.client.call('connections.save', {
      connector: 'webhook',
      values: { url: messages },
      sends: { bookmarks: false, summaries: false, alerts: true, news: false },
      test: false,
    })
    passAll(2 * hour)
    publish('A train')
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
    onTestFinished(() => void vi.useRealTimers())
    const goOn = [silence('storage'), silence('messages')]
    const round = phone.engine.tick(isShort)
    await expect.poll(() => phone.client.call('notices.list', {})).toHaveLength(1)
    expect(heard).toEqual([])
    await vi.advanceTimersByTimeAsync(seconds * 1000)
    await expect.poll(() => heard).toEqual(['A train (Trains · Alpha)'])
    for (const end of goOn) end()
    await round
  },
)

test('the silent storage of one person holds up no alert of someone else on the same server', async () => {
  const storage = createWebdav()
  const { engine, pages, pass } = await setup(
    { [alpha]: rss('Alpha', [{ title: 'One' }]) },
    {},
    storage.http,
  )
  const [ada, ben] = [engine.client('ada'), engine.client('ben')]
  for (const { call } of [ada, ben]) {
    await call('feeds.add', { url: alpha })
    await call('rules.save', { kind: 'alert', name: 'Trains', spec: { terms: ['train'] } })
  }
  await ada.call('sync.connect', place)
  await engine.tick()
  pass(2 * hour)
  pages[alpha] = rss('Alpha', [{ title: 'A train' }, { title: 'One' }])
  const { promise, resolve } = Promise.withResolvers<void>()
  storage.pause = promise
  const round = engine.tick()
  const alerts = (one: typeof ada) => one.call('notices.list', { status: 'new' })
  await expect.poll(() => ada.call('notices.list', {})).toHaveLength(1)
  await expect.poll(() => alerts(ben)).toHaveLength(1)
  expect(await alerts(ada)).toEqual([])
  resolve()
  await round
  expect(await alerts(ada)).toHaveLength(1)
})

test('a phone that ends its round after some minutes first waits for a sync that is under way', async () => {
  const world = await pair(undefined, {}, { wakesRarely: true })
  const { silence, phone, passAll, publish, heard, change } = world
  await phone.client.call('settings.update', { notifications: { enabled: true, everyMinutes: 15 } })
  await phone.engine.tick()
  passAll(2 * hour)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  onTestFinished(() => void vi.useRealTimers())
  await phone.engine.system.db.run('UPDATE feeds SET next_fetch_at = 0')
  const goOn = silence('beta')
  publish('A train')
  const round = phone.engine.tick()
  await expect.poll(() => heard).toHaveLength(1)
  // An iPhone puts the app to sleep in the middle of it.
  passAll(hour)
  await change({ name: 'Railway' })
  const answer = silence('storage')
  const count = phone.requests.length
  await vi.advanceTimersByTimeAsync(3 * 60_000)
  await expect.poll(() => phone.requests.length).toBeGreaterThan(count)
  await vi.advanceTimersByTimeAsync(20_000)
  const news = async () =>
    (await phone.client.call('notices.list', {})).filter(({ kind }) => kind === 'news')
  expect(await news()).toEqual([])
  answer()
  await expect.poll(news).toHaveLength(1)
  goOn()
  await round
})

test.each([
  ['', false],
  [' that finds the network', true],
])('a round%s ends when all is synced, because a hidden app tells only then', async (_, isBack) => {
  const { silence, phone, passAll, publish, change, offline } = await pair()
  offline(isBack)
  passAll(3 * hour)
  if (isBack) await phone.engine.tick()
  publish('A train')
  await change({ name: 'Railway' })
  offline(false)
  passAll(1)
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'], shouldAdvanceTime: true })
  onTestFinished(() => void vi.useRealTimers())
  const goOn = silence('file')
  const answer = silence('alpha')
  let isOver = false
  const round = phone.engine.tick().then(() => {
    isOver = true
  })
  // What is due at the start of the round is over before that.
  await settle()
  answer()
  await expect.poll(() => phone.client.call('notices.list', {})).toHaveLength(1)
  await vi.advanceTimersByTimeAsync(45_000)
  await settle()
  expect(isOver).toBe(false)
  // The number beside the bell says nothing of it yet either.
  const count = async () => (await phone.client.call('feeds.list', {})).alerts
  expect(await count()).toBe(0)
  goOn()
  await round
  expect(await count()).toBe(1)
  expect(await phone.client.call('notices.list', { status: 'new' })).toMatchObject([
    { body: 'Railway · Alpha' },
  ])
})

test('what the background has told while the window slept in a round of sync is no news for the window', async () => {
  const { silence, phone, passAll, publish } = await pair()
  passAll(6)
  const goOn = silence('storage')
  const round = phone.engine.tick()
  await expect.poll(() => phone.requests.at(-1)?.url).toContain(place.url)
  passAll(hour)
  publish('A train')
  await phone.client.call('feeds.refresh', {
    id: (await phone.client.call('feeds.list', {})).feeds[0]?.id,
  })
  expect(await phone.client.call('notices.list', { status: 'new' })).toHaveLength(1)
  goOn()
  await round
})

test('what was told before a round of sync stays new during it, also when the clock was ahead', async () => {
  const { silence, phone, passAll, publish } = await pair()
  passAll(2 * hour)
  publish('A train')
  await phone.engine.tick()
  const told = () => phone.client.call('notices.list', { status: 'new' })
  // If it left this list for a moment, the app would tell it once more.
  for (const minutes of [6, -hour]) {
    phone.pass(minutes)
    const goOn = silence('storage')
    const round = phone.client.call('sync.now', {})
    await new Promise((done) => setTimeout(done, 20))
    expect(await told()).toHaveLength(1)
    goOn()
    await round
  }
  expect(await told()).toHaveLength(1)
})
