import { expect, test, vi } from 'vitest'
import { sideBySide } from '../src/breathe.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { fakePost, password } from './post.ts'
import { rss, setup, start } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const beta = 'https://beta.example/feed'

/** Writes as slowly as on a phone, and counts how many feeds do so at the same time. */
function slowDb() {
  const db = openNodeDb(':memory:')
  const writing = { now: 0, most: 0 }
  const batch: typeof db.batch = async (statements) => {
    writing.most = Math.max(writing.most, ++writing.now)
    await new Promise((resolve) => setTimeout(resolve, 30))
    await db.batch(statements).finally(() => writing.now--)
  }
  return { db: { ...db, batch }, writing }
}

test('feeds do not wait until others are written, but still know their stories and alerts', async () => {
  const { db, writing } = slowDb()
  const web = {
    [alpha]: rss('Alpha', [{ title: 'Start' }]),
    [beta]: rss('Beta', [{ title: 'Begin' }]),
  }
  const { client, engine, pass } = await setup(web, { kind: 'phone' }, undefined, db)
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  const visit = async (first: string, second: string) => {
    web[alpha] = rss('Alpha', [{ title: first }])
    web[beta] = rss('Beta', [{ title: second }])
    writing.most = 0
    pass(60)
    await engine.tick()
  }

  await visit('Volcano erupts near Grindavik in Iceland', 'Iceland: volcano erupts near Grindavik')
  expect(writing.most).toBe(2)
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ others }) => others.length)).toContain(1)

  const spec = { terms: ['/CVE-\\d+/'], maxPerDay: 1 }
  await client.call('rules.save', { kind: 'alert', name: 'CVEs', spec })
  await visit('CVE-1 found', 'CVE-2 found')
  const alerts = (await client.call('notices.list', {})).filter(({ kind }) => kind === 'alert')
  expect(alerts.map(({ status }) => status).sort()).toEqual(['held', 'new'])
})

/** A round for which an iPhone leaves half a minute. It ends although something still hangs. */
async function shortRound(tick: (isShort: true) => Promise<number>, isThere: () => Promise<void>) {
  vi.useFakeTimers({ toFake: ['setTimeout'], shouldAdvanceTime: true })
  const round = tick(true)
  await vi.waitFor(isThere)
  await vi.advanceTimersByTimeAsync(12_000)
  await round
  vi.useRealTimers()
}

test('short rounds tell what is there, also when a website does not answer or the phone stood still', async () => {
  const web = {
    [alpha]: rss('Alpha', [{ title: 'Start' }]),
    [beta]: rss('Beta', [{ title: 'Begin' }]),
  }
  let hangs = false
  const { client, engine, pass } = await setup(web, {}, (url) =>
    hangs && url === beta ? new Promise(() => {}) : undefined,
  )
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  await client.call('settings.update', { notifications: { enabled: true } })
  await engine.tick()
  hangs = true
  for (const title of ['Night trains return', 'A station gets its clock back']) {
    web[alpha] = rss('Alpha', [{ title }])
    pass(4 * 60)
    await shortRound(engine.tick, async () => {
      const { articles } = await client.call('articles.list', {})
      expect(articles.map((article) => article.title)).toContain(title)
    })
    const [notice] = await client.call('notices.list', {})
    expect(notice?.body).toContain(title)
  }
})

test('a website rests only for as long as it wanted, also when the phone stood still meanwhile', async () => {
  const web = {
    [alpha]: rss('Alpha', [{ title: 'Start' }]),
    [beta]: rss('Beta', [{ title: 'Begin' }]),
  }
  let isTired = false
  const tired = { ok: false, status: 429, url: alpha, text: '', headers: new Headers() }
  const { client, engine, pass, requests } = await setup(web, {}, (url) => {
    if (isTired && url === alpha) return Promise.resolve(tired)
    return isTired && url === beta ? new Promise(() => {}) : undefined
  })
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  const visits = () => requests.filter(({ url }) => url === alpha).length
  for (const minutes of [4 * 60, 60]) {
    isTired = true
    pass(minutes)
    const before = visits()
    await shortRound(engine.tick, async () => expect(visits()).toBe(before + 1))
  }
})

