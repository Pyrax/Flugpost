import { beforeEach, expect, test, vi } from 'vitest'
import { rss, setup, start } from '../../core/test/setup.ts'
import { setKeep } from '../src/store.ts'

setKeep({ read: () => undefined, write: () => {} })
const { patchArticles, queries } = await import('../src/data.ts')
const { earlyClient, packFront, unpackFront } = await import('../src/front.ts')
const { checkHome, homeInput, isOnHome, renewHome } = await import('../src/home.ts')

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
  expect(isKept().toSorted()).toEqual(['articles.list', 'articles.top'])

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
