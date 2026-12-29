import { expect, test, vi } from 'vitest'
import { forUser } from '../src/context.ts'
import { bundleKey } from '../src/newsfiles/names.ts'
import { type Entry, pack } from '../src/newsfiles/pack.ts'
import { deviceId } from '../src/places.ts'
import { bundlesIn, find, fleet, idsIn, indexesIn, page, shortPage, site, visits } from './fleet.ts'
import { closed, long } from './pair.ts'
import { start } from './setup.ts'

test('whole articles reach a browser before anyone opens them on the phone, and each one only once', async () => {
  const { dropbox, join, live, publish, moves, moved } = await fleet('One', 'Two')
  const phone = await join('phone')
  await live(10, phone)
  // Without a browser, no website is asked for more than its feed.
  expect(visits([phone], site('One'))).toBe(0)

  const browser = await join('browser')
  await live(12)
  const one = await find(browser, 'One')
  expect(one).toMatchObject({ full: true, stale: false, more: 'no' })
  expect(one.content).toContain('One, part 3')
  expect((await browser.client.call('articles.list', { query: 'part 3' })).articles).toHaveLength(2)
  expect(visits([browser], site('One'))).toBe(0)
  expect((await idsIn(dropbox)).length).toBe(2)

  publish('Three')
  await phone.client.call('feeds.refresh', {})
  moves.length = 0
  await live(12)
  expect((await find(browser, 'Three')).content).toContain('Three, part 3')
  expect((await idsIn(dropbox)).length).toBe(3)
  // Only the new one came.
  expect(moved('download', '.texts')).toHaveLength(1)
  expect(moved('download', '.index')).toHaveLength(1)
  for (const title of ['One', 'Two', 'Three']) expect(visits([phone], site(title))).toBe(1)

  // And from then on, nothing more goes over the line for them.
  moves.length = 0
  await live(70)
  expect([...moved('upload', '.texts'), ...moved('upload', '.index')]).toEqual([])
  expect([...moved('download', '.texts'), ...moved('download', '.index')]).toEqual([])
})

test('four devices ask each website once, and leave each text once', async () => {
  const { dropbox, join, live, publish, moved, moves } = await fleet('One', 'Two')
  const phone = await join('phone')
  const tablet = await join('phone')
  const laptop = await join('desktop')
  const computer = await join('desktop')
  const browser = await join('browser')
  await live(12)
  const apps = [phone, tablet, laptop, computer]
  for (const title of ['Three', 'Four', 'Five']) {
    publish(title)
    for (const { client } of apps) await client.call('feeds.refresh', {})
    await live(7)
  }
  const titles = ['One', 'Two', 'Three', 'Four', 'Five']
  for (const title of titles) {
    expect((await find(browser, title)).content).toContain(`${title}, part 3`)
    expect(visits(apps, site(title))).toBe(1)
  }
  const ids = await idsIn(dropbox)
  expect(new Set(ids).size).toBe(5)
  expect(ids).toHaveLength(5)
  expect(moved('download', '.texts', browser).length).toBeLessThanOrEqual(4)
  // The others only read the indexes, never the texts.
  for (const app of apps) expect(moved('download', '.texts', app)).toEqual([])
  expect(moved('upload', '.texts')).toHaveLength(bundlesIn(dropbox).length)

  // Another browser takes everything once, and one that comes back only what is new.
  const second = await join('browser')
  moves.length = 0
  await live(3)
  expect((await find(second, 'One')).content).toContain('One, part 3')
  expect(moved('download', '.texts', second)).toHaveLength(bundlesIn(dropbox).length)
  expect(moved('download', '.texts', browser)).toEqual([])
})

test('one device loads what another one is not allowed to', async () => {
  const { join, live, dropbox } = await fleet('One', 'Two')
  const phone = await join('phone', {}, [site('One')])
  const browser = await join('browser')
  await live(12)
  await expect(find(browser, 'One')).resolves.toMatchObject({ full: false })
  await expect(find(browser, 'Two')).resolves.toMatchObject({ full: true })
  // It is not asked again and again.
  expect(visits([phone], site('One'))).toBe(1)

  const computer = await join('desktop')
  await live(8)
  await expect(find(browser, 'One')).resolves.toMatchObject({ full: true })
  expect(visits([computer], site('Two'))).toBe(0)
  expect(await idsIn(dropbox)).toHaveLength(2)
})

