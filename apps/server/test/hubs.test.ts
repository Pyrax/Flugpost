import { createHmac } from 'node:crypto'
import { createEngine, type Http } from '@flugpost/core'
import { openNodeDb } from '@flugpost/core/sqlite-node'
import { expect, it, vi } from 'vitest'
import { createApp } from '../src/app.ts'
import { createHubs } from '../src/hubs.ts'

const minute = 60_000
const hour = 60 * minute
const day = 24 * hour
const start = Date.UTC(2026, 11, 23, 12)

const site = 'https://site.example/feed'
const other = 'https://other.example/feed'
const hubUrl = 'https://hub.example/'
const news = 'https://news.example'

const rss = (address: string, titles: string[], hub = 'http://hub.example/') =>
  `<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom"><channel><title>${address}</title>
    ${hub && `<atom:link rel="hub" href="${hub}"/>`}<atom:link rel="self" href="${address}"/>
    ${titles
      .map(
        (title) =>
          `<item><title>${title}</title><guid>${title}</guid><pubDate>${new Date(start - hour).toUTCString()}</pubDate></item>`,
      )
      .join('')}</channel></rss>`

const rest = (time = 50) => new Promise((resolve) => setTimeout(resolve, time))

/** A server with its address, two feeds and the hub that both name. */
async function open(home = news) {
  let time = start
  const now = () => time
  const pages: Record<string, string> = {
    [site]: rss(site, ['One']),
    [other]: rss(other, ['Eins']),
  }
  /** What happens while a website works on its answer. */
  const holds: Record<string, () => Promise<void>> = {}
  const visits: string[] = []
  const asked: URLSearchParams[] = []
  const http: Http = async (address, options) => {
    if (options?.method === 'POST') asked.push(new URLSearchParams(options.body))
    else if (address in pages) visits.push(address)
    await holds[address]?.()
    if (options?.headers?.['If-None-Match'])
      return { ok: false, status: 304, url: address, text: '', headers: new Headers() }
    const text = pages[address] ?? ''
    // A number is the status of an error, with the seconds that the website wants to rest.
    const [status = 0, wait] = /^\d+( \d+)?$/.test(text)
      ? text.split(' ').map(Number)
      : [text ? 200 : address === hubUrl ? 202 : 404]
    const headers = new Headers(wait ? { 'Retry-After': String(wait) } : {})
    return { ok: status < 400, status, url: address, text, headers }
  }
  const real = openNodeDb(':memory:')
  let questions = 0
  const db: typeof real = {
    ...real,
    all: (...question) => {
      questions++
      return real.all(...question)
    },
  }
  /** What the last message has started. */
  let round: Promise<unknown> = Promise.resolve()
  const createEverything = async (url = home) => {
    const engine = await createEngine({ db, http, now, host: { kind: 'server', fetch } })
    const wake = () => {
      round = engine.tick()
    }
    const hubs = await createHubs({ db, http, url, now, wake })
    engine.system.host.askHub = hubs.ask
    const app = createApp({ engine, hubs, addressOf: () => '203.0.113.5' })
    return { engine, hubs, app }
  }
  const { engine, hubs, app } = await createEverything()
  const client = engine.client()
  for (const address of [site, other]) await client.call('feeds.add', { url: address })
  // Hubs are asked after the articles are there.
  await rest()

  const wishFor = (topic: string) => {
    const wish = asked.findLast((wish) => wish.get('hub.topic') === topic)
    const url = wish?.get('hub.callback') ?? ''
    return {
      url,
      path: url.replace(/^https:\/\/[^/]+/, ''),
      secret: wish?.get('hub.secret') ?? '',
    }
  }
  const verify = async (topic: string, change: Record<string, string> = {}, path = '') => {
    const query = new URLSearchParams({
      'hub.mode': 'subscribe',
      'hub.topic': topic,
      'hub.challenge': 'a+b/c=',
      'hub.lease_seconds': '864000',
      ...change,
    })
    return app.request(`${path || wishFor(topic).path}?${query}`)
  }
  const tell = async (
    topic: string,
    { body = 'anything', method = 'sha256', secret = wishFor(topic).secret, path = '' } = {},
  ) => {
    const signature = createHmac(method, secret).update(body).digest('hex')
    const answer = await app.request(path || wishFor(topic).path, {
      method: 'POST',
      headers: { 'X-Hub-Signature': `${method}=${signature}` },
      body,
    })
    // The visit goes on behind the answer.
    await Promise.race([round, rest(500)])
    return answer.status
  }
  const planOf = async (address: string) => {
    const [row] = await real.all<{ at: number; until: number | null; tries: number }>(
      'SELECT next_fetch_at AS at, hub_until AS until, hub_tries AS tries FROM feeds WHERE url = ?',
      [address],
    )
    if (!row) throw new Error(`There is no feed at ${address}.`)
    return { ...row, minutes: (row.at - time) / minute }
  }
  const titles = async () =>
    (await client.call('articles.list', {})).articles.map(({ title }) => title).sort()
  const changes = async () =>
    (await real.all<{ n: number }>('SELECT total_changes() AS n'))[0]?.n ?? 0
  return {
    ...{
      app,
      engine,
      hubs,
      client,
      pages,
      holds,
      visits,
      asked,
      wishFor,
      verify,
      tell,
      planOf,
      titles,
    },
    ...{ changes, db: real, createEverything, questions: () => questions },
    pass: (minutes: number) => {
      time += minutes * minute
    },
  }
}

