import { expect, test } from 'vitest'
import { createSession, createUser, readSession } from '../src/accounts.ts'
import { type Host, type PushAddress, UserError } from '../src/index.ts'
import { noticeStatement } from '../src/notices.ts'
import { rss, setup, start } from './setup.ts'

const site = 'https://orbit.example/feed'
const minute = 60_000

/** A server with one person, and a phone. Both see a web of the same pages. */
async function pair() {
  const pages: Record<string, string> = { [site]: rss('Orbit', [{ title: 'Old one' }]) }
  const sent: { endpoint: string; message: any; isUrgent?: boolean }[] = []
  /** What the push service answers for an address. */
  const answers = new Map<string, Error | false>()
  const own = await setup(pages, {
    sendPush: async ({ endpoint }, payload, isUrgent) => {
      const answer = answers.get(endpoint)
      if (answer) throw answer
      if (answer === false) return false
      const message = JSON.parse(payload)
      if (payload !== '{}') sent.push({ endpoint, message, isUrgent })
      return true
    },
  })
  /** Someone with an account there, and the key of a phone. */
  const person = async (name: string) => {
    const userId = await createUser(own.engine.system, { name, role: 'owner' })
    const client = own.engine.client(userId, 'owner')
    await client.call('settings.update', { notifications: { quiet: false, enabled: true } })
    return { userId, client, ...(await client.call('accounts.addDevice', { name: 'Phone' })) }
  }
  const ada = await person('Ada')
  const known = new Map([[ada.key, ada]])

  const net = {
    isOff: false,
    isHeldUp: false,
    isOld: false,
    isClosed: false,
    broken: '',
    key: 'one',
  }
  let address: PushAddress | undefined
  const push: Host['push'] = {
    start: async (key) => {
      const keys = { p256dh: 'p', auth: 'a' }
      address = { endpoint: `https://push.example/${key}`, keys, service: 'ntfy' }
      return address
    },
    current: async () => address,
    stop: async () => {
      address = undefined
    },
  }
  /** What the phone has asked with its key. */
  const asked: string[] = []
  const phone = await setup(pages, { kind: 'phone', push }, (url, options) => {
    if (!/^https:\/\/(old|new)\.example\/api/.test(url)) return
    const answer = async () => {
      if (net.isOff) throw new Error('No network')
      const name = url.split('/').at(-1) ?? ''
      if (options?.headers?.Authorization) asked.push(`${new URL(url).host} ${name}`)
      if (net.isClosed) throw new UserError('Sign in first.', 401)
      if (name === net.broken) throw new Error('No answer')
      const { userId, id } = known.get(options?.headers?.Authorization?.slice(7) ?? '') ?? ada
      if (name === 'push-key') return { key: net.key }
      if (net.isOld && name === 'push.add') throw new UserError('Not with a key.', 403)
      const who = { userId, role: 'owner' as const, id, isForOthers: true }
      return own.engine.call(who, name as 'sync.exchange', JSON.parse(options?.body ?? '{}'))
    }
    const reply = (status: number, data: unknown) => ({
      ok: status === 200,
      status,
      url,
      text: JSON.stringify(data ?? null),
      headers: new Headers(),
    })
    if (net.isHeldUp)
      return Promise.resolve({ ...reply(200, null), text: '<!DOCTYPE html><title>Hotel</title>' })
    return answer().then(
      (data) => reply(200, data),
      (error) => {
        if (error instanceof UserError) return reply(error.status, { error: error.message })
        throw error
      },
    )
  })
  const pass = async (minutes: number) => {
    own.pass(minutes)
    phone.pass(minutes)
    await own.engine.tick()
    await phone.engine.tick()
  }
  const items: { title: string; age: number }[] = [{ title: 'Old one', age: 1 }]
  const write = (title: string) => {
    items.push({ title, age: (start - own.engine.system.now()) / (60 * minute) })
    pages[site] = rss('Orbit', items)
  }
  return {
    ...ada,
    server: { ...own, client: ada.client },
    phone,
    pages,
    sent,
    answers,
    asked,
    net,
    pass,
    person: async (name: string) => {
      const someone = await person(name)
      known.set(someone.key, someone)
      return someone
    },
    connect: (token = ada.key, host = 'old') =>
      phone.client.call('sync.connect', { kind: 'server', url: `https://${host}.example`, token }),
    move: (change: Partial<PushAddress>) => {
      if (address) address = { ...address, ...change }
    },
    isSignedUp: () => address !== undefined,
    write,
    /** Something new on the website, which the server finds some hours later. */
    publish: async (title: string) => {
      write(title)
      own.pass(5 * 60)
      phone.pass(5 * 60)
      await own.engine.tick()
    },
    /** Something that the server has to say. */
    tell: async (title: string, notice: Partial<Parameters<typeof noticeStatement>[0]> = {}) => {
      const { db, now } = own.engine.system
      const message = { userId: ada.userId, kind: 'alert', body: '', status: 'new' } as const
      await db.batch([noticeStatement({ ...message, now: now(), title, ...notice })])
    },
    titles: () => sent.splice(0).map(({ message }) => message.title),
    /** What the phone itself tells about new articles, the latest first. */
    ownNews: async () =>
      (await phone.client.call('notices.list', { status: 'new', limit: 100 }))
        .filter(({ kind }) => kind === 'news')
        .map(({ body }) => body),
  }
}

