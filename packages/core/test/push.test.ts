import { expect, test } from 'vitest'
import { createUser } from '../src/accounts.ts'
import type { Host, PushAddress } from '../src/index.ts'
import { noticeStatement } from '../src/notices.ts'
import { rss, setup } from './setup.ts'

const site = 'https://orbit.example/feed'

/** A server, and a phone that syncs with it. Both have a web of the same pages. */
async function pair() {
  const pages: Record<string, string> = { [site]: rss('Orbit', [{ title: 'Old one' }]) }
  const sent: { endpoint: string; message: any; isUrgent?: boolean }[] = []
  const gone = new Set<string>()
  const own = await setup(pages, {
    sendPush: async ({ endpoint }, payload, isUrgent) => {
      if (gone.has(endpoint)) return false
      sent.push({ endpoint, message: JSON.parse(payload), isUrgent })
      return true
    },
  })
  const userId = await createUser(own.engine.system, { name: 'Ada', role: 'owner' })
  const server = { ...own, client: own.engine.client(userId, 'owner') }
  const { id, key } = await server.client.call('accounts.addDevice', { name: 'Phone' })
  await server.client.call('settings.update', { notifications: { quiet: false, enabled: true } })

  let address: PushAddress | undefined
  const push: Host['push'] = {
    start: async (key) => {
      address = {
        endpoint: `https://push.example/${key}`,
        keys: { p256dh: 'p', auth: 'a' },
        service: 'ntfy',
      }
      return address
    },
    current: async () => address,
    stop: async () => {
      address = undefined
    },
  }
  const asked: string[] = []
  const phone = await setup(pages, { kind: 'phone', push }, (url, options) => {
    if (!url.startsWith('https://server.example/')) return
    const answer = async () => {
      const name = url.split('/').at(-1) ?? ''
      asked.push(name)
      expect(options?.headers?.Authorization).toBe(`Bearer ${key}`)
      if (name === 'push-key') return { key: 'one' }
      const who = { userId, role: 'owner' as const, id, isForOthers: true }
      return server.engine.call(who, name as 'sync.exchange', JSON.parse(options?.body ?? '{}'))
    }
    return answer().then((data) => ({
      ok: true,
      status: 200,
      url,
      text: JSON.stringify(data ?? null),
      headers: new Headers(),
    }))
  })
  const connect = { kind: 'server', url: 'https://server.example', token: key } as const
  return {
    pages,
    server,
    phone,
    sent,
    gone,
    asked,
    userId,
    id,
    connect: () => phone.client.call('sync.connect', connect),
    move: (endpoint: string) => {
      if (address) address = { ...address, endpoint }
    },
    isSignedUp: () => address !== undefined,
    /** Both go on, first the server. */
    pass: async (minutes: number) => {
      server.pass(minutes)
      phone.pass(minutes)
      await server.engine.tick()
      await phone.engine.tick()
    },
    /** An alert on the server about something that the phone knows nothing of. */
    publish: async (title: string) => {
      const known = [{ title: 'Old one' }, { title, age: 0 }]
      pages[site] = rss('Orbit', known)
      server.pass(5 * 60)
      phone.pass(5 * 60)
      await server.client.call('feeds.refresh', {})
      await server.engine.tick()
    },
  }
}

test('a server tells a phone at once, but only after someone turned that on', async () => {
  const { server, phone, sent, connect, publish, pass, isSignedUp } = await pair()
  expect(await phone.client.call('push.state', {})).toEqual({ isOn: false, tellsNews: false })
  await expect(phone.client.call('push.join', {})).rejects.toThrow('Connect this phone')
  await server.client.call('feeds.add', { url: site })
  await server.client.call('rules.save', {
    kind: 'alert',
    name: 'Rockets',
    spec: { terms: ['rocket'] },
  })
  await connect()
  expect(await phone.client.call('push.state', {})).toMatchObject({
    server: 'server.example',
    isOn: false,
  })
  await publish('A rocket starts')
  expect(sent).toEqual([])
  expect(isSignedUp()).toBe(false)

  server.pass(1)
  await phone.client.call('push.join', {})
  expect(await phone.client.call('push.state', {})).toMatchObject({
    isOn: true,
    service: 'ntfy',
    tellsNews: true,
  })
  const { notifications } = await server.client.call('settings.get', {})
  expect(notifications.channels).toEqual(['app', 'push'])
  // What came before is no news.
  await server.engine.tick()
  expect(sent).toEqual([])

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

  await pass(1)
  await phone.client.call('push.leave', {})
  expect(isSignedUp()).toBe(false)
  sent.length = 0
  await publish('A rocket explodes')
  expect(sent).toEqual([])
})

test('a phone keeps its address on the server up to date', async () => {
  const { server, phone, sent, asked, gone, connect, publish, pass, move, isSignedUp } =
    await pair()
  await server.client.call('feeds.add', { url: site })
  await connect()
  await phone.client.call('push.join', {})
  asked.length = 0
  await pass(1)
  expect(asked).not.toContain('push.add')
  move('https://push.example/two')
  await pass(1)
  expect(asked.filter((name) => name === 'push.add')).toHaveLength(1)
  await pass(25 * 60)
  expect(asked.filter((name) => name === 'push.add')).toHaveLength(2)
  await publish('News')
  expect(sent.map(({ endpoint }) => endpoint)).toEqual(['https://push.example/two'])

  // The push service says that nobody is there any more. The phone signs up again the next day.
  gone.add('https://push.example/two')
  await pass(5 * 60)
  await publish('More news')
  gone.clear()
  sent.length = 0
  await pass(5 * 60)
  await publish('Even more news')
  expect(sent).toEqual([])
  await pass(20 * 60)
  await publish('The latest news')
  expect(sent).toHaveLength(1)

  // With another place for syncing, the server has nothing to say here.
  await phone.client.call('sync.disconnect', {})
  expect(isSignedUp()).toBe(false)
  expect(asked.at(-1)).toBe('push.remove')
  expect(await phone.client.call('push.state', {})).toEqual({ isOn: false, tellsNews: false })
})

test('a phone gets no private emails, and nothing after it was signed out', async () => {
  const { server, phone, sent, userId, id, connect, pass } = await pair()
  await server.client.call('feeds.add', { url: site })
  await connect()
  await phone.client.call('push.join', {})
  await server.client.call('push.add', {
    endpoint: 'https://push.example/browser',
    keys: { p256dh: 'p', auth: 'a' },
  })
  const { db } = server.engine.system
  const mail = `mail-${'a'.repeat(24)}`
  const notice = { userId, status: 'new' } as const
  const tell = async () => {
    sent.length = 0
    server.pass(30)
    const now = server.engine.system.now()
    await db.batch([
      noticeStatement({
        ...notice,
        now,
        kind: 'alert',
        title: 'Your bill',
        body: 'From the bank',
        articleId: `${mail}-1`,
      }),
      noticeStatement({
        ...notice,
        now: now + 1,
        kind: 'news',
        title: '1 new article',
        body: 'Your bill (Bank)',
        outside: 'A private email',
        mails: [mail],
      }),
    ])
    await pass(1)
    return sent.map(({ endpoint, message }) => `${endpoint.split('/').at(-1)}: ${message.body}`)
  }
  expect(await tell()).toEqual([
    'browser: From the bank',
    'one: A private email',
    'browser: Your bill (Bank)',
  ])
  await server.client.call('accounts.removeDevice', { id })
  expect(await tell()).toEqual(['browser: From the bank', 'browser: Your bill (Bank)'])
})
