import { expect, test } from 'vitest'
import { shownText } from '../src/content/whole.ts'
import { find, fleet, idsIn, page, site, teaser, visits } from './fleet.ts'
import { connect, type Device, long, open, pair } from './pair.ts'
import { type Item, rss } from './setup.ts'

const day = 24 * 60
const refresh = ({ client }: Device) => client.call('feeds.refresh', {})
const news = 'Since then, the harbour has been closed for the night.'
/** What someone sees of an article. */
const shown = async (device: Device, title: string) => {
  const article = await find(device, title)
  const { full, stale, words, content } = article
  return { full, stale, words, content, says: shownText(article) }
}
/** The feed corrects the beginning of an article. Without an id of its own, a corrected article would be another one. */
const correct = (items: Item[], title: string, start: string) => {
  for (const item of items) item.guid = item.title
  const item = items.find((one) => one.title === title)
  if (item) item.text = teaser(title).replace('Only the start', start)
}
const corrected = (title: string, start: string, more = news) =>
  page(title, more).replace('Only the start', start)

test.each([
  ['with another text on the website', news],
  ['with the same text on the website', ''],
])('a text from between two edits does not count as the newest one, %s', async (_, more) => {
  const { items, join, live, pages, publish, wait } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  // The browser is closed for a while.
  correct(items, 'One', 'Just the very start')
  if (more) pages[site('One')] = page('One', more)
  publish('Two')
  await refresh(phone)
  await live(6, phone)
  wait(60)
  await live(12, phone)
  expect(await find(phone, 'One')).toMatchObject({ full: true })
  correct(items, 'One', 'Nobody was hurt, and only the start')
  publish('Three')
  await refresh(phone)
  await live(6, phone)
  await live(5, browser)
  expect(await shown(browser, 'One')).toEqual(await shown(phone, 'One'))
  expect(await find(browser, 'One')).toMatchObject({ full: false })
})

test('a browser that notices an edit first does not take the text from before it for the newest one', async () => {
  const items: Item[] = [{ title: 'One', guid: 'One', text: teaser('One') }]
  const pages: Record<string, string> = { [open]: rss('Open', items), [site('One')]: page('One') }
  let isOnWifi = false
  const { dropbox, phone, browser, live } = await pair(pages, { isOnWifi: async () => isOnWifi })
  await phone.client.call('feeds.add', { url: open })
  await phone.client.call('settings.update', { wifiOnly: true })
  await connect(phone, dropbox)
  await connect(browser, dropbox)
  await live(6, phone, browser)
  isOnWifi = true
  await live(12, phone)
  expect(await idsIn(dropbox)).toHaveLength(1)
  // The phone sleeps.
  correct(items, 'One', 'Nobody was hurt, and only the start')
  pages[open] = rss('Open', items)
  browser.pass(60)
  await refresh(browser)
  await live(5, browser)
  const { full, teaser: said, content } = await find(browser, 'One')
  expect({ full, isThere: content.includes('part 3') }).toEqual({ full: false, isThere: true })
  expect(said).toContain('Nobody was hurt')
})

test('a new browser shows the correction above a text from before it', async () => {
  const { items, join, live, pages, publish } = await fleet('One', 'Two')
  const phone = await join('phone')
  await join('browser')
  await live(12)
  delete pages[site('Two')]
  correct(items, 'Two', 'Nobody was hurt, and only the start')
  publish('Three')
  await refresh(phone)
  await live(12, phone)
  const second = await join('browser')
  await live(5, second)
  const seen = await shown(second, 'Two')
  expect(seen).toEqual(await shown(phone, 'Two'))
  expect(seen.says).toContain('Nobody was hurt')
})

test('an app that has missed an edit does not make the newest text an old one', async () => {
  const { items, join, live, pages, publish, wait } = await fleet('One', 'Two')
  const phone = await join('phone')
  const computer = await join('desktop')
  const browser = await join('browser')
  await live(12)
  publish('Three')
  await refresh(phone)
  await refresh(computer)
  await live(6)
  // The computer sleeps while the website corrects the article.
  correct(items, 'Three', 'Just the very start')
  publish()
  pages[site('Three')] = corrected('Three', 'Just the very start')
  wait(60)
  await refresh(phone)
  await live(70, phone, browser)
  publish('Four')
  await refresh(phone)
  await live(10, phone, browser)
  const before = await find(browser, 'Three')
  expect(before).toMatchObject({
    full: true,
    content: expect.stringContaining(news),
    teaser: expect.stringContaining('Just the very start'),
  })
  // Then other news push it out of the feed. The phone is off, and the computer goes on.
  items.splice(1, 1)
  publish('Five')
  await live(6 * 60, computer, browser)
  const { full, content } = await find(browser, 'Three')
  expect({ full, content }).toEqual({ full: true, content: before.content })
}, 30_000)

test('an app that came after an edit does not make the old text the newest one', async () => {
  const { items, join, live, pages, publish, wait } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  correct(items, 'One', 'Nobody was hurt, and only the start')
  delete pages[site('One')]
  publish('Zero')
  await refresh(phone)
  await live(12)
  expect(await find(browser, 'One')).toMatchObject({ full: false })
  // For this one, the article has always been like that.
  const computer = await join('desktop')
  await live(6)
  for (const title of ['Two', 'Three']) {
    wait(60)
    publish(title)
    await refresh(computer)
    await live(6, computer, browser)
  }
  expect(await find(browser, 'Three')).toMatchObject({ full: true })
  expect(await shown(browser, 'One')).toEqual(await shown(phone, 'One'))
})