const rockets = { kind: 'alert', name: 'Rockets', spec: { terms: ['rocket'] } } as const

test('a server tells a phone at once, but only after someone turned that on', async () => {
  const { server, phone, sent, connect, publish, pass, titles, isSignedUp } = await pair()
  expect(await phone.client.call('push.state', {})).toEqual({ isOn: false })
  await expect(phone.client.call('push.join', {})).rejects.toThrow('Connect this phone')
  await server.client.call('settings.update', { notifications: { enabled: false } })
  await server.client.call('feeds.add', { url: site })
  await server.client.call('rules.save', rockets)
  await connect()
  expect(await phone.client.call('push.state', {})).toEqual({ server: 'old.example', isOn: false })
  await publish('A rocket starts')
  expect(sent).toEqual([])
  expect(isSignedUp()).toBe(false)

  server.pass(1)
  await phone.client.call('push.join', {})
  expect(await phone.client.call('push.state', {})).toMatchObject({ isOn: true, service: 'ntfy' })
  // What came before is no news.
  await server.engine.tick()
  expect(sent).toEqual([])

  // The setting for this phone and for browsers has nothing to do with it.
  await phone.client.call('settings.update', { notifications: { channels: [] } })
  await phone.client.call('sync.now', {})
  await publish('Another rocket lands')
  const [alert] = sent
  expect(alert).toMatchObject({
    endpoint: 'https://push.example/one',
    isUrgent: true,
    message: { kind: 'alert', title: 'Another rocket lands' },
  })
  // The phone fetches the article when someone taps on the message.
  const { articleId, feedId } = alert?.message ?? {}
  await expect(phone.client.call('articles.get', { id: articleId })).rejects.toThrow()
  await phone.client.call('push.bring', { articleId, feedId })
  expect(await phone.client.call('articles.get', { id: articleId })).toMatchObject({
    title: 'Another rocket lands',
  })
  await expect(phone.client.call('push.bring', { articleId: 'none', feedId })).rejects.toThrow(
    'has not arrived',
  )

  await pass(1)
  await phone.client.call('push.leave', {})
  expect(isSignedUp()).toBe(false)
  titles()
  await publish('A rocket explodes')
  expect(sent).toEqual([])
})

test('a phone keeps its address on the server up to date', async () => {
  const { server, phone, sent, asked, answers, net, connect, publish, pass, move, isSignedUp } =
    await pair()
  const adds = () => asked.splice(0).filter((name) => name.endsWith('push.add')).length
  await server.client.call('feeds.add', { url: site })
  await server.client.call('rules.save', rockets)
  await connect()
  await phone.client.call('push.join', {})
  expect(adds()).toBe(1)
  await pass(1)
  expect(adds()).toBe(0)
  move({ endpoint: 'https://push.example/two' })
  await pass(1)
  expect(adds()).toBe(1)
  await phone.client.call('settings.update', { timeZone: 'Asia/Tokyo' })
  await pass(1)
  expect(adds()).toBe(1)
  await pass(25 * 60)
  expect(adds()).toBe(1)
  sent.length = 0
  await publish('A rocket starts')
  expect(sent.map(({ endpoint }) => endpoint)).toEqual(['https://push.example/two'])

  // The push service says that nobody is there any more. The phone signs up again the next day.
  answers.set('https://push.example/two', false)
  await publish('Another rocket lands')
  answers.clear()
  sent.length = 0
  await publish('Rocket on fire')
  expect(sent).toEqual([])
  await pass(20 * 60)
  await publish('Rocket number four')
  expect(sent).toHaveLength(1)

  // A server that was set up anew cannot send anything to this address.
  net.key = 'two'
  await connect()
  await pass(1)
  expect(isSignedUp()).toBe(false)
  expect(await phone.client.call('push.state', {})).toMatchObject({ isOn: false })

  // With another place for syncing, the server has nothing to say here.
  await phone.client.call('push.join', {})
  asked.length = 0
  await phone.client.call('sync.disconnect', {})
  expect(isSignedUp()).toBe(false)
  expect(asked).toEqual(['old.example push.remove'])
  expect(await phone.client.call('push.state', {})).toEqual({ isOn: false })
})