test('a text wins against word that a website has no more', async () => {
  const { join, live, wait, publish, pages, dropbox } = await fleet('One')
  const phone = await join('phone')
  const computer = await join('desktop')
  const browser = await join('browser')
  await live(12)
  publish('Two')
  const whole = pages[site('Two')] as string
  // The phone gets a page that asks for money, and tells the others.
  pages[site('Two')] =
    '<html><body><h1>Two</h1><p>Two, part 1. Subscribe to go on.</p></body></html>'
  await phone.client.call('feeds.refresh', {})
  await live(6, phone, browser)
  expect(await find(browser, 'Two')).toMatchObject({ full: false, more: 'no' })
  pages[site('Two')] = whole
  await computer.client.call('feeds.refresh', {})
  const { id } = await find(computer, 'Two')
  // Nobody has to ask again, but someone does.
  await live(6)
  expect(visits([computer], site('Two'))).toBe(0)
  await computer.client.call('articles.loadFull', { id })
  await live(12)
  expect(await find(browser, 'Two')).toMatchObject({ full: true })
  // It stays, whoever tidies up.
  for (let day = 0; day < 3; day++) {
    wait(24 * 60)
    await live(6)
  }
  const prints = (await indexesIn(dropbox))
    .flat()
    .flatMap((entry) => (entry?.[0] === id ? entry[2] : []))
  expect(prints.filter(Boolean)).toHaveLength(1)
})

test('an edited text replaces the old one, and the same text goes nowhere', async () => {
  const { join, live, pages, moves, moved, dropbox } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const { id } = await find(phone, 'One')

  moves.length = 0
  await phone.client.call('articles.loadFull', { id, again: true })
  await live(6)
  expect(moved('upload', '.index')).toEqual([])

  pages[site('One')] = page('One', 'Since then, the harbour has been closed for the night.')
  await phone.client.call('articles.loadFull', { id, again: true })
  await live(6)
  expect(moved('upload', '.texts')).toHaveLength(1)
  const there = await find(browser, 'One')
  expect(there.content).toContain('the harbour has been closed')
  expect(there.editedAt).toBeTruthy()
  const { versions } = await browser.client.call('articles.versions', { id })
  expect(versions).toHaveLength(2)
  // The old one has gone from the storage.
  expect(await idsIn(dropbox)).toEqual([id])
  expect(bundlesIn(dropbox)).toHaveLength(1)
})

test('a browser says who can load the rest, and gets it soon after', async () => {
  const { join, live, publish, pages } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  publish('Two', 'Short')
  pages[site('Short')] = shortPage
  await phone.client.call('feeds.refresh', {})
  // The website does not have it yet when it is asked for the first time.
  delete pages[site('Two')]
  await live(8)
  const { id } = await find(browser, 'Two')
  const open = browser.client.call('articles.loadFull', { id })
  await expect(open).rejects.toThrow(
    'site.example does not let a page in a browser read it. Flugpost on your phone or computer tries to load the rest the next time it runs, a phone only on Wi-Fi, and sends it here.',
  )
  // Where the website has no more than the feed, nobody hears of it.
  const short = await find(browser, 'Short')
  expect(short).toMatchObject({ full: false, more: 'no' })

  // Whoever opens it there does not have to do so on the phone as well.
  pages[site('Two')] = page('Two')
  await live(10)
  expect(await find(browser, 'Two')).toMatchObject({ full: false })
  await browser.client.call('articles.mark', { ids: [id], read: true })
  await browser.client.call('articles.track', { id })
  await live(12)
  expect(await find(browser, 'Two')).toMatchObject({ full: true })
  expect(visits([phone], site('Two'))).toBe(2)
})

