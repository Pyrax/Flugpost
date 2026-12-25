import { InfiniteQueryObserver } from '@tanstack/react-query'
import { beforeEach, expect, test, vi } from 'vitest'
import type { ArticleRow, Client, Output, Topic } from '../../core/src/index.ts'
import { openNodeDb } from '../../core/src/sqlite-node.ts'
import { rss, setup, start } from '../../core/test/setup.ts'
import { knownArticle, patchArticles, queries } from '../src/data.ts'
import { earlyClient, packFront, unpackFront } from '../src/front.ts'
import {
  checkHome,
  checkLists,
  dropTeaser,
  type HomeModel,
  homeInput,
  isOnHome,
  keepStill,
  listStays,
  markSummary,
  newFirst,
  places,
  prepareHome,
  renewHome,
} from '../src/home.ts'

const feed = 'https://alpha.example/feed'
const titles = () =>
  queries
    .getQueryData<{ pages: { articles: { title: string }[] }[] }>(['articles.list', homeInput])
    ?.pages.flatMap(({ articles }) => articles.map(({ title }) => title))

beforeEach(() => {
  // Only the clock: the engine rests between two articles, which would never end otherwise.
  vi.useFakeTimers({ now: start, toFake: ['Date'] })
  queries.clear()
  return () => vi.useRealTimers()
})

async function visited(db = openNodeDb(':memory:')) {
  const pages = { [feed]: rss('Alpha', [{ title: 'One' }, { title: 'Two', age: 2 }]) }
  const all = await setup(pages, {}, undefined, db)
  await all.client.call('feeds.add', { url: feed })
  await all.client.call('home.visit', {})
  return all
}

test('Home begins with what it showed last, and asks again as soon as the engine is there', async () => {
  const { client } = await visited()
  unpackFront((await packFront(client)).text)
  expect(titles()).toEqual(['One', 'Two'])
  expect(queries.getQueryData(['articles.top', {}])).toHaveLength(2)
  expect(queries.getQueryData(['feeds.list', {}])).toEqual(await client.call('feeds.list', {}))
  expect(queries.getQueryState(['feeds.list', {}])?.isInvalidated).toBe(true)
  // Only a visit to Home changes its stories.
  expect(queries.getQueryState(['articles.list', homeInput])?.isInvalidated).toBe(false)
})

test('after a while, the greeting is the one of the next visit', async () => {
  const { client } = await visited()
  const { text } = await packFront(client)
  const greeting = () => queries.getQueryData<{ since?: number }>(['home.get', {}])
  unpackFront(text)
  expect(greeting()?.since).toBeUndefined()
  queries.clear()
  vi.setSystemTime(start + 31 * 60_000)
  unpackFront(text)
  expect(greeting()?.since).toBe(start)
})

test('a list knows more about an article than Home behind it', async () => {
  const { client } = await visited()
  unpackFront((await packFront(client)).text)
  const [row] = (await client.call('articles.list', {})).articles
  const page = { articles: [{ ...row, bookmarked: true }] }
  queries.setQueryData(
    ['articles.list', { view: 'bookmarks' }],
    { pages: [page] },
    { updatedAt: start + 1000 },
  )
  expect(knownArticle(row?.id ?? '')?.bookmarked).toBe(true)
})

test('without articles there is nothing to show first', async () => {
  const { client } = await setup()
  expect(await packFront(client)).toEqual({ text: '', photos: [] })
  unpackFront('')
  expect(titles()).toBeUndefined()
})

test('the stories stay while someone reads them', async () => {
  const { client, pages, pass } = await visited()
  const isKept = () =>
    queries
      .getQueryCache()
      .findAll({ predicate: isOnHome })
      .map(({ queryKey: [name] }) => name)
  expect(isKept()).toEqual([])
  vi.setSystemTime(start + 40 * 60_000)
  pass(40)
  unpackFront((await packFront(client)).text)
  expect(isKept().toSorted()).toEqual([
    'articles.list',
    'articles.sections',
    'articles.top',
    'summaries.teaser',
  ])

  pages[feed] = rss('Alpha', [
    { title: 'Three', age: 0 },
    { title: 'One' },
    { title: 'Two', age: 2 },
  ])
  await client.call('feeds.refresh', {})
  expect(titles()).toEqual(['One', 'Two'])
  await renewHome(client)
  expect(titles()).toEqual(['Three', 'One', 'Two'])
  // The line where the new ones end belongs to the same visit as the stories.
  expect(queries.getQueryData(['home.get', {}])).toMatchObject({ since: start, arrived: 1 })
})

test('whoever has scrolled far down keeps the list, unless something new has come', async () => {
  const { client, pages, pass } = await visited()
  pass(40)
  unpackFront((await packFront(client)).text)
  type Page = Pick<Output<'articles.list'>, 'articles'>
  type Pages = { pages: Page[]; pageParams: undefined[] }
  const listKey = ['articles.list', homeInput]
  queries.setQueryData<Pages>(listKey, (old) => ({
    pages: [...(old?.pages ?? []), { articles: [] }],
    pageParams: [undefined, undefined],
  }))
  const count = () => queries.getQueryData<Pages>(listKey)?.pages.length
  await renewHome(client)
  expect(count()).toBe(2)

  // It was published before the first one, so it comes further down.
  pages[feed] = rss('Alpha', [{ title: 'One' }, { title: 'Late', age: 1.5 }])
  await client.call('feeds.refresh', {})
  await renewHome(client)
  expect(count()).toBe(1)
  expect(titles()).toEqual(['One', 'Late', 'Two'])
})