it('asks the hub, proves that it was us, and has an article as soon as the hub tells', async () => {
  const { asked, verify, tell, planOf, pages, titles, visits, pass, engine } = await open()
  expect(asked.map((wish) => wish.get('hub.topic')).sort()).toEqual([other, site])
  expect(asked[0]?.get('hub.callback')).toMatch(
    /^https:\/\/news\.example\/api\/hub\/[\da-z]+\.[\da-f]{16}\.[\da-f]{64}$/,
  )
  expect(new Set(asked.map((wish) => wish.get('hub.secret'))).size).toBe(2)

  const answer = await verify(site)
  expect([answer.status, await answer.text()]).toEqual([200, 'a+b/c='])
  expect(answer.headers.get('content-type')).toBe('application/octet-stream')
  expect(answer.headers.get('x-content-type-options')).toBe('nosniff')
  expect(await planOf(site)).toMatchObject({ until: start + 10 * day, tries: 0 })

  pass(10)
  pages[site] = rss(site, ['Two', 'One'])
  visits.length = 0
  expect(await tell(site)).toBe(202)
  expect(await titles()).toEqual(['Eins', 'One', 'Two'])
  expect(visits).toEqual([site])
  // One more look soon, and then the hub is trusted.
  expect((await planOf(site)).minutes).toBe(5)
  pass(5)
  await engine.tick()
  expect((await planOf(site)).minutes).toBeGreaterThanOrEqual(60)
})

it('looks again when the website still shows the old copy', async () => {
  const { verify, tell, planOf, pages, titles, pass, engine } = await open()
  await verify(site)
  pass(30)
  await tell(site)
  const waits: number[] = []
  for (let round = 0; round < 4; round++) {
    const { minutes } = await planOf(site)
    waits.push(minutes)
    pass(minutes)
    if (round === 3) pages[site] = rss(site, ['Late', 'One'])
    await engine.tick()
  }
  expect(waits).toEqual([1, 1, 2, 4])
  expect(await titles()).toContain('Late')
  expect((await planOf(site)).minutes).toBeGreaterThanOrEqual(60)
})

it('goes back to its own visits when the hub falls silent', async () => {
  const { verify, tell, planOf, pages, pass, engine } = await open()
  await verify(site)
  for (const [round, title] of ['Two', 'Three'].entries()) {
    pass(12 * 60)
    pages[site] = rss(site, [title, 'One'])
    if (round === 0) await tell(site)
    else await engine.tick()
  }
  expect((await planOf(site)).minutes).toBeLessThan(60)
})

