import { expect, test, vi } from 'vitest'
import { type News, pack, unpack } from '../src/newsfiles/pack.ts'
import { bundlesIn, find, fleet, idsIn, page, site, teaser, visits } from './fleet.ts'
import { closed, connect, type Device, type Dropbox, long } from './pair.ts'
import { rss, start } from './setup.ts'

const day = 24 * 60
const numbered = (count: number, name = 'Number') =>
  Array.from({ length: count }, (_, at) => `${name} ${at}`)
const refresh = ({ client }: Device) => client.call('feeds.refresh', {})
/** A page for everyone, whatever they asked for. */
const notice = (words: string) =>
  `<html><head><title>Site</title></head><body><article><h1>Site</h1><p>${words.repeat(12)}</p></article></body></html>`
const sizeOf = ({ files }: Dropbox) =>
  [...files.values()].reduce((sum, { text }) => sum + text.length, 0)

test('whole articles never keep the news or anything else out of a full storage', async () => {
  const titles = numbered(100)
  const { dropbox, items, join, live, publish, pages, room, wait } = await fleet(...titles)
  for (const title of titles) pages[site(title)] = page(title, long(600))
  const phone = await join('phone')
  const browser = await join('browser')
  await live(6)
  const most = sizeOf(dropbox) + 230_000
  room.for = (name, size) => {
    const { text = '' } = dropbox.files.get(name) ?? {}
    return sizeOf(dropbox) - text.length + size <= most
  }
  let late = 0
  let failed = 0
  for (let hour = 0; hour < 12; hour++) {
    publish(`Hour ${hour}`)
    const [item] = items
    if (item) item.text = `<p>${long(1500)}</p>`
    publish()
    wait(5)
    await refresh(phone)
    const { id } = await find(phone, `Hour ${hour}`)
    await phone.client.call('articles.mark', { ids: [id], bookmarked: true })
    await live(60)
    if (!(await find(browser, `Hour ${hour}`).catch(() => undefined))) late++
    if ((await phone.client.call('sync.state', {})).error) failed++
  }
  // Without any whole texts, it is the same.
  expect({ late, failed }).toEqual({ late: 0, failed: 0 })
}, 60_000)

test('texts of a device that is asleep make room as well', async () => {
  const { dropbox, join, live, publish, room } = await fleet('One')
  await join('phone')
  await join('browser')
  await live(12)
  const computer = await join('desktop')
  expect(bundlesIn(dropbox)).toHaveLength(1)
  // The phone sleeps.
  room.for = (name) => !name.endsWith('.news') || bundlesIn(dropbox).length === 0
  publish('Two')
  await refresh(computer)
  await live(8 * 60, computer)
  expect(bundlesIn(dropbox)).toEqual([])
}, 30_000)

test('a text that comes later than the word that there is no more still reaches the browser', async () => {
  let isOnWifi = false
  const { join, live, publish, pages, wait } = await fleet('One')
  const phone = await join('phone', { isOnWifi: async () => isOnWifi })
  const computer = await join('desktop')
  const browser = await join('browser')
  await phone.client.call('settings.update', { wifiOnly: true })
  await live(6)
  publish('Two')
  await refresh(phone)
  await phone.client.call('articles.loadFull', { id: (await find(phone, 'Two')).id })
  wait(5)
  pages[site('Two')] = '<html><body><h1>Two</h1><p>Two, part 1. Subscribe.</p></body></html>'
  await refresh(computer)
  await live(12, computer, browser)
  expect(await find(browser, 'Two')).toMatchObject({ full: false, more: 'no' })
  isOnWifi = true
  await live(70)
  expect(await find(browser, 'Two')).toMatchObject({ full: true })
})

test('a new computer loads nothing that the others have dropped already', async () => {
  const titles = numbered(40)
  const { dropbox, items, join, live, publish, wait } = await fleet(...titles.slice(0, 30))
  for (const item of items) item.age = 2
  publish()
  const phone = await join('phone')
  await join('browser')
  await live(20)
  publish(...titles.slice(30))
  await refresh(phone)
  await live(12)
  expect(await idsIn(dropbox)).toHaveLength(40)
  for (let count = 0; count < 9; count++) {
    wait(day)
    await live(6)
  }
  // The newest ten of the feed.
  const left = await idsIn(dropbox)
  expect(left).toHaveLength(10)
  const computer = await join('desktop')
  await live(30)
  expect(titles.reduce((sum, title) => sum + visits([computer], site(title)), 0)).toBe(0)
  expect(await idsIn(dropbox)).toEqual(left)
}, 30_000)