test('whoever opens an article does not wait for the next look into the storage', async () => {
  const { join, live, wait, publish, pages } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  publish('Two')
  await phone.client.call('feeds.refresh', {})
  delete pages[site('Two')]
  await live(12)
  const { id } = await find(browser, 'Two')
  expect(await find(browser, 'Two')).toMatchObject({ full: false })
  pages[site('Two')] = page('Two')
  await phone.client.call('articles.loadFull', { id })
  wait(5)
  await phone.engine.tick()
  const loaded = await browser.client.call('articles.loadFull', { id })
  expect(loaded).toMatchObject({ full: true })
  expect(loaded.content).toContain('Two, part 3')
})

test('small files become a large one, which nobody loads again, and what is old goes', async () => {
  const { dropbox, join, live, publish, moves, moved, wait } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const titles = ['One']
  let most = 0
  for (let round = 0; round < 24; round++) {
    titles.push(`Round ${round}`)
    publish(`Round ${round}`)
    await phone.client.call('feeds.refresh', {})
    if (round === 23) moves.length = 0
    await live(5)
    most = Math.max(most, bundlesIn(dropbox).length)
  }
  expect(most).toBeLessThanOrEqual(11)
  expect(new Set(await idsIn(dropbox)).size).toBe(25)
  expect(await idsIn(dropbox)).toHaveLength(25)
  for (const title of titles) expect(await find(browser, title)).toMatchObject({ full: true })
  expect(moved('download', '.texts', browser)).toHaveLength(1)

  // After a week, only the ten newest of the feed are still there.
  wait(8 * 24 * 60)
  await live(6)
  publish('Last')
  await phone.client.call('feeds.refresh', {})
  await live(60)
  expect((await idsIn(dropbox)).length).toBeLessThan(25)
  // Weeks later, they are written once more, so that the others know that the phone is still there.
  moves.length = 0
  for (let week = 0; week < 5; week++) {
    wait(7 * 24 * 60)
    await live(6)
  }
  const now = phone.engine.system.now()
  for (const { at } of bundlesIn(dropbox)) expect(now - at).toBeLessThan(29 * 24 * 3600_000)
  expect(new Set(await idsIn(dropbox)).size).toBeGreaterThanOrEqual(10)
  expect(moved('download', '.texts', browser)).toEqual([])
}, 30_000)

test('after two weeks without a browser, nothing of it stays, and what a lost device has left goes too', async () => {
  const { dropbox, join, live, wait } = await fleet('One')
  const phone = await join('phone')
  const computer = await join('desktop')
  const browser = await join('browser')
  await live(12, phone, browser)
  expect(bundlesIn(dropbox)).toHaveLength(1)
  // The phone is gone, and the computer goes on.
  for (let week = 0; week < 6; week++) {
    wait(7 * 24 * 60)
    await live(6, computer, browser)
  }
  const name = await deviceId(forUser(computer.engine.system, 'local'))
  expect(bundlesIn(dropbox).map(({ device }) => device)).toEqual([name])
  expect(await idsIn(dropbox)).toHaveLength(1)

  wait(15 * 24 * 60)
  await live(60, computer)
  expect(bundlesIn(dropbox)).toEqual([])
})

test('a phone loads nothing ahead over a mobile network, and nothing where nobody wants it', async () => {
  let isOnWifi = false
  const { join, live, publish, pages } = await fleet('One')
  const phone = await join('phone', { isOnWifi: async () => isOnWifi })
  const browser = await join('browser')
  await live(12)
  expect(visits([phone], site('One'))).toBe(0)
  expect(await find(browser, 'One')).toMatchObject({ full: false })
  isOnWifi = true
  await live(12)
  expect(visits([phone], site('One'))).toBe(1)
  expect(await find(browser, 'One')).toMatchObject({ full: true })

  await phone.client.call('settings.update', { wholeArticles: false })
  publish('Two')
  await phone.client.call('feeds.refresh', {})
  await live(12)
  expect(visits([phone], site('Two'))).toBe(0)
  // This feed is wanted all the same.
  const [feed] = (await phone.client.call('feeds.list', {})).feeds
  await phone.client.call('feeds.update', { id: feed?.id as string, options: { fullText: true } })
  await live(6)
  expect(visits([phone], site('Two'))).toBe(1)

  // What was read or muted is of no use to anyone.
  publish('Three')
  delete pages[site('Three')]
  await phone.client.call('feeds.refresh', {})
  await phone.client.call('articles.mark', { ids: [(await find(phone, 'Three')).id], read: true })
  await live(6)
  expect(visits([phone], site('Three'))).toBe(0)
})

