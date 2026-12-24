import { expect, test } from 'vitest'
import { articlesPerDay } from '../src/feed/amount.ts'
import { type Item, rss, setup, start } from './setup.ts'

const hour = 3_600_000
const loud = 'https://loud.example/feed'
const daily = 'https://daily.example/feed'
const rare = 'https://rare.example/feed'

/** So many articles within the 20 days after a feed was added. */
const later = (name: string, count: number): Item[] =>
  Array.from({ length: count }, (_, index) => ({
    title: `${name} ${index}`,
    age: -1 - (index * 470) / count,
  }))

/** Three feeds, followed for 20 days: one fills the list, one is read a little and one nearly always. */
async function followed() {
  const all = await setup({
    [loud]: rss('Loud', [{ title: 'Long ago', age: 500 }]),
    [daily]: rss('Daily', [{ title: 'Before', age: 24 }]),
    [rare]: rss('Rare', []),
  })
  const { client, pages, pass, engine } = all
  const feeds: Record<string, string> = {}
  for (const url of [loud, daily, rare])
    feeds[url] = (await client.call('feeds.add', { url, title: url })).id
  pages[loud] = rss('Loud', later('Rate', 400))
  pages[daily] = rss('Daily', later('Story', 100))
  pages[rare] = rss('Rare', later('Letter', 6))
  pass(20 * 24 * 60)
  await engine.tick()
  const open = async (url: string, count: number) => {
    const { articles } = await client.call('articles.list', { feedId: feeds[url], limit: 200 })
    for (const { id } of articles.slice(0, count)) await client.call('articles.track', { id })
    return articles.map(({ id }) => id)
  }
  const statistics = async () => (await client.call('stats.reading', {})).feeds
  const adviceOn = async (url: string) =>
    (await statistics()).find(({ feedId }) => feedId === feeds[url])?.advice
  return { ...all, feeds, open, statistics, adviceOn }
}

test('names a feed that fills the list and is hardly opened, until someone keeps it', async () => {
  const { client, feeds, open, statistics, adviceOn } = await followed()
  await open(daily, 14)
  // Whoever opens little everywhere learns nothing from it.
  expect(await adviceOn(loud)).toBeUndefined()
  await open(daily, 20)
  await open(rare, 5)
  await open(loud, 2)
  // What a feed brought along from its past does not count. Only the loud one is opened less than once a week.
  expect(await statistics()).toMatchObject([
    { feedId: feeds[loud], received: 400, opened: 2, advice: 'drop' },
    { feedId: feeds[daily], received: 100, opened: 20, advice: undefined },
    { feedId: feeds[rare], received: 6, opened: 5, advice: 'favor' },
  ])

  const id = feeds[loud] as string
  await client.call('feeds.update', { id, options: { keep: true } })
  expect(await adviceOn(loud)).toBeUndefined()
  await client.call('feeds.update', { id, options: { keep: false } })
  expect(await adviceOn(loud)).toBe('drop')
})

test('does not name a feed that is opened most days, also when others are opened far more', async () => {
  const { open, adviceOn } = await followed()
  await open(loud, 15)
  await open(daily, 40)
  await open(rare, 6)
  expect(await adviceOn(loud)).toBeUndefined()
})

test('a feed is of use as well when its articles are kept, or told in an alert', async () => {
  const { client, feeds, open, adviceOn } = await followed()
  await open(daily, 30)
  await open(rare, 5)
  const ids = await open(loud, 0)
  expect(await adviceOn(loud)).toBe('drop')
  await client.call('articles.mark', { ids: ids.slice(0, 20), bookmarked: true })
  expect(await adviceOn(loud)).toBeUndefined()

  expect(await adviceOn(rare)).toBe('favor')
  const { id: folder } = await client.call('folders.add', { name: 'Letters' })
  await client.call('feeds.update', { id: feeds[rare] as string, folderId: folder })
  const spec = { folders: [folder] }
  await client.call('rules.save', { kind: 'alert', name: 'Letters', spec })
  expect(await adviceOn(rare)).toBeUndefined()
})

test('muted articles were neither sent nor opened', async () => {
  const { client, open, statistics } = await followed()
  await open(loud, 9)
  await open(rare, 1)
  await client.call('rules.save', { kind: 'mute', name: 'Rate', spec: { terms: ['Rate'] } })
  expect((await statistics()).map(({ received, opened }) => [received, opened])).toEqual([
    [100, 0],
    [6, 1],
    [0, 0],
  ])
})

test('counts the days of the calendar and not steps of 24 hours', async () => {
  const { client, pass } = await setup({
    [rare]: rss('Rare', [{ title: 'One' }, { title: 'Two' }]),
  })
  await client.call('settings.update', { timeZone: 'Europe/Berlin' })
  await client.call('feeds.add', { url: rare })
  const { articles } = await client.call('articles.list', {})
  // It is one o'clock in the afternoon there.
  await client.call('articles.track', { id: articles[0]?.id ?? '', seconds: 40 })
  pass(12 * 60)
  await client.call('articles.track', { id: articles[1]?.id ?? '', seconds: 20 })
  expect((await client.call('stats.reading', {})).daily).toEqual([
    { day: 0, opened: 1, seconds: 20 },
    { day: 1, opened: 1, seconds: 40 },
  ])
})

test('marks only what is older as read, and tells before how much stays', async () => {
  const items = [2, 20, 30, 80, 200].map((age) => ({ title: `Of ${age} hours`, age }))
  const { client } = await setup({ [daily]: rss('Daily', items) })
  const { id } = await client.call('feeds.add', { url: daily })
  const { articles } = await client.call('articles.list', {})
  await client.call('articles.mark', { ids: articles.map(({ id }) => id), read: false })

  expect(await client.call('articles.countUnread', { feedId: id })).toEqual({
    total: 5,
    recent: [
      { days: 1, unread: 2 },
      { days: 3, unread: 3 },
      { days: 7, unread: 4 },
    ],
  })
  const { ids } = await client.call('articles.markAllRead', { olderThan: 1 })
  expect(ids).toHaveLength(3)
  const left = await client.call('articles.list', { view: 'unread' })
  expect(left.articles.map(({ title }) => title)).toEqual(['Of 2 hours', 'Of 20 hours'])
})

test('estimates how much a feed sends only where its dates allow it', () => {
  const every = (hours: number, count: number) =>
    Array.from({ length: count }, (_, index) => start - (index + 1) * hours * hour)
  // Thirty articles of the last ten hours. Few will follow in the night.
  expect(articlesPerDay(every(1 / 3, 30), start)).toBe(50)
  expect(articlesPerDay([...every(1, 40), start - 9000 * hour], start)).toBe(20)
  // Most feeds send few articles, and nothing is said about those.
  expect(articlesPerDay(every(8, 60), start)).toBeUndefined()
  // All with the time of the visit, all at once this morning, or too few to tell.
  expect(articlesPerDay(Array(40).fill(start), start)).toBeUndefined()
  expect(articlesPerDay([...Array(200).fill(start - 8 * hour), start], start)).toBeUndefined()
  expect(articlesPerDay(every(0.5, 12), start)).toBeUndefined()
})