test('all devices together leave no more than fits', async () => {
  const titles = numbered(200)
  const { items, join, live, publish, pages, moves, moved } = await fleet(...titles)
  for (const [at, item] of items.entries()) item.age = 1 + at / 10
  for (const title of titles)
    pages[site(title)] = page(title, 'With many words of ten letters. '.repeat(1650))
  publish()
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const computer = await join('desktop')
  await live(60)
  const asked = titles.map((title) => visits([phone, computer], site(title)))
  expect(Math.max(...asked)).toBe(1)
  // Some of the oldest are never loaded, and the others only once.
  expect(asked.filter(Boolean).length).toBeLessThan(180)
  moves.length = 0
  await live(60)
  expect(titles.map((title) => visits([phone, computer], site(title)))).toEqual(asked)
  expect(moved('upload', '.texts')).toEqual([])
  for (const title of titles.slice(-90))
    expect(await find(browser, title)).toMatchObject({ full: true })
}, 60_000)

test('a clock that was ahead does not bring an old text back', async () => {
  const { dropbox, join, live, publish, pages } = await fleet('One')
  const phone = await join('phone')
  const computer = await join('desktop')
  const browser = await join('browser')
  phone.pass(3 * day)
  await live(1, phone)
  const { id } = await find(phone, 'One')
  await phone.client.call('articles.loadFull', { id })
  await live(6, phone)
  phone.pass(-3 * day)
  await live(12)
  pages[site('One')] = page('One', 'Since then, the harbour has been closed for the night.')
  await computer.client.call('articles.loadFull', { id, again: true })
  await live(12)
  expect((await find(browser, 'One')).content).toContain('the harbour has been closed')
  // By then, the phone has put its small files together.
  for (let round = 0; round < 12; round++) {
    publish(`Round ${round}`)
    await refresh(phone)
    await live(5, phone, browser)
  }
  expect((await find(browser, 'One')).content).toContain('the harbour has been closed')
  const second = await join('browser')
  await live(5)
  expect((await find(second, 'One')).content).toContain('the harbour has been closed')
  const now = start + 5 * day * 60_000
  for (const { at } of bundlesIn(dropbox)) expect(at).toBeLessThan(now)
}, 30_000)

test('the text that was loaded while the clock was ahead can still be edited', async () => {
  const { dropbox, join, live, pages } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(1, browser)
  phone.pass(3 * 60)
  const { id } = await find(phone, 'One')
  await live(12, phone)
  expect(await idsIn(dropbox)).toEqual([id])
  phone.pass(-3 * 60)
  await live(12)
  pages[site('One')] = page('One', 'Since then, the harbour has been closed for the night.')
  await phone.client.call('articles.loadFull', { id, again: true })
  await live(70)
  expect((await find(browser, 'One')).content).toContain('the harbour has been closed')
})

/** How a browser and the phone show an article. */
const shown = async (device: Device, title: string) => {
  const { full, more, stale, words } = await find(device, title)
  return { full, more, stale, words }
}

test('after an edit, the browser hears that the text is still the right one', async () => {
  const { items, join, live, publish, pages, wait } = await fleet('One', 'Two', 'Short')
  pages[site('Short')] = '<html><body><h1>Short</h1><p>Short, part 1.</p></body></html>'
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const { words } = await find(browser, 'One')
  expect(await find(browser, 'Short')).toMatchObject({ full: false, more: 'no' })
  for (const item of items) {
    item.guid = item.title
    item.text = teaser(item.title).replace('Only the start', 'Just the very start')
  }
  // The news bring the new teaser before the phone has asked the website again, or after that.
  for (const more of [['Three'], []]) {
    publish(...more)
    await refresh(phone)
    await live(6)
    wait(60)
    await live(12)
    publish('Four')
    await refresh(phone)
    await live(12)
    for (const title of ['One', 'Two', 'Short'])
      expect(await shown(browser, title)).toEqual(await shown(phone, title))
    expect(await find(browser, 'One')).toMatchObject({ full: true, words })
    expect((await find(browser, 'One')).teaser).toMatch(/just the very start/i)
    expect(await find(browser, 'Short')).toMatchObject({ more: 'no' })
    for (const item of items) item.text = item.text?.replace('Just', 'Now just')
    wait(day)
  }
}, 30_000)