it('takes nothing from anyone but the hub', async () => {
  const world = await open()
  const { app, verify, tell, wishFor, pages, visits, pass, questions, changes, planOf } = world
  await verify(site)
  await verify(other)
  pass(10)
  pages[site] = rss(site, ['Two', 'One'])
  visits.length = 0

  // Without a code of ours, not even the database is asked.
  const { path, secret } = wishFor(site)
  const before = { questions: questions(), changes: await changes() }
  const last = path.at(-1) === '0' ? '1' : '0'
  const wrong = [
    `${path.slice(0, -1)}${last}`,
    path.slice(0, -1),
    `${path}0`,
    '/api/hub/x',
    '/api/hub/',
  ]
  const foreign = wishFor(other).path.split('/').at(-1)?.split('.')
  wrong.push(path.replace(/[^/.]+(?=\.)/, foreign?.[0] ?? ''))
  for (const path of wrong) {
    expect(await tell(site, { path }), path).toBe(404)
    expect((await verify(site, {}, path)).status, path).toBe(404)
  }
  expect({ questions: questions(), changes: await changes() }).toEqual(before)

  // With the address but without the key, nothing happens, and nobody learns why.
  const post = (headers: HeadersInit) =>
    app.request(path, { method: 'POST', headers, body: 'anything' })
  const unsigned: Record<string, string>[] = [
    {},
    { 'X-Hub-Signature': '' },
    { 'X-Hub-Signature': 'sha256=' },
    { 'X-Hub-Signature': 'md5=00' },
    { 'X-Hub-Signature': `sha256=${'0'.repeat(64)}` },
    { 'X-Hub-Signature': `sha256=${'zz'.repeat(32)}` },
    { 'X-Hub-Signature': `sha1=${createHmac('sha256', secret).update('anything').digest('hex')}` },
    { 'X-Hub-Signature': `sha256=${createHmac('sha256', secret).update('else').digest('hex')}` },
  ]
  for (const headers of unsigned) expect((await post(headers)).status).toBe(202)
  expect(await tell(site, { secret: wishFor(other).secret })).toBe(202)
  expect(visits).toEqual([])
  expect(await changes()).toBe(before.changes)
  const large = 'x'.repeat(12_000_001)
  expect(await tell(site, { body: large })).toBe(413)

  // Nobody can start or change a subscription that we did not ask for, or make a page out of the answer.
  const bad: Record<string, string>[] = [
    { 'hub.topic': other },
    { 'hub.mode': 'unsubscribe' },
    { 'hub.mode': 'publish' },
    { 'hub.challenge': '' },
    { 'hub.challenge': 'a b' },
    { 'hub.challenge': 'x'.repeat(1001) },
  ]
  for (const change of bad)
    expect((await verify(site, change)).status, JSON.stringify(change)).toBe(404)
  // A hub cannot promise for ever.
  await verify(site, { 'hub.lease_seconds': '99999999999' })
  expect((await planOf(site)).until).toBe(start + 10 * day)

  // All four kinds of signature work.
  for (const method of ['sha1', 'sha256', 'sha384', 'sha512']) {
    pass(2)
    visits.length = 0
    expect(await tell(site, { method })).toBe(202)
    expect(visits, method).toContain(site)
  }
})

it('visits a feed at most once a minute, however often its hub calls', async () => {
  const { verify, tell, visits, pass, changes, engine } = await open()
  await verify(site)
  // Looks for the pictures of the first articles.
  await engine.tick()
  pass(10)
  visits.length = 0
  const before = await changes()
  for (let call = 0; call < 30; call++) await tell(site)
  expect(visits).toEqual([site])
  expect((await changes()) - before).toBeLessThanOrEqual(3)
  pass(1)
  await engine.tick()
  expect(visits.filter((url) => url === site)).toHaveLength(2)
})

it('hears about something that comes during a visit', async () => {
  const { verify, tell, pages, planOf, pass, db } = await open()
  await verify(site)
  pass(10)
  await tell(site)
  pass(60)
  // The website answers with what it had before the message arrived.
  const old = pages[site] as string
  Object.defineProperty(pages, site, {
    get() {
      db.run('UPDATE feeds SET told_at = told_at + 1 WHERE url = ?', [site])
      return old
    },
  })
  await tell(site)
  expect((await planOf(site)).minutes).toBe(1)
})

it('does not let a hub disturb a website that has trouble or wants to rest', async () => {
  const { verify, tell, pages, visits, pass, planOf, db, engine, titles } = await open()
  await verify(site)
  await verify(other)
  // It is overloaded for a moment, and asks for an hour.
  pass(10)
  pages[site] = '503 3600'
  visits.length = 0
  for (let call = 0; call < 7; call++) {
    await tell(site)
    pass(3)
  }
  expect(visits.filter((url) => url === site)).toHaveLength(1)
  expect((await planOf(site)).minutes).toBe(60 - 21)
  pages[site] = rss(site, ['Two', 'One'])
  pass(40)
  await engine.tick()
  expect(await titles()).toContain('Two')

  // Without such a wish, a message brings one try in a quarter of an hour.
  pages[other] = '500'
  visits.length = 0
  for (let call = 0; call < 30; call++) {
    await tell(other)
    pass(1)
  }
  expect(visits.filter((url) => url === other)).toHaveLength(2)

  // Too many requests: then all feeds of the website rest.
  await db.run("UPDATE feeds SET fetch_url = 'https://site.example/other' WHERE url = ?", [other])
  pages['https://site.example/other'] = rss(other, ['Zwei', 'Eins'])
  pages[site] = '429 7200'
  await tell(site)
  visits.length = 0
  for (let call = 0; call < 5; call++) {
    pass(20)
    await tell(other)
  }
  expect(visits).toEqual([])
})