test('what is left of a round that stood still harms no feed that works again', async () => {
  const gamma = 'https://gamma.example/feed'
  const web = Object.fromEntries(
    [alpha, beta, gamma].map((url) => [url, rss(url, [{ title: 'Start' }])]),
  )
  const letter = { from: 'news@paper.example', name: 'The Paper', text: 'One.', at: start }
  const letters = [{ ...letter, subject: 'Issue 1' }]
  const post = fakePost({ INBOX: letters })
  const ends: (() => void)[] = []
  // Whatever was open ends while the phone stands still.
  const openMail: typeof post.openMail = async (server) => {
    const wire = await post.openMail(server)
    let isOver = false
    ends.push(() => {
      isOver = true
    })
    return { ...wire, receive: async () => (isOver ? new Uint8Array(0) : wire.receive()) }
  }
  let isFirst = false
  let breakOff = () => {}
  const { client, engine, pass } = await setup(web, { openMail }, (url) => {
    if (!isFirst || url === alpha) return
    if (url === beta) return Promise.reject(new Error('Refused'))
    return new Promise((_, refuse) => {
      breakOff = () => refuse(new Error('Broken'))
    })
  })
  for (const url of Object.keys(web)) await client.call('feeds.add', { url })
  const server = 'imap.mail.example'
  const { id } = await client.call('mail.connect', { address: 'me@mail.example', password, server })
  await client.call('mail.follow', { mailbox: id, name: 'Paper' })
  const titles = async () =>
    (await client.call('articles.list', {})).articles.map(({ title }) => title)
  const visit = async (subject: string) => {
    letters.push({ ...letter, subject, at: engine.system.now() })
    await shortRound(engine.tick, async () => expect(await titles()).toContain(subject))
  }

  pass(4 * 60)
  isFirst = true
  await visit('Issue 2')
  pass(4 * 60)
  for (const end of ends) end()
  isFirst = false
  await visit('Issue 3')
  breakOff()
  await vi.waitFor(async () => {
    const [feed] = await engine.system.db.all<object>(
      'SELECT count(*) AS count, sum(failures) AS failures, min(next_fetch_at) > ? AS isDone FROM feeds',
      [engine.system.now() + 60_000],
    )
    expect(feed).toEqual({ count: 4, failures: 0, isDone: 1 })
  })
})

test('a website is not blamed when the phone stood still twice while it was asked', async () => {
  const web = { [alpha]: rss('Alpha', [{ title: 'Start' }]) }
  let stoodStill = 0
  const wasAway = async (since: number) => since < stoodStill
  const breaks: (() => void)[] = []
  let isSlow = false
  const { client, engine, pass } = await setup(web, { kind: 'phone', wasAway }, (url) =>
    isSlow && url === alpha
      ? new Promise((_, refuse) => breaks.push(() => refuse(new Error('Broken'))))
      : undefined,
  )
  await client.call('feeds.add', { url: alpha })
  await new Promise((done) => setTimeout(done))
  isSlow = true
  pass(4 * 60)
  const round = engine.tick()
  for (const time of [0, 1]) {
    await vi.waitFor(() => expect(breaks).toHaveLength(time + 1))
    pass(60)
    stoodStill = engine.system.now()
    breaks[time]?.()
  }
  await round
  const { feeds } = await client.call('feeds.list', {})
  expect(feeds[0]).toMatchObject({ error: null })
})

test('pictures wait for a longer round', async () => {
  const web = { [alpha]: rss('Alpha', [{ title: 'Start' }]) }
  const { client, engine, pass, requests } = await setup(web)
  await client.call('feeds.add', { url: alpha })
  web[alpha] = rss('Alpha', [{ title: 'Night trains return' }])
  pass(120)
  const pictures = () => requests.filter(({ url }) => url.startsWith('https://site.example/'))
  await engine.tick(true)
  expect(pictures()).toEqual([])
  await engine.tick()
  expect(pictures().length).toBeGreaterThan(0)
})

test('a feed is loaded once to follow it, and nobody waits for its icon', async () => {
  const web = { [alpha]: rss('Alpha', [{ title: 'Start' }]) }
  let answer = () => {}
  const website = new Promise<never>((_, refuse) => {
    answer = () => refuse(new Error('No website'))
  })
  const { client, engine, pass, requests } = await setup(web, {}, (url) =>
    url === alpha ? undefined : website,
  )
  const { feeds } = await client.call('feeds.find', { url: alpha })
  await client.call('feeds.add', { url: feeds[0]?.url ?? '' })
  // It is also asked whether it is still there, because the other website gives no answer.
  const loaded = () => requests.filter(({ url, isGlance }) => url === alpha && !isGlance).length
  expect(loaded()).toBe(1)
  expect((await client.call('articles.list', {})).articles).toHaveLength(1)

  // The next visit asks again.
  answer()
  web[alpha] = rss('Alpha', [{ title: 'Start' }, { title: 'News' }])
  pass(60)
  await engine.tick()
  expect(loaded()).toBe(2)
  expect((await client.call('articles.list', {})).articles).toHaveLength(2)
})

test('two engines can open a database that is still to be set up', async () => {
  const db = openNodeDb(':memory:')
  const engines = await Promise.all([setup({}, {}, undefined, db), setup({}, {}, undefined, db)])
  for (const { client } of engines)
    expect((await client.call('feeds.list', {})).feeds).toHaveLength(0)
})

test('a round that fails is over only when nothing is under way any more', async () => {
  const slow = Promise.withResolvers<void>()
  const done: string[] = []
  const visits = [
    () => Promise.reject(new Error('database or disk is full')),
    () => slow.promise.then(() => done.push('slow visit')),
  ]
  const round = sideBySide(visits, 2).catch(() => done.push('round'))
  setTimeout(slow.resolve, 5)
  await round
  expect(done).toEqual(['slow visit', 'round'])
})