test('Home takes over what was read elsewhere, but never undoes a tap that came in between', async () => {
  const { client } = await visited()
  unpackFront((await packFront(client)).text)
  const { articles } = await client.call('articles.list', homeInput)
  const [one = '', two = ''] = articles.map(({ id }) => id)
  const read = () =>
    queries
      .getQueryData<{ id: string; read: boolean }[]>(['articles.top', {}])
      ?.filter((article) => article.read)
      .map(({ id }) => id)
  await client.call('articles.mark', { ids: [one], read: true })
  const check = checkHome(client)
  patchArticles([two], { read: true })
  await check
  expect(read()?.toSorted()).toEqual([one, two].toSorted())
  expect(titles()).toEqual(['One', 'Two'])
})

test('the newest summary is there from the start, and stays until there is another one', async () => {
  const db = openNodeDb(':memory:')
  const { client } = await visited(db)
  const write = (id: string, at: number) =>
    db.run(
      `INSERT INTO summaries (id, user_id, kind, title, content, sources, model, articles, starts_at, ends_at, created_at)
        VALUES (?1, 'local', 'day', 'Thursday', '**Trains** led the day. [1]', '[]', 'large', 1, ?2, ?2, ?2)`,
      [id, at],
    )
  await write('today', start)
  const teaser = () => queries.getQueryData<HomeModel['teaser']>(['summaries.teaser', {}])
  unpackFront((await packFront(client)).text)
  expect(teaser()).toMatchObject({ id: 'today', text: 'Trains led the day.', read: false })

  // It was opened while the page asked how things are.
  const check = checkHome(client)
  await markSummary(client, 'today')
  await check
  expect(teaser()).toMatchObject({ id: 'today', read: true })
  await renewHome(client)
  expect(teaser()).toMatchObject({ id: 'today', read: true })

  await write('next', start + 24 * 3_600_000)
  await renewHome(client)
  expect(teaser()).toMatchObject({ id: 'next', read: false })
  await client.call('summaries.remove', { id: 'next' })
  await checkHome(client)
  expect(teaser()).toMatchObject({ id: 'today', read: true })

  // Whoever deletes one on its page comes back to the one before it.
  await write('last', start + 25 * 3_600_000)
  await renewHome(client)
  await client.call('summaries.remove', { id: 'last' })
  dropTeaser('last')
  await queries.invalidateQueries({ queryKey: ['summaries.teaser', {}] })
  await prepareHome(client, true)
  expect(teaser()).toMatchObject({ id: 'today' })

  // Where there was none, it waits for the next visit instead of moving what someone reads.
  dropTeaser('today')
  keepStill()
  await checkHome(client)
  expect(teaser()).toBeNull()
  await renewHome(client)
  expect(teaser()).toMatchObject({ id: 'today' })
})

const loadFeeds = async (client: Client) =>
  queries.setQueryData(['feeds.list', {}], await client.call('feeds.list', {}))
const sections = () =>
  queries
    .getQueriesData<Output<'articles.sections'>>({ queryKey: ['articles.sections'] })
    .flatMap(([, data]) => data ?? [])
const rowsOf = () =>
  sections().flatMap(({ articles }) => articles.map(({ title, read }) => [title, read]))

test('a folder on Home keeps its stories during a visit, and begins the next one with unread ones', async () => {
  const { client } = await visited()
  const { id } = await client.call('folders.add', { name: 'Rare' })
  const [feed] = (await client.call('feeds.list', {})).feeds
  await client.call('feeds.update', { id: feed?.id ?? '', folderId: id })
  unpackFront((await packFront(client)).text)
  expect(sections()).toEqual([])

  // Whoever turns it on elsewhere and goes back finds it there.
  expect(prepareHome(client, true)).toBeUndefined()
  await client.call('folders.update', { id, options: { home: true } })
  await loadFeeds(client)
  await prepareHome(client, true)
  expect(prepareHome(client, true)).toBeUndefined()
  expect(rowsOf()).toEqual([
    ['One', false],
    ['Two', false],
  ])

  const [one, two] = sections()[0]?.articles ?? []
  patchArticles([one?.id ?? ''], { read: true })
  await client.call('articles.mark', { ids: [one?.id ?? '', two?.id ?? ''], read: true })
  await checkHome(client)
  expect(rowsOf()).toEqual([
    ['One', true],
    ['Two', true],
  ])
  await renewHome(client)
  expect(sections()).toEqual([{ id, feeds: [feed?.id], articles: [] }])
})