test('signing up says what is wrong, and leaves nothing behind', async () => {
  const { phone, answers, net, connect, pass, isSignedUp } = await pair()
  await connect()
  const join = () => phone.client.call('push.join', {})
  net.isOld = true
  await expect(join()).rejects.toThrow('Your server is too old')
  net.isOld = false
  net.isHeldUp = true
  await expect(join()).rejects.toThrow('There is no Flugpost server at old.example.')
  net.isHeldUp = false
  const endpoint = 'https://push.example/one'
  answers.set(endpoint, new UserError('This server does not open addresses on its own network.'))
  await expect(join()).rejects.toThrow('on its own network')
  answers.set(endpoint, new TypeError('fetch failed'))
  await expect(join()).rejects.toThrow('The server cannot reach push.example.')
  expect(isSignedUp()).toBe(false)
  // This one works again in a moment.
  answers.set(endpoint, new UserError('The push service answered with error 507.', 503))
  await join()
  expect(isSignedUp()).toBe(true)
  // A new database knows nothing of it, such as after the old one was damaged.
  await phone.engine.system.db.run("DELETE FROM settings WHERE key = 'device:push'")
  await pass(1)
  expect(isSignedUp()).toBe(false)
})

test('a phone hears only from the server and the person it belongs to', async () => {
  const { client, phone, asked, net, person, connect, tell, pass, titles, isSignedUp } =
    await pair()
  const ben = await person('Ben')
  await client.call('feeds.add', { url: site })
  await connect()
  await phone.client.call('push.join', {})
  await connect(ben.key)
  await pass(1)
  titles()
  await tell('For Ben', { userId: ben.userId })
  await tell('For Ada')
  await pass(1)
  expect(titles()).toEqual(['For Ben'])

  asked.length = 0
  await connect(ben.key, 'new')
  expect(asked).toContain('old.example push.remove')
  expect(await phone.client.call('push.state', {})).toMatchObject({ isOn: false })

  // A server that was not told would still send the messages of Ben.
  await phone.client.call('push.join', {})
  net.broken = 'push.remove'
  await connect(undefined, 'new')
  expect(isSignedUp()).toBe(false)
  net.broken = ''

  // With a key that no longer counts, the phone does not ask again and again.
  await phone.client.call('push.join', {})
  net.isClosed = true
  await pass(25 * 60)
  asked.length = 0
  for (let round = 0; round < 5; round++) await pass(30)
  expect(asked).toEqual([])
  net.isClosed = false
  await connect(ben.key)

  // Without a connection, the server does not hear that nobody listens any more, and finds out by itself.
  await phone.client.call('push.join', {})
  net.isOff = true
  await phone.client.call('push.leave', {})
  await pass(15 * 24 * 60)
  await tell('For nobody', { userId: ben.userId })
  await pass(1)
  expect(titles()).toEqual([])
})

const browser = 'https://push.example/browser'
const keys = { p256dh: 'p', auth: 'a' }

/** Also a browser at the server that wants messages. */
async function pairWithBrowser() {
  const pair_ = await pair()
  const { client, userId, server, phone, connect, sent } = pair_
  await client.call('feeds.add', { url: site })
  await client.call('settings.update', { notifications: { channels: ['app', 'push'] } })
  const token = await createSession(server.engine.system, userId, 'web', 'Firefox')
  const { id } = (await readSession(server.engine.system, token)) ?? {}
  await server.engine.call({ userId, role: 'owner', id }, 'push.add', { endpoint: browser, keys })
  await connect()
  await phone.client.call('push.join', {})
  const heard = () =>
    sent.splice(0).map(({ endpoint, message }) => {
      return `${endpoint === browser ? 'browser' : 'phone'}: ${message.title}, ${message.body}`
    })
  return { ...pair_, heard }
}

