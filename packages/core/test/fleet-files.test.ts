import { expect, test } from 'vitest'
import { bundlesIn, find, fleet, idsIn, numbered, page, site } from './fleet.ts'
import { connect, long, refresh } from './pair.ts'

/** As a blog with WordPress has them, with each size twice. */
const picture = (id: string) => {
  const sizes = (kind: string) =>
    [320, 480, 640, 800, 1024, 1280, 1600, 2048]
      .map(
        (width) =>
          `https://cdn.example.com/uploads/2026/12/${id}-${width}.${kind}?quality=80&strip=all&w=${width} ${width}w`,
      )
      .join(', ')
  return `<figure><picture><source type="image/webp" srcset="${sizes('webp')}">
    <img src="https://cdn.example.com/${id}.jpg" srcset="${sizes('jpg')}" alt="The harbour"></picture></figure>`
}

test('files full of pictures are not written again and again', async () => {
  const titles = numbered(420)
  const { dropbox, join, live, moves, moved, pages, publish } = await fleet(...titles)
  const bodies = titles.map((title) =>
    page(title, long(400)).replaceAll(/<\/p>/g, () => `</p>${picture(title).repeat(3)}`),
  )
  const show = () => {
    for (const [at, title] of titles.entries()) pages[site(title)] = bodies[at] ?? ''
  }
  show()
  const phone = await join('phone')
  await join('browser')
  await live(200)
  expect(await idsIn(dropbox)).toHaveLength(titles.length)
  expect(bundlesIn(dropbox).length).toBeGreaterThan(10)
  const counts: number[] = []
  for (let round = 0; round < 4; round++) {
    publish(`Round ${round}`)
    show()
    await refresh(phone)
    moves.length = 0
    await live(5)
    counts.push(moved('upload', '.texts').length)
  }
  expect(counts).toEqual([1, 1, 1, 1])
}, 60_000)

test('whoever takes a larger storage because the old one was full gets new texts at once', async () => {
  const { dropbox, join, live, publish, room } = await fleet('One', 'Two')
  const phone = await join('phone')
  const browser = await join('browser')
  room.for = (name) => !/\.(texts|index)$/.test(name)
  await live(12)
  expect(bundlesIn(dropbox)).toEqual([])
  room.for = () => true
  dropbox.files.clear()
  for (const device of [phone, browser]) {
    await device.client.call('sync.disconnect', {})
    await connect(device, dropbox)
  }
  await live(12)
  expect(await idsIn(dropbox)).toHaveLength(2)
  publish('Three')
  await refresh(phone)
  await live(60)
  expect(await find(browser, 'Three')).toMatchObject({ full: true })
})

test.each([
  ['letters in another form', 'Größte Fähre der Küste läuft auf Grund', undefined],
  ['a short title that differs', 'US GDP up 3%', 'Growth of the GDP in the US is at 3%'],
  ['a Japanese title that differs', '日本の首相、辞任を表明', '岸田首相が辞任を表明した'],
  ['a Chinese title that differs', '中国经济增长超出预期', '中国经济增长超预期'],
])('takes the page of an article with %s', async (_, title, other = title) => {
  const { items, join, live, pages, publish } = await fleet(title)
  for (const item of items) item.text = '<p>What only the feed says of it.</p>'
  publish()
  pages[site(title)] = page(title)
    .replaceAll(title, other)
    .replaceAll(/[äöüß]/g, (letter) => `&#${letter.codePointAt(0)};`)
  await join('phone')
  const browser = await join('browser')
  await live(12)
  expect(await find(browser, title)).toMatchObject({ full: true })
})

test('whoever goes through many articles quickly waits for one list of the storage', async () => {
  const titles = numbered(12)
  const { dropbox, join, live } = await fleet(...titles)
  // Nobody can load them.
  await join('phone', {}, titles.map(site))
  const browser = await join('browser')
  await live(8)
  const ids = await Promise.all(titles.map(async (title) => (await find(browser, title)).id))
  let free = () => {}
  dropbox.pause = new Promise((done) => {
    free = done
  })
  const before = dropbox.log.length
  const work = ids.map((id) => browser.client.call('articles.loadFull', { id }).catch(() => {}))
  setTimeout(free, 50)
  await Promise.all(work)
  const lists = dropbox.log.slice(before).filter((one) => one.endsWith('list_folder'))
  expect(lists).toHaveLength(1)
})

test('a server on Cloudflare looks into its database only now and then, also while the page is open', async () => {
  const { dropbox, join, live } = await fleet('One')
  await join('phone')
  const server = await join('server', { visitsAtOnce: 15 })
  const browser = await join('browser')
  await live(12)
  const asked: string[] = []
  const { all } = server.engine.system.db
  server.engine.system.db.all = (sql, params) => {
    asked.push(sql)
    return all(sql, params)
  }
  await live(60, server, browser)
  const looks = asked.filter((sql) => sql.includes('INDEXED BY articles_whole'))
  expect(looks.length).toBeGreaterThan(0)
  expect(looks.length).toBeLessThan(5)
  expect(await idsIn(dropbox)).toHaveLength(1)
})

test('a look into another storage that fails is made up for soon', async () => {
  const { dropbox, join, live } = await fleet('One', 'Two')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  dropbox.files.clear()
  for (const device of [phone, browser]) {
    await device.client.call('sync.disconnect', {})
    await connect(device, dropbox)
  }
  const { http } = dropbox
  let failures = 0
  // The news are there already when the network is gone for a moment.
  dropbox.http = (url, options) => {
    const isThere = [...dropbox.files.keys()].some((name) => name.endsWith('.start'))
    if (failures > 0 || !isThere || !url.endsWith('list_folder')) return http(url, options)
    failures++
    return Promise.reject(new TypeError('fetch failed'))
  }
  await live(70)
  expect(failures).toBe(1)
  expect(await idsIn(dropbox)).toHaveLength(2)
})

test('in a storage with little room, texts that nobody needs any more give way to new ones', async () => {
  const before = numbered(20)
  const { dropbox, items, join, live, pages, publish, room, wait } = await fleet(...before)
  for (const title of before) pages[site(title)] = page(title, long(3000))
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const isText = (name: string) => /\.(texts|index)$/.test(name)
  const held = () =>
    [...dropbox.files].reduce((sum, [name, { text }]) => sum + (isText(name) ? text.length : 0), 0)
  const most = held() + 20_000
  room.for = (name, size) => !isText(name) || held() + size <= most
  wait(9 * 24 * 60)
  const next = Array.from({ length: 12 }, (_, at) => `Later ${at}`)
  publish(...next)
  for (const item of items) if (next.includes(item.title)) item.age = -9 * 24
  publish()
  for (const title of next) pages[site(title)] = page(title, long(3000))
  await refresh(phone)
  await live(12)
  for (const title of next) expect(await find(browser, title)).toMatchObject({ full: true })
}, 30_000)

test('a text that was loaded on the go reaches the browser, also when the article gets a later date', async () => {
  let isOnWifi = false
  const { items, join, live, publish } = await fleet('One')
  const phone = await join('phone', { isOnWifi: async () => isOnWifi })
  await phone.client.call('settings.update', { wifiOnly: true })
  const browser = await join('browser')
  await live(12)
  await phone.client.call('articles.loadFull', { id: (await find(phone, 'One')).id })
  await live(12)
  for (const item of items) item.age = -0.5
  publish()
  await refresh(phone)
  isOnWifi = true
  await live(70)
  expect(await find(browser, 'One')).toMatchObject({ full: true })
})