test('without a network, an article is asked for again as soon as it is back', async () => {
  const { join, live, wait, publish, offline } = await fleet('One')
  let isAsleep = true
  const phone = await join('phone', { wasAway: async () => isAsleep })
  const browser = await join('browser')
  await live(12)
  publish('Two')
  await phone.client.call('feeds.refresh', {})
  offline.add(phone)
  await live(6)
  expect(await find(phone, 'Two')).toMatchObject({ full: false })
  expect(visits([phone], site('Two'))).toBeGreaterThan(0)
  offline.delete(phone)
  await live(10)
  expect(await find(browser, 'Two')).toMatchObject({ full: true })

  // The feed still answers, so this website is to blame. It is asked again a day later.
  isAsleep = false
  offline.add(phone)
  publish('Three')
  await phone.client.call('feeds.refresh', {})
  await live(6)
  const asked = visits([phone], site('Three'))
  offline.delete(phone)
  await live(60)
  expect(visits([phone], site('Three'))).toBe(asked)
  wait(24 * 60)
  await live(6)
  expect(await find(browser, 'Three')).toMatchObject({ full: true })
})

test('whole articles make room for everything else in a full storage', async () => {
  const { dropbox, join, live, publish, room, pages } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  expect(bundlesIn(dropbox)).toHaveLength(1)
  // There is no room for more texts.
  room.for = (name) => !/\.(texts|index)$/.test(name)
  publish('Two')
  await phone.client.call('feeds.refresh', {})
  await live(12)
  expect((await find(browser, 'Two')).title).toBe('Two')
  expect(bundlesIn(dropbox)).toHaveLength(1)
  // Nor for an index, and then the text beside it is of no use.
  await live(25 * 60, phone)
  room.for = (name) => !name.endsWith('.index')
  await live(60, phone)
  expect(bundlesIn(dropbox).every(({ index }) => index)).toBe(true)

  // Nor for the news. They come first.
  room.for = () => true
  await live(25 * 60, phone)
  expect(await idsIn(dropbox)).toHaveLength(2)
  room.for = (name) => !name.endsWith('.news')
  publish('Three')
  await phone.client.call('feeds.refresh', {})
  await live(70)
  expect(bundlesIn(dropbox)).toEqual([])
  expect(pages[site('Three')]).toBeTruthy()
}, 60_000)

test('takes whole articles from a version that had no files for them, and files that nobody can read', async () => {
  const { dropbox, join, live } = await fleet('One', 'Two')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const { id } = await find(phone, 'One')
  const now = phone.engine.system.now()
  const add = async (part: number, texts: string, index: string) => {
    const key = bundleKey('other', now, part)
    dropbox.files.set(`${key}.texts`, { id: `t${part}`, version: 1, text: texts })
    dropbox.files.set(`${key}.index`, { id: `i${part}`, version: 1, text: index })
  }
  const later = (offset: number): Entry[] => [[id, now + offset, `print-${offset}`, 200]]
  await add(1, 'nothing', 'nothing')
  await add(2, 'nothing', await pack('index', later(1)))
  await add(3, await pack('texts', []), await pack('index', later(2)))
  await add(
    4,
    await pack('texts', [[id, `<p>One, from another device. ${long(150)}</p>`]]),
    await pack('index', later(0)),
  )
  await live(16, browser)
  expect((await find(browser, 'One')).content).toContain('from another device')
  const requests = browser.requests.length
  await live(12, browser)
  expect(browser.requests.slice(requests).filter(({ url }) => url.endsWith('/download'))).toEqual(
    [],
  )
})