test('a folder that comes to Home leaves the others alone, and a long one also takes over what was read elsewhere', async () => {
  const other = 'https://beta.example/feed'
  const stories = (count: number) =>
    Array.from({ length: count }, (_, age) => ({ title: `Story ${age}`, age: age + 1 }))
  const { client } = await setup({
    [feed]: rss('Alpha', stories(20)),
    [other]: rss('Beta', [{ title: 'One' }]),
  })
  const folders: string[] = []
  for (const url of [feed, other]) {
    const { id: folderId } = await client.call('folders.add', { name: url })
    folders.push(folderId)
    await client.call('feeds.add', { url, folderId })
  }
  const [long = '', short = ''] = folders
  await client.call('folders.update', { id: long, options: { home: true } })
  await loadFeeds(client)
  await prepareHome(client, false)
  const ids = sections()[0]?.articles.map(({ id }) => id) ?? []
  expect(ids).toHaveLength(8)
  const [here = '', elsewhere = ''] = ids
  patchArticles([here], { read: true })
  await client.call('articles.mark', { ids: [here, elsewhere], read: true })
  await client.call('folders.update', { id: short, options: { home: true } })
  await loadFeeds(client)
  await prepareHome(client, true)
  expect(sections().map(({ id }) => id)).toEqual([long, short])
  const read = () => sections()[0]?.articles.flatMap(({ id, read }) => (read ? [id] : []))
  expect(sections()[0]?.articles.map(({ id }) => id)).toEqual(ids)
  expect(read()).toEqual([here])
  await checkHome(client)
  expect(read()).toEqual([here, elsewhere])
})

test('no story stands twice on Home, and a folder without stories tells why', async () => {
  const { client } = await visited()
  const { articles } = await client.call('articles.list', homeInput)
  const [one, two] = articles
  if (!one || !two) throw new Error('Two articles are needed')
  const page = places({
    list: articles,
    sections: [
      { id: 'a', name: 'Both', articles },
      { id: 'b', name: 'Only the headline', articles: [one] },
      { id: 'c', name: 'All read', articles: [] },
    ],
  } as unknown as HomeModel)
  expect(page.take(articles, 1)).toEqual([one])
  expect(page.sections().map(({ id, articles, isAbove }) => [id, articles, isAbove])).toEqual([
    ['a', [two], false],
    ['b', [], true],
    ['c', [], false],
  ])
  expect(page.rest()).toEqual([])
})

test('new articles stand first, also when they came late, and nothing is put above someone who scrolls on', () => {
  const page = (...ids: string[]) => ({ articles: ids.map((id) => ({ id }) as ArticleRow) })
  const isNew = ({ id }: ArticleRow) => id.startsWith('new')
  const ids = (...pages: ReturnType<typeof page>[]) => newFirst(pages, isNew).map(({ id }) => id)
  expect(ids(page('new 1', 'old 1', 'new 2', 'old 2'))).toEqual([
    'new 1',
    'new 2',
    'old 1',
    'old 2',
  ])
  expect(ids(page('new 1'), page('old 1', 'new 2'), page('new 3', 'old 2'))).toEqual([
    'new 1',
    'new 2',
    'old 1',
    'new 3',
    'old 2',
  ])
  expect(ids(page('new 1'), page('new 2'))).toEqual(['new 1', 'new 2'])
})

test('an open list keeps its articles when settings change or another device was used', async () => {
  const { client } = await visited()
  const queryKey = ['articles.list', { view: 'unread' }]
  const leave = new InfiniteQueryObserver<Output<'articles.list'>>(queries, {
    queryKey,
    queryFn: () => client.call('articles.list', { view: 'unread' }),
    initialPageParam: undefined,
    getNextPageParam: () => undefined,
  }).subscribe(() => {})
  const rows = () =>
    queries
      .getQueryData<{ pages: { articles: ArticleRow[] }[] }>(queryKey)
      ?.pages.flatMap(({ articles }) => articles.map(({ title, read }) => [title, read]))
  await vi.waitFor(() => expect(rows()).toHaveLength(2))
  const [one] = (await client.call('articles.list', {})).articles
  await client.call('articles.mark', { ids: [one?.id ?? ''], read: true })
  await checkLists(client)
  expect(rows()).toEqual([
    ['One', true],
    ['Two', false],
  ])

  const stays = (...topics: Topic[]) => {
    const query = queries.getQueryCache().find({ queryKey })
    return query && listStays(query, new Set(topics))
  }
  expect(stays('settings', 'articles')).toBe(true)
  expect(stays('rules')).toBe(true)
  // A rule has hidden something.
  expect(stays('rules', 'articles')).toBe(false)
  leave()
  expect(stays('settings')).toBe(false)
})

test('questions wait for the engine, and whoever left before hears nothing', async () => {
  const { client } = await visited()
  const { promise, resolve } = Promise.withResolvers<typeof client>()
  const early = earlyClient(promise)
  const heard: string[] = []
  early.subscribe(() => heard.push('stayed'))
  early.subscribe(() => heard.push('left'))()
  const answer = early.call('feeds.list', {})
  resolve(client)
  expect((await answer).feeds).toHaveLength(1)
  await early.call('settings.update', { sounds: false })
  expect(new Set(heard)).toEqual(new Set(['stayed']))
})