test('a phone gets no private emails, and nothing after it was signed out', async () => {
  const { client, id, pass, tell, heard } = await pairWithBrowser()
  const mail = `mail-${'a'.repeat(24)}`
  const tellBoth = async () => {
    await pass(30)
    heard()
    await tell('Your bill', { body: 'From the bank', articleId: `${mail}-1` })
    await tell('From a website')
    await pass(1)
    return heard().sort()
  }
  const all = ['browser: From a website, ', 'browser: Your bill, From the bank']
  expect(await tellBoth()).toEqual([...all, 'phone: From a website, '])
  await client.call('accounts.removeDevice', { id })
  expect(await tellBoth()).toEqual(all)
})

test('each phone gets what it missed, in its own time', async () => {
  const { client, phone, answers, tell, publish, pass, heard } = await pairWithBrowser()
  answers.set('https://push.example/one', new UserError('Busy.', 503))
  await tell('While it was away')
  await pass(1)
  expect(heard()).toEqual(['browser: While it was away, '])
  answers.clear()
  await pass(10)
  expect(heard()).toEqual(['phone: While it was away, '])

  // It is night where the phone is, and noon at the server.
  await phone.client.call('settings.update', { timeZone: 'Asia/Tokyo' })
  await client.call('settings.update', {
    notifications: { quiet: true, quietFrom: '20:00', quietTo: '04:00', enabled: false },
  })
  await client.call('rules.save', rockets)
  await pass(1)
  heard()
  await tell('In the night')
  await pass(1)
  expect(heard()).toEqual(['browser: In the night, '])
  // Whoever has read the article by the morning needs no message about it.
  await publish('A rocket at three')
  const [rocket] = (await client.call('articles.list', { query: 'rocket' })).articles
  await client.call('articles.mark', { ids: [rocket?.id ?? ''], read: true })
  await pass(5 * 60)
  expect(heard().filter((title) => title.startsWith('phone: '))).toEqual(['phone: In the night, '])
})

test('the phone itself still tells how many articles are new', async () => {
  const { pass, publish, heard, ownNews } = await pairWithBrowser()
  await pass(1)
  await publish('First')
  await pass(1)
  expect(heard()).toEqual(['browser: 1 new article, First (Orbit)'])
  expect(await ownNews()).toEqual(['First (Orbit)'])
})

test('an alert names the other articles of its story, unless they have one themselves', async () => {
  const { client, phone, pages, sent, connect, pass, write } = await pair()
  const comet = 'https://comet.example/feed'
  pages[comet] = rss('Comet', [{ title: 'Older one' }])
  await client.call('feeds.add', { url: site })
  await client.call('feeds.add', { url: comet })
  await client.call('rules.save', rockets)
  await connect()
  await phone.client.call('push.join', {})
  await pass(1)
  write('Giant rocket explodes over the harbour of Bremen')
  const title = 'Giant rocket explodes over harbour of Bremen, evacuation begins'
  pages[comet] = rss('Comet', [{ title, age: -1 }])
  await pass(24 * 60)
  const alerts = async () =>
    (await phone.client.call('notices.list', { status: 'new' }))
      .filter(({ kind }) => kind === 'alert')
      .map(({ articleId, others }) => ({ articleId, others }))
  const [alert, ...more] = await alerts()
  expect(more).toEqual([])
  const { articles } = await phone.client.call('articles.list', { query: 'rocket' })
  const ids = articles.map(({ id }) => id)
  expect([alert?.articleId, alert?.others].sort()).toEqual(ids.sort())
  const [message] = sent.map(({ message }) => message)
  expect([message.articleId, ...message.others].sort()).toEqual(ids)

  const { db, now } = phone.engine.system
  const told = { userId: 'local', kind: 'alert', title, body: '', status: 'new' } as const
  await db.batch([
    noticeStatement({ ...told, articleId: alert?.others ?? '', now: now() - 3 * 24 * 60 * minute }),
  ])
  expect((await alerts()).map(({ others }) => others)).toEqual([null, null])
})