test('looking for edits by hand does not take back that a text is still the right one', async () => {
  const { items, join, live, publish, wait } = await fleet('One', 'Two')
  const phone = await join('phone')
  const computer = await join('desktop')
  const browser = await join('browser')
  await live(12)
  correct(items, 'Two', 'Just the very start')
  publish()
  // Only the computer hears of it.
  await refresh(computer)
  wait(60)
  await live(24, computer, browser)
  expect(visits([computer], site('Two'))).toBe(1)
  wait(30)
  const { id } = await find(computer, 'Two')
  await computer.client.call('articles.loadFull', { id, again: true })
  await live(12, computer, browser)
  const second = await join('browser')
  for (const minutes of [12, 6 * 60]) {
    await live(minutes, computer, second, browser)
    for (const device of [second, browser])
      expect(await shown(device, 'Two')).toEqual(await shown(computer, 'Two'))
  }
  expect(await find(second, 'Two')).toMatchObject({ full: true })
  await live(60)
  expect(await shown(second, 'Two')).toEqual(await shown(phone, 'Two'))
}, 30_000)

test('after an edit, the beginning does not replace the whole text either, in no file', async () => {
  const { dropbox, items, join, live, pages, publish, wait } = await fleet('One', 'Two')
  pages[site('Two')] = page('Two', long(500))
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  const before = await find(browser, 'Two')
  expect(before.words).toBeGreaterThan(600)
  correct(items, 'Two', 'Just the very start')
  publish()
  // By now, the website shows only the beginning.
  pages[site('Two')] = page('Two')
  await refresh(phone)
  wait(60)
  await live(12)
  expect((await find(browser, 'Two')).content).toBe(before.content)
  // So many small files become a large one.
  for (let round = 0; round < 11; round++) {
    publish(`Round ${round}`)
    await refresh(phone)
    await live(5)
  }
  expect(new Set(await idsIn(dropbox)).size).toBe(13)
  expect((await find(browser, 'Two')).content).toBe(before.content)
}, 30_000)

test('the browser promises no more of an article when its website shows less since an edit', async () => {
  const { items, join, live, pages, publish, wait } = await fleet('One')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  correct(items, 'One', 'Just the very start')
  pages[site('One')] =
    `${page('One').split('One, part 2')[0]} And here is where you subscribe.</p></article></body></html>`
  publish('Two')
  await refresh(phone)
  await live(6)
  const { id } = await find(browser, 'One')
  const load = () => browser.client.call('articles.loadFull', { id })
  await expect(load()).rejects.toThrow('sends it here')
  wait(day)
  await live(12)
  expect(await find(browser, 'One')).toMatchObject({ full: false, words: 11 })
  await expect(load()).rejects.toThrow('site.example does not let a page in a browser read it')
  await expect(load()).rejects.not.toThrow('sends it here')
})

test('an edited text reaches a browser that has the article as a bookmark', async () => {
  const { join, live, pages, wait } = await fleet('One')
  const phone = await join('phone')
  const computer = await join('desktop')
  await join('browser')
  await live(12)
  const { id } = await find(phone, 'One')
  await computer.client.call('articles.loadFull', { id })
  await computer.client.call('articles.mark', { ids: [id], bookmarked: true })
  await live(5)
  wait(60)
  pages[site('One')] = page('One', news)
  await phone.client.call('articles.loadFull', { id, again: true })
  await live(12)
  const browser = await join('browser')
  await live(5)
  expect(await find(browser, 'One')).toMatchObject({ full: true, stale: false })
  expect((await find(browser, 'One')).content).toContain(news)
})

test('a text that was loaded on the go and sent in the evening is the newest version', async () => {
  let isOnWifi = false
  const { join, live, pages, wait } = await fleet('One')
  const phone = await join('phone', { isOnWifi: async () => isOnWifi })
  await phone.client.call('settings.update', { wifiOnly: true })
  const computer = await join('desktop')
  await join('browser')
  await live(12)
  // Someone reads the edited text on the phone.
  wait(60)
  pages[site('One')] = page('One', news)
  const { id } = await find(phone, 'One')
  await phone.client.call('articles.loadFull', { id })
  wait(60)
  const browser = await join('browser')
  await live(3, browser, computer)
  expect(await find(browser, 'One')).toMatchObject({ full: true })
  isOnWifi = true
  await live(70)
  expect((await find(browser, 'One')).content).toContain(news)
  const { versions, isBehind } = await browser.client.call('articles.versions', { id })
  expect(isBehind).toBe(false)
  expect(versions.map(({ whole }) => whole?.includes(news))).toEqual([true, false])
})

test('a browser whose clock was behind for a while gets the edited texts', async () => {
  const { items, join, live, pages, publish, wait } = await fleet('One', 'Two')
  const phone = await join('phone')
  const browser = await join('browser')
  await live(12)
  for (const title of ['One', 'Two']) {
    correct(items, title, 'Just the very start')
    pages[site(title)] = corrected(title, 'Just the very start')
  }
  publish()
  await refresh(phone)
  wait(60)
  await live(12, phone)
  // Two hours, as after another system has written its local time into the clock.
  browser.pass(-120)
  await live(12)
  browser.pass(120)
  await live(2 * 60)
  for (const title of ['One', 'Two'])
    expect(await find(browser, title)).toMatchObject({
      full: true,
      content: expect.stringContaining(news),
    })
}, 30_000)