test('a text from before a correction does not count as the newest one', async () => {
  const { items, join, live, pages, publish } = await fleet('One', 'Two')
  const phone = await join('phone')
  await join('browser')
  await live(12)
  // The website lets nobody in when the feed corrects its teaser.
  delete pages[site('Two')]
  const [two] = items
  if (two) two.text = teaser('Two').replace('Only the start', 'Nobody was hurt, and only the start')
  publish('Three')
  await refresh(phone)
  await live(12, phone)
  const second = await join('browser')
  await live(5, second)
  const { full, content } = await find(second, 'Two')
  expect({ full, isWhole: content.includes('Two, part 3') }).toEqual({ full: false, isWhole: true })
  expect(await shown(second, 'Two')).toEqual(await shown(phone, 'Two'))

  // As soon as it does, the phone gets the new text without anyone opening it.
  pages[site('Two')] = page('Two').replace('Only the start', 'Nobody was hurt, and only the start')
  await live(26 * 60, phone)
  await live(5, second)
  expect(await find(second, 'Two')).toMatchObject({ full: true, stale: false })
  expect((await find(second, 'Two')).content).toContain('Nobody was hurt')
}, 30_000)

test('another storage gets all texts within an hour', async () => {
  const { dropbox, join, live } = await fleet('One', 'Two')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  // The new one is empty.
  dropbox.files.clear()
  for (const device of [phone, browser]) {
    await device.client.call('sync.disconnect', {})
    await connect(device, dropbox)
  }
  await live(70)
  expect(await idsIn(dropbox)).toHaveLength(2)
})

test('articles that nobody can or wants to load do not hide the others', async () => {
  const { join, live, pages } = await fleet('One', 'Two')
  const other = 'https://other.example/feed'
  pages[other] = rss(
    'Other',
    numbered(520, 'Other').map((title) => ({ title, text: teaser(title), age: 0.5 })),
  )
  const phone = await join('phone')
  await join('browser')
  await phone.client.call('feeds.add', { url: other })
  await phone.client.call('settings.update', { wholeArticles: false })
  const { feeds } = await phone.client.call('feeds.list', {})
  const id = feeds.find(({ url }) => url === closed)?.id as string
  await phone.client.call('feeds.update', { id, options: { fullText: true } })
  await live(12)
  expect(visits([phone], site('One'))).toBe(1)
  expect(visits([phone], site('Other 519'))).toBe(0)
})

test('apps that are at work at the same moment begin with different articles', async () => {
  const titles = numbered(60)
  const { dropbox, join, wait } = await fleet(...titles)
  const apps = [await join('phone'), await join('desktop'), await join('desktop')]
  const browser = await join('browser')
  for (let minute = 0; minute < 30; minute++) {
    wait(1)
    await Promise.all([...apps, browser].map(({ engine }) => engine.tick()))
  }
  expect(new Set(await idsIn(dropbox)).size).toBe(60)
  const asked = titles.reduce((sum, title) => sum + visits(apps, site(title)), 0)
  expect(asked).toBeLessThan(120)
}, 30_000)

test('a device with nothing to do looks into its database only now and then', async () => {
  const { join, live } = await fleet('One')
  const phone = await join('phone')
  await join('browser')
  await live(12)
  const all = vi.spyOn(phone.engine.system.db, 'all')
  const looks = () => all.mock.calls.filter(([sql]) => sql.includes('articles_whole')).length
  await live(60, phone)
  // While the browser is open, it is every few minutes.
  await live(10 * 60, phone)
  expect(looks()).toBeLessThan(30)
}, 30_000)

test('a feed that someone follows again gets its whole articles back', async () => {
  const { join, live, pages, wait } = await fleet('One')
  const other = 'https://other.example/feed'
  pages[other] = rss('Other', [{ title: 'Two', text: teaser('Two') }])
  pages[site('Two')] = page('Two')
  const phone = await join('phone')
  const browser = await join('browser')
  await phone.client.call('feeds.add', { url: other })
  await live(12)
  expect(await find(browser, 'Two')).toMatchObject({ full: true })
  const { feeds } = await phone.client.call('feeds.list', {})
  const id = feeds.find(({ url }) => url === other)?.id as string
  await browser.client.call('feeds.remove', { id })
  await live(12)
  wait(2 * day)
  for (const { engine } of [phone, browser]) await engine.prune()
  await live(6, browser)
  await expect(find(browser, 'Two')).rejects.toThrow()
  await phone.client.call('feeds.add', { url: other })
  await live(70)
  expect(await find(browser, 'Two')).toMatchObject({ full: true })
}, 30_000)