test('emails and what nobody follows any more stay out of the storage', async () => {
  const { dropbox, join, live } = await fleet('One')
  const phone = await join('phone')
  const { db } = phone.engine.system
  await join('browser')
  await db.run(
    `INSERT INTO feeds (id, url, fetch_url, title, next_fetch_at) VALUES ('mail-1', 'mail:1', 'mail:1', 'Mail', 9e15)`,
  )
  await db.run(
    `INSERT INTO subscriptions (user_id, feed_id, added_at, updated_at) VALUES ('local', 'mail-1', 0, 0)`,
  )
  await db.run(
    `INSERT INTO articles (id, feed_id, guid, url, title, excerpt, content, full_content, full_at, published_at, fetched_at, story_id)
      VALUES ('mail-1-1', 'mail-1', 'x', 'https://site.example/mail', 'Secret', '', 'Secret', 'Secret', ?, ?, ?, 's')`,
    [start, start, start],
  )
  await live(12)
  const { id } = await find(phone, 'One')
  expect(await idsIn(dropbox)).toEqual([id])
  const [feed] = (await phone.client.call('feeds.list', {})).feeds.filter(
    ({ url }) => url === closed,
  )
  await phone.client.call('feeds.remove', { id: feed?.id as string })
  await live(24 * 60, phone)
  expect(await idsIn(dropbox)).toEqual([])
}, 30_000)

test('a text that nobody has opened leaves the phone after a month, and stays in the browser', async () => {
  const titles = Array.from({ length: 12 }, (_, at) => `Number ${at}`)
  const { join, live, wait } = await fleet(...titles)
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const [last = '', other = ''] = titles
  await phone.client.call('articles.track', { id: (await find(phone, other)).id })
  wait(31 * 24 * 60)
  await phone.engine.prune()
  const wholes = []
  for (const title of titles) if ((await find(phone, title)).full) wholes.push(title)
  // The ten newest stay, and what was opened.
  expect(wholes).toHaveLength(11)
  expect(await find(phone, last)).toMatchObject({ full: false, words: 11 })
  expect((await phone.client.call('articles.list', { query: '"part 3"' })).articles).toHaveLength(
    11,
  )
  expect(await find(browser, last)).toMatchObject({ full: true })
})

test('finds what is missing without going through all articles', async () => {
  const { join, live } = await fleet('One')
  const phone = await join('phone')
  await join('browser')
  await live(12)
  const { db } = phone.engine.system
  const all = vi.spyOn(db, 'all')
  await live(6, phone)
  const asked = all.mock.calls.filter(([sql]) => /articles_whole|articles_in_part/.test(sql))
  expect(asked.length).toBeGreaterThanOrEqual(3)
  for (const [sql, params] of asked) {
    const plan = await db.all<{ detail: string }>(`EXPLAIN QUERY PLAN ${sql}`, params)
    const scans = plan.filter(({ detail }) => /^SCAN/.test(detail)).map(({ detail }) => detail)
    expect(
      scans.filter((detail) => !/^SCAN (a USING (COVERING )?INDEX|open|part|newest)/.test(detail)),
    ).toEqual([])
  }
})

test('the texts of a hundred articles take little room', async () => {
  const titles = Array.from({ length: 100 }, (_, at) => `Number ${at}`)
  const { dropbox, join, live, moved, pages } = await fleet(...titles)
  for (const title of titles) pages[site(title)] = page(title, long(600))
  const phone = await join('phone')
  await join('browser')
  await live(60)
  expect(visits([phone], site('Number 5'))).toBe(1)
  expect(new Set(await idsIn(dropbox)).size).toBe(100)
  const sizeOf = (kind: string) =>
    moved('upload', kind).reduce((sum, { size }) => sum + size, 0) / titles.length
  // In a language, words take a fourth of that.
  expect(sizeOf('.texts')).toBeLessThan(6000)
  expect(sizeOf('.index')).toBeLessThan(100)
  // No website is asked for everything at once.
  expect(bundlesIn(dropbox).length).toBeGreaterThan(1)
}, 30_000)