it('hears a message while something else is going on', async () => {
  const { verify, tell, pages, visits, pass, planOf, db, engine, holds } = await open()
  await verify(site)
  await verify(other)
  // It was down for days, and comes back during this visit.
  await db.run('UPDATE feeds SET failures = 7, error = 1 WHERE url = ?', [site])
  pass(10)
  pages[site] = '500'
  holds[site] = () => {
    delete holds[site]
    return db.run('UPDATE feeds SET told_at = told_at + 1 WHERE url = ?', [site])
  }
  await tell(site)
  expect((await planOf(site)).minutes).toBe(15)

  // One website takes long. The other one does not have to wait for the next round.
  let answer = () => {}
  pages[site] = rss(site, ['Two', 'One'])
  holds[site] = () =>
    new Promise<void>((resolve) => {
      answer = resolve
    })
  pass(60)
  await db.run('UPDATE feeds SET next_fetch_at = next_fetch_at + 36000000 WHERE url = ?', [other])
  const round = engine.tick()
  await rest()
  visits.length = 0
  await tell(other)
  expect(visits).toEqual([])
  answer()
  await round
  expect(visits).toEqual([other])
})

it('looks for hubs once more when the server gets its address later', async () => {
  const { asked, pass, engine, createEverything, db } = await open('')
  // All websites say that nothing is new, but only when they were asked before.
  await db.run('UPDATE feeds SET hub = NULL, hub_topic = NULL, etag = 1')
  pass(24 * 60)
  await engine.tick()
  expect(asked).toEqual([])
  const next = await createEverything(news)
  pass(24 * 60)
  await next.engine.tick()
  await rest()
  expect(asked).toHaveLength(2)
})

it('keeps nothing of a message in memory', async () => {
  const { app, verify, wishFor, tell } = await open()
  await verify(site)
  let sent = 0
  // Only a well-formed signature makes it read at all.
  const post = (signature: string) =>
    app.request(wishFor(site).path, {
      method: 'POST',
      headers: { 'X-Hub-Signature': signature },
      body: new ReadableStream({
        pull(controller) {
          sent += 100_000
          if (sent > 50_000_000) controller.close()
          else controller.enqueue(new Uint8Array(100_000))
        },
      }),
      duplex: 'half',
    } as RequestInit)
  expect((await post('nothing')).status).toBe(202)
  expect(sent).toBeLessThan(500_000)
  expect((await post(`sha256=${'0'.repeat(64)}`)).status).toBe(413)
  expect(sent).toBeLessThan(13_000_000)
  expect(await tell(site)).toBe(202)
})

it('believes only the hub that the website names now', async () => {
  const { verify, tell, wishFor, asked, pages, pass, engine, planOf } = await open()
  await verify(site)
  const { path } = wishFor(site)
  pages[site] = rss(site, ['Two', 'One'], 'https://new.example/')
  asked.length = 0
  pass(24 * 60)
  await engine.tick()
  await rest()
  const wishes = () => asked.filter((wish) => wish.get('hub.topic') === site)
  expect(wishes()).toHaveLength(1)
  for (const mode of ['subscribe', 'denied'])
    expect((await verify(site, { 'hub.mode': mode }, path)).status).toBe(404)
  // So it forgets us.
  expect((await verify(site, { 'hub.mode': 'unsubscribe' }, path)).status).toBe(200)
  expect(await tell(site, { path })).toBe(410)
  expect(await planOf(site)).toMatchObject({ until: null, tries: 1 })
  expect((await verify(site)).status).toBe(200)

  // One that names another hub each time gets no request each time.
  asked.length = 0
  for (let hours = 0; hours < 48; hours++) {
    pages[site] = rss(site, ['Two', 'One'], `https://victim.example/${hours}`)
    pass(60)
    await engine.tick()
    await rest(5)
  }
  expect(wishes().length).toBeGreaterThan(1)
  expect(wishes().length).toBeLessThanOrEqual(5)
})