test('a page that everyone gets for a while is no article', async () => {
  const titles = ['Harbour one grows again', 'Harbour two shrinks', 'Harbour three waits']
  const { join, live, pages } = await fleet(...titles)
  const [first = '', second = '', third = ''] = titles
  pages[site(first)] = notice('Our pages are being repaired. ')
  pages[site(second)] = notice('We and our partners store cookies on your device. ')
  pages[site(third)] = '<html><body><p>Back soon.</p></body></html>'
  const phone = await join('phone')
  const browser = await join('browser')
  await live(30)
  for (const title of titles)
    expect(await find(browser, title)).toMatchObject({ full: false, more: 'likely' })
  for (const title of titles) {
    expect(visits([phone], site(title))).toBe(1)
    pages[site(title)] = page(title)
  }
  await live(26 * 60)
  for (const title of titles) expect(await find(browser, title)).toMatchObject({ full: true })
}, 30_000)

test('a website that refuses gets three requests, and the others of the same feed go on', async () => {
  const { join, live, pages, publish, items } = await fleet('One')
  const refusing = numbered(10, 'Refusing')
  publish(...refusing)
  for (const title of refusing) delete pages[site(title)]
  const phone = await join('phone')
  const browser = await join('browser')
  await live(60)
  expect(refusing.reduce((sum, title) => sum + visits([phone], site(title)), 0)).toBe(3)

  // A feed with links to many websites.
  items.length = 0
  const links = numbered(12, 'Link')
  publish(...links)
  const elsewhere = (title: string) => `https://${title.replace(/\W/g, '').toLowerCase()}.example/x`
  for (const title of links) {
    pages[closed] = pages[closed]?.replace(`${site(title)}<`, `${elsewhere(title)}<`) ?? ''
    if (!/ [012]$/.test(title)) pages[elsewhere(title)] = page(title)
  }
  await refresh(phone)
  await live(60)
  for (const title of ['Link 3', 'Link 11'])
    expect(await find(browser, title)).toMatchObject({ full: true })
}, 30_000)

test('whoever wants all articles of a feed whole gets them so in the browser, however long the start is', async () => {
  const { items, join, live, pages, publish } = await fleet('One', 'Short')
  const lines = 'The start in the feed is a long one this time. '.repeat(16)
  for (const item of items) item.text = `${teaser(item.title)}<p>${lines}</p>`
  publish()
  pages[site('One')] = page('One', lines.repeat(3))
  pages[site('Short')] = '<html><body><h1>Short</h1><p>Short, part 1.</p></body></html>'
  const phone = await join('phone')
  const browser = await join('browser')
  const [feed] = (await phone.client.call('feeds.list', {})).feeds
  await live(12)
  expect(visits([phone], site('One'))).toBe(0)
  await phone.client.call('feeds.update', { id: feed?.id as string, options: { fullText: true } })
  await live(12)
  expect(visits([phone], site('One'))).toBe(1)
  expect(await find(browser, 'One')).toMatchObject({ full: true })
  expect(await find(browser, 'Short')).toMatchObject({ full: false, more: 'no' })
})

test('the browser promises nothing that no device will do', async () => {
  const { join, live, pages, publish } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  await phone.client.call('settings.update', { wholeArticles: false })
  publish('Two')
  await refresh(phone)
  await live(12)
  const { id } = await find(browser, 'Two')
  const load = () => browser.client.call('articles.loadFull', { id })
  await expect(load()).rejects.toThrow('Flugpost on your phone or computer can.')
  delete pages[site('Two')]
  await phone.client.call('settings.update', { wholeArticles: true })
  await live(12)
  await expect(load()).rejects.toThrow('tries to load the rest the next time it runs')
})

test('what someone has opened is looked for again on the next days', async () => {
  const { join, live, publish, pages, wait } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  publish('Two')
  delete pages[site('Two')]
  await refresh(phone)
  await live(6)
  const { id } = await find(browser, 'Two')
  await browser.client.call('articles.track', { id })
  await browser.client.call('articles.mark', { ids: [id], read: true })
  await live(12)
  expect(visits([phone], site('Two'))).toBe(2)
  pages[site('Two')] = page('Two')
  await live(60)
  expect(visits([phone], site('Two'))).toBe(2)
  wait(day)
  await live(6)
  expect(await find(browser, 'Two')).toMatchObject({ full: true })
})

