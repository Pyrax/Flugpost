import { beforeEach, expect, test, vi } from 'vitest'
import type { Client, Output } from '../../core/src/index.ts'
import { rss, setup, start } from '../../core/test/setup.ts'
import { patchArticles, queries } from '../src/data.ts'
import { earlyClient, packFront, unpackFront } from '../src/front.ts'
import {
  checkHome,
  type HomeModel,
  homeInput,
  isOnHome,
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

async function visited() {
  const all = await setup({ [feed]: rss('Alpha', [{ title: 'One' }, { title: 'Two', age: 2 }]) })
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
  expect(isKept().toSorted()).toEqual(['articles.list', 'articles.sections', 'articles.top'])

  pages[feed] = rss('Alpha', [
    { title: 'Three', age: 0 },
    { title: 'One' },
    { title: 'Two', age: 2 },
  ])
  await client.call('feeds.refresh', {})
  expect(titles()).toEqual(['One', 'Two'])
  await renewHome(client)
  expect(titles()).toEqual(['Three', 'One', 'Two'])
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

test('an article that is read does not make old answers look new', async () => {
  const { client } = await visited()
  unpackFront((await packFront(client)).text)
  const [article] = queries.getQueryData<{ id: string }[]>(['articles.top', {}]) ?? []
  await queries.invalidateQueries({ queryKey: ['articles.top'] })
  patchArticles([article?.id ?? ''], { read: true })
  expect(queries.getQueryState(['articles.top', {}])?.isInvalidated).toBe(true)
})

test('no story stands twice on Home, and a folder without stories tells why', async () => {
  const { client } = await visited()
  const { articles } = await client.call('articles.list', homeInput)
  const [one, two] = articles
  if (!one || !two) throw new Error('Two articles are needed')
  const page = places({
    latest: articles,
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