it('asks again after a new address, and when someone comes back', async () => {
  const { client, verify, tell, asked, pass, createEverything, wishFor } = await open()
  await verify(site)
  await verify(other)
  const { feeds } = await client.call('feeds.list', {})
  await client.call('feeds.remove', { id: feeds.find(({ url }) => url === other)?.id ?? '' })
  expect(await tell(other)).toBe(410)
  asked.length = 0
  await client.call('feeds.add', { url: other })
  await rest()
  expect(asked.map((wish) => wish.get('hub.topic'))).toEqual([other])

  const next = await createEverything('https://moved.example')
  pass(24 * 60)
  await next.engine.tick()
  await rest()
  expect(wishFor(site).url).toMatch(/^https:\/\/moved\.example\//)
})

it('ends with the last reader, and asks again in time as long as there is one', async () => {
  const { client, verify, tell, asked, pass, engine, planOf } = await open()
  await verify(site)
  await verify(other)
  const { feeds } = await client.call('feeds.list', {})
  await client.call('feeds.remove', { id: feeds.find(({ url }) => url === other)?.id ?? '' })
  expect(await tell(other)).toBe(410)
  expect((await verify(other)).status).toBe(404)
  expect((await verify(other, { 'hub.mode': 'unsubscribe' })).status).toBe(200)

  asked.length = 0
  for (let hours = 0; hours < 7 * 24; hours += 6) {
    pass(6 * 60)
    await engine.tick()
  }
  expect(asked).toEqual([])
  for (let hours = 0; hours < 2 * 24; hours += 6) {
    pass(6 * 60)
    await engine.tick()
  }
  // It does not answer, so it is asked less often: now, after a day and after two more.
  expect(asked.length).toBeGreaterThan(0)
  expect(asked.length).toBeLessThanOrEqual(2)
  await verify(site)
  expect((await planOf(site)).tries).toBe(0)
})

it('gives up on a hub that refuses, and on one that the feed no longer names', async () => {
  const world = await open()
  const { verify, tell, planOf, asked, pass, engine, pages, visits, changes, wishFor } = world
  await verify(site)
  const before = await changes()
  for (let round = 0; round < 20; round++) {
    expect((await verify(site, { 'hub.mode': 'denied' })).status).toBe(200)
    // Its no counts until it is asked again. Otherwise each change of mind would be a change in the database.
    expect((await verify(site)).status).toBe(404)
  }
  expect((await changes()) - before).toBe(1)
  expect((await planOf(site)).until).toBeNull()
  asked.length = 0
  pass(20 * 24 * 60)
  await engine.tick()
  expect(asked.filter((wish) => wish.get('hub.topic') === site)).toEqual([])

  await verify(other)
  pages[other] = rss(other, ['Zwei', 'Eins'], '')
  const { path } = wishFor(other)
  asked.length = 0
  pass(24 * 60)
  await engine.tick()
  await rest()
  expect(asked.filter((wish) => wish.get('hub.topic') === other)).toEqual([])
  visits.length = 0
  expect(await tell(other, { path })).toBe(410)
  expect(visits).toEqual([])
})

it('keeps its address from hubs when they could not reach it', async () => {
  const from = async (url: string) => (await open(url)).asked.length
  expect(await from('https://flugpost.tail1234.ts.net')).toBe(0)
  expect(await from('http://news.example')).toBe(0)
  expect(await from('https://192.168.1.20')).toBe(0)
  expect(await from('https://news.example:8443')).toBe(2)
})

it('learns its address from the first page that someone opens, and keeps its codes', async () => {
  const { hubs, asked, pass, engine, wishFor, createEverything, verify } = await open('')
  expect(asked).toEqual([])
  await hubs.learnAddress('http://localhost:8787')
  await hubs.learnAddress('https://flugpost.ada.workers.dev')
  await hubs.learnAddress('https://news.example')
  pass(24 * 60)
  await engine.tick()
  expect(asked[0]?.get('hub.callback')).toMatch(
    /^https:\/\/flugpost\.ada\.workers\.dev\/api\/hub\//,
  )
  const next = await createEverything()
  const { path } = wishFor(site)
  const query = new URLSearchParams({
    'hub.mode': 'subscribe',
    'hub.topic': site,
    'hub.challenge': 'x',
  })
  expect((await next.app.request(`${path}?${query}`)).status).toBe(200)
  expect((await verify(site)).status).toBe(200)

  // Without room for another address, its pages open all the same.
  const { hubs: last } = await createEverything()
  await engine.system.db.run('PRAGMA query_only = ON')
  const log = vi.spyOn(console, 'error').mockImplementation(() => {})
  await last.learnAddress(news)
  expect(log).toHaveBeenCalledOnce()
  log.mockRestore()
})