test('the beginning of a text does not replace all of it', async () => {
  const { dropbox, join, live, pages, wait } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const { content, id } = await find(browser, 'One')
  // By now, the website asks for money, and another device sees that first.
  const [start = ''] = pages[site('One')]?.split('One, part 2') ?? []
  pages[site('One')] = `${start} And ${'here is where you subscribe '.repeat(4)}.</p></article>`
  const computer = await join('desktop')
  await live(1, computer)
  await computer.client.call('articles.loadFull', { id })
  expect((await find(computer, 'One')).content).not.toContain('part 3')
  await live(12)
  wait(day)
  await live(12)
  expect((await find(browser, 'One')).content).toBe(content)
  const second = await join('browser')
  await live(5)
  expect((await find(second, 'One')).content).toBe(content)
  expect(await idsIn(dropbox)).toEqual([id])
  expect(visits([phone], site('One'))).toBe(1)

  // It also wins when it comes later than the beginning.
  const other = await fleet('One')
  let isOnWifi = false
  const tablet = await other.join('phone', { isOnWifi: async () => isOnWifi })
  await tablet.client.call('settings.update', { wifiOnly: true })
  await tablet.client.call('articles.loadFull', { id: (await find(tablet, 'One')).id })
  other.pages[site('One')] = pages[site('One')] ?? ''
  const laptop = await other.join('desktop')
  const page3 = await other.join('browser')
  other.wait(5)
  await other.live(12, laptop, page3)
  expect((await find(page3, 'One')).content).not.toContain('part 3')
  isOnWifi = true
  await other.live(70)
  expect((await find(page3, 'One')).content).toContain('part 3')
}, 30_000)

test('whoever opens articles during the first look waits for one file, and nothing comes twice', async () => {
  const titles = numbered(60)
  const { join, live, line, moved, pages } = await fleet(...titles)
  for (const title of titles) pages[site(title)] = page(title, long(3000))
  const phone = await join('phone')
  await join('browser')
  await live(40)
  await phone.client.call('articles.loadFull', { id: (await find(phone, 'Number 0')).id })
  const files = moved('upload', '.texts').length
  expect(files).toBeGreaterThan(2)
  const second = await join('browser')
  let open = () => {}
  const held: string[] = []
  // The first file with texts takes long.
  const isHeld = new Promise<void>((done) => {
    line.wait = (name) => {
      held.push(name)
      if (!name.endsWith('.texts') || held.filter((one) => one.endsWith('.texts')).length > 1)
        return Promise.resolve()
      done()
      return new Promise((go) => {
        open = go
      })
    }
  })
  second.pass(1)
  const tick = second.engine.tick()
  await isHeld
  const { id } = (await second.client.call('articles.list', { query: '"Number 0"' }))
    .articles[0] ?? {
    id: '',
  }
  const article = second.client.call('articles.loadFull', { id })
  open()
  expect(await article).toMatchObject({ full: true })
  // Not all of them had to come for that.
  expect(held.filter((name) => name.endsWith('.texts')).length).toBeLessThan(files)
  await tick
  const names = held.filter((name) => /(texts|index|news|start)$/.test(name))
  expect(names.length).toBe(new Set(names).size)
  for (const title of titles) expect(await find(second, title)).toMatchObject({ full: true })
}, 30_000)

test('a text that came with the news of an older version gives way to the one in the storage', async () => {
  const { dropbox, join, live } = await fleet('One')
  await join('phone')
  await join('browser')
  await live(12)
  // As older versions did it.
  for (const [name, file] of dropbox.files) {
    if (!/\.(news|start)$/.test(name)) continue
    const news = (await unpack('news', file.text)) as News
    const old = `<p>One, part 1. An old text. ${long(200)}</p>`
    for (const article of news.articles) article.whole = old
    file.text = await pack('news', news)
  }
  const second = await join('browser')
  await live(3, second)
  expect((await find(second, 'One')).content).toContain('One, part 3')
  // Without any texts beside them, it is better than nothing.
  for (const name of [...dropbox.files.keys()])
    if (/\.(texts|index)$/.test(name)) dropbox.files.delete(name)
  const third = await join('browser')
  await live(3, third)
  expect((await find(third, 'One')).content).toContain('An old text')
})
