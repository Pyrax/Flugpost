import { QueryObserver } from '@tanstack/react-query'
import { beforeEach, expect, test, vi } from 'vitest'
import type { ArticleRow, Input, Output } from '../../core/src/index.ts'
import { openNodeDb } from '../../core/src/sqlite-node.ts'
import { rss, setup, start } from '../../core/test/setup.ts'
import {
  follow,
  keepStill,
  knownArticle,
  patchArticles,
  prepareArticles,
  queries,
} from '../src/data.ts'
import { earlyClient, packFront, unpackFront } from '../src/front.ts'
import {
  checkHome,
  dropTeaser,
  type HomeModel,
  homeInput,
  markSummary,
  namesOf,
  newFirst,
  places,
  prepareHome,
  renewHome,
} from '../src/home.ts'
import { seenIn } from '../src/lists.ts'

const feed = 'https://alpha.example/feed'
const rowsIn = (input: object = homeInput) =>
  queries
    .getQueryData<{ pages: { articles: ArticleRow[] }[] }>(['articles.list', input])
    ?.pages.flatMap(({ articles }) => articles)
const titles = (input?: object) => rowsIn(input)?.map(({ title }) => title)
const topKey = ['articles.top', { onHome: true }]
const topTitles = () => queries.getQueryData<{ title: string }[]>(topKey)?.map(({ title }) => title)
/** The screens follow a change after 150 milliseconds, and nothing tells when nothing had to be loaded. */
const settled = () => new Promise((resolve) => setTimeout(resolve, 300))

beforeEach(() => {
  // Only the clock: the engine rests between two articles, which would never end otherwise.
  vi.useFakeTimers({ now: start, toFake: ['Date'] })
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  queries.clear()
  return () => {
    vi.useRealTimers()
    vi.unstubAllGlobals()
  }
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
  expect(queries.getQueryData(topKey)).toHaveLength(2)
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

test('what arrives never moves Home, and a visit begins with it', async () => {
  const { client, pages, pass } = await visited()
  await prepareHome(client, true)
  await renewHome(client)
  const stop = follow(client, checkHome)
  const shown = () => [titles(), topTitles()?.length]
  const three = { title: 'Three', age: 0 }
  pages[feed] = rss('Alpha', [three, { title: 'One' }, { title: 'Two', age: 2 }])
  pass(40)
  await client.call('feeds.refresh', {})
  await settled()
  expect(shown()).toEqual([['One', 'Two'], 2])

  const briefing = ['summaries.visit', {}]
  const since = () => queries.getQueryData<{ since?: number }>(['home.get', {}])?.since
  queries.setQueryData(briefing, { id: 'visit-before', content: 'Old news.' })
  await renewHome(client)
  expect(shown()).toEqual([['Three', 'One', 'Two'], 3])
  // The line where the new ones end and the briefing belong to the same visit as the stories.
  expect(queries.getQueryData(['home.get', {}])).toMatchObject({ since: start, arrived: 1 })
  expect(queries.getQueryData(briefing)).toBeUndefined()

  pass(5)
  queries.setQueryData(briefing, { id: `visit-${start}`, content: 'New news.' })
  await renewHome(client)
  expect(since()).toBe(start)
  expect(queries.getQueryData(briefing)).toBeDefined()
  pass(40)
  await renewHome(client)
  expect(since()).toBe(start + 45 * 60_000)
  stop()
})

test('a filter that hides one article takes only that one out of an open list', async () => {
  const { client, pages, pass } = await visited()
  await client.call('rules.save', { kind: 'mute', name: 'Soup', spec: { terms: ['soup'] } })
  const unread = { view: 'unread' } as const
  await Promise.all([prepareHome(client, true), prepareArticles(client, unread, false)])
  const stop = follow(client, checkHome)
  const two = { title: 'Two about soup', guid: 'Two', age: 2 }
  pages[feed] = rss('Alpha', [{ title: 'Three', age: 0 }, { title: 'One' }, two])
  pass(40)
  await client.call('feeds.refresh', {})
  await settled()
  expect([titles(), titles(unread), topTitles()]).toEqual([['One'], ['One'], ['One']])
  stop()
})

test('a list that did not load without a connection comes when there is one again', async () => {
  const { client } = await visited()
  const unread = { view: 'unread' } as const
  vi.spyOn(client, 'call').mockRejectedValueOnce(new Error('There is no connection.'))
  await prepareArticles(client, unread, false)
  expect(titles(unread)).toBeUndefined()
  const stop = follow(client, checkHome)
  const [first] = (await client.call('articles.list', homeInput)).articles
  await client.call('articles.mark', { ids: [first?.id ?? ''], bookmarked: true })
  await vi.waitFor(() => expect(titles(unread)).toEqual(['One', 'Two']))
  stop()
})

test('Home and the lists behind another page hold what the person chose there', async () => {
  const { client } = await visited()
  const unread = { view: 'unread' } as const
  await Promise.all([prepareHome(client, true), prepareArticles(client, unread, false)])
  const stop = follow(client, checkHome)
  const lists = () => [titles(), titles(unread), topTitles()?.toSorted()]
  const [first] = (await client.call('articles.list', homeInput)).articles
  patchArticles([first?.id ?? ''], { read: true })
  await client.call('articles.mark', { ids: [first?.id ?? ''], read: true })
  await client.call('settings.update', { textSize: 'large' })
  await settled()
  expect(lists()).toEqual([
    ['One', 'Two'],
    ['One', 'Two'],
    ['One', 'Two'],
  ])

  await client.call('articles.mark', { ids: [first?.id ?? ''], read: false })
  await client.call('settings.update', { order: 'oldest' })
  await vi.waitFor(() => expect(titles(unread)).toEqual(['Two', 'One']))
  // The front page is about what is new.
  expect(titles()).toEqual(['One', 'Two'])

  const { id } = await client.call('rules.save', {
    kind: 'mute',
    name: 'Two',
    spec: { terms: ['two'] },
  })
  await vi.waitFor(() => expect(lists()).toEqual([['One'], ['One'], ['One']]))
  await client.call('rules.remove', { id })
  await vi.waitFor(() =>
    expect(lists()).toEqual([
      ['One', 'Two'],
      ['Two', 'One'],
      ['One', 'Two'],
    ]),
  )

  const [{ id: gone } = { id: '' }] = (await client.call('feeds.list', {})).feeds
  await client.call('feeds.remove', { id: gone })
  await vi.waitFor(() => expect(lists()).toEqual([[], [], []]))
  // An empty page fills on its own.
  await client.call('feeds.add', { url: feed })
  await vi.waitFor(() => expect(titles()).toEqual(['One', 'Two']))
  stop()
})

test('whoever has scrolled far down keeps the list, unless something new has come', async () => {
  const { client, pages, pass } = await visited()
  pass(40)
  unpackFront((await packFront(client)).text)
  type Page = Pick<Output<'articles.list'>, 'articles'>
  type Pages = { pages: Page[]; pageParams: undefined[] }
  const listKey = ['articles.list', homeInput]
  const loadMore = () =>
    queries.setQueryData<Pages>(listKey, (old) => ({
      pages: [...(old?.pages ?? []), { articles: [] }],
      pageParams: [undefined, undefined],
    }))
  loadMore()
  const count = () => queries.getQueryData<Pages>(listKey)?.pages.length
  await renewHome(client)
  expect(count()).toBe(2)

  // It was published before the first one, so it comes further down.
  pages[feed] = rss('Alpha', [{ title: 'One' }, { title: 'Late', age: 1.5 }])
  await client.call('feeds.refresh', {})
  await renewHome(client)
  expect(count()).toBe(1)
  expect(titles()).toEqual(['One', 'Late', 'Two'])

  // A window that was not told about it, such as without a connection, lets go of a folder now.
  loadMore()
  const { folderId } = await client.call('feeds.move', {
    ids: (await client.call('feeds.list', {})).feeds.map(({ id }) => id),
    folder: 'Loud',
  })
  await client.call('folders.update', { id: folderId ?? '', options: { onHome: false } })
  await renewHome(client)
  expect([titles(), topTitles()]).toEqual([[], []])
})

test('Home takes over what was read elsewhere, but never undoes a tap that came in between', async () => {
  const { client } = await visited()
  unpackFront((await packFront(client)).text)
  const unread = { view: 'unread' } as const
  await prepareArticles(client, unread, false)
  const { articles } = await client.call('articles.list', homeInput)
  const [one = '', two = ''] = articles.map(({ id }) => id)
  const read = () =>
    queries
      .getQueryData<{ id: string; read: boolean }[]>(topKey)
      ?.filter((article) => article.read)
      .map(({ id }) => id)
  await client.call('articles.mark', { ids: [one], read: true })
  const check = checkHome(client)
  patchArticles([two], { read: true })
  await check
  expect(read()?.toSorted()).toEqual([one, two].toSorted())
  expect(titles()).toEqual(['One', 'Two'])
  // A list of unread articles keeps them, too.
  expect(rowsIn(unread)?.map(({ title, read }) => [title, read])).toEqual([
    ['One', true],
    ['Two', true],
  ])
})

test('Home keeps a bookmark that was set while it was renewed', async () => {
  const { client } = await visited()
  await prepareHome(client, true)
  const [one] = (await client.call('articles.list', homeInput)).articles
  const renewed = renewHome(client)
  patchArticles([one?.id ?? ''], { bookmarked: true, read: true })
  await renewed
  const marks = rowsIn()?.map(({ title, bookmarked, read }) => [title, bookmarked, read])
  expect(marks).toEqual([
    ['One', true, true],
    ['Two', false, false],
  ])
  // The engine never heard of it here, and the next time it knows better.
  await renewHome(client)
  expect(rowsIn()?.[0]).toMatchObject({ bookmarked: false })
})

test('the lists follow another device in what it chose, and not in what it read', async () => {
  const here = await visited()
  const there = await visited()
  const unread = { view: 'unread' } as const
  await Promise.all([prepareHome(here.client, true), prepareArticles(here.client, unread, false)])
  const stop = follow(here.client, checkHome)
  const sync = async () => {
    there.pass(1)
    await here.client.call('sync.exchange', { data: await there.client.call('data.export', {}) })
  }
  const [one, two] = (await there.client.call('articles.list', {})).articles
  await there.client.call('articles.mark', { ids: [one?.id ?? ''], read: true })
  await sync()
  await vi.waitFor(() => expect(rowsIn(unread)?.map(({ read }) => read)).toEqual([true, false]))

  const saved = { view: 'bookmarks' } as const
  await here.client.call('articles.mark', { ids: [one?.id ?? ''], bookmarked: true })
  await prepareArticles(here.client, saved, false)
  await there.client.call('articles.mark', { ids: [two?.id ?? ''], bookmarked: true })
  await sync()
  await vi.waitFor(() => expect(titles(saved)?.toSorted()).toEqual(['One', 'Two']))

  await there.client.call('settings.update', { order: 'oldest' })
  await sync()
  await vi.waitFor(() => expect(titles(unread)).toEqual(['Two']))
  const [{ id } = { id: '' }] = (await there.client.call('feeds.list', {})).feeds
  await there.client.call('feeds.remove', { id })
  await sync()
  await vi.waitFor(() => expect([titles(), titles(unread)]).toEqual([[], []]))
  stop()
})

test('bookmarks and notes from another window come into an open list, and what is removed here stays', async () => {
  const { client } = await visited()
  const [one, two] = rowsIn() ?? (await client.call('articles.list', homeInput)).articles
  const saved = { view: 'bookmarks' } as const
  const noted = { query: 'has:note' }
  // As in the hand of someone else, because every window with a server hears of all marks.
  const mark = (id = '', bookmarked = true) =>
    client.call('articles.mark', { ids: [id], bookmarked })
  await mark(one?.id)
  await client.call('articles.note', { id: one?.id ?? '', text: 'Milk' })
  for (const input of [saved, noted]) await prepareArticles(client, input, false)
  const stop = follow(client, checkHome)
  await mark(one?.id, false)
  // A note on something else brings nothing into the bookmarks.
  const open = ['articles.get', { id: two?.id }]
  queries.setQueryData(open, { id: two?.id, noteText: '' })
  await client.call('articles.note', { id: two?.id ?? '', text: 'Tea' })
  expect(queries.getQueryData(open)).toMatchObject({ noteText: 'Tea' })
  await vi.waitFor(() => expect(titles(noted)).toEqual(['One', 'Two']))
  expect(titles(saved)).toEqual(['One'])
  await mark(two?.id)
  await vi.waitFor(() => expect(titles(saved)).toEqual(['Two']))
  stop()
})

test('a row that shows a note goes on with the one of now, and no other row begins to show it', async () => {
  const [here, there] = [await visited(), await visited()]
  const [one, two] = (await here.client.call('articles.list', homeInput)).articles.map(
    ({ id }) => id,
  )
  const long = `${'Nothing of interest. '.repeat(9)}Buy milk`
  await here.client.call('articles.note', { id: one ?? '', text: '**Milk** and tea' })
  await here.client.call('articles.note', { id: two ?? '', text: long })
  const [noted, found] = [{ query: 'has:note' }, { query: 'milk' }]
  await prepareHome(here.client, true)
  for (const input of [noted, found]) await prepareArticles(here.client, input, false)
  const lines = (input: Input<'articles.list'>) => rowsIn(input)?.map(({ noteLine }) => noteLine)
  const stop = follow(here.client, checkHome)
  const middle = '… of interest. Buy milk'
  expect([lines(noted)?.[0], lines(found)]).toEqual(['Milk and tea', ['Milk and tea', middle]])

  await here.client.call('articles.note', { id: one ?? '', text: 'Milk and *honey*' })
  expect([lines(noted)?.[0], lines(found)]).toEqual(['Milk and honey', ['Milk and honey', middle]])
  await there.client.call('sync.exchange', { data: await here.client.call('data.export', {}) })
  there.pass(1)
  await there.client.call('articles.note', { id: one ?? '', text: '' })
  await here.client.call('sync.exchange', { data: await there.client.call('data.export', {}) })
  // The other one has not changed, so it stays at the place that was found.
  await vi.waitFor(() => expect(lines(found)).toEqual(['', middle]))
  expect(lines(homeInput)).toEqual([undefined, undefined])
  stop()
})

test('an article that changed elsewhere is loaded again, also when another one was marked since', async () => {
  const get = (id: string) => ['articles.get', { id }]
  for (const id of ['one', 'two']) queries.setQueryData(get(id), { id, noteText: '' })
  await queries.invalidateQueries({ queryKey: get('one') })
  patchArticles(['two'], { read: true })
  expect(queries.getQueryState(get('one'))?.isInvalidated).toBe(true)
  expect(queries.getQueryState(get('two'))?.isInvalidated).toBe(false)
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

test('a folder leaves Home at once, and comes back to it, here and from another device', async () => {
  const other = 'https://beta.example/feed'
  const { client, pages, pass } = await visited()
  const { id } = await client.call('folders.add', { name: 'Loud' })
  pages[other] = rss('Beta', [{ title: 'Three', age: 3 }])
  await client.call('feeds.add', { url: other, folderId: id })
  const { feeds } = await client.call('feeds.list', {})
  const unread = { view: 'unread' } as const
  await Promise.all([prepareHome(client, true), prepareArticles(client, unread, false)])
  const stop = follow(client, checkHome)
  const all = ['One', 'Two', 'Three']
  const shows = (expected: string[]) =>
    vi.waitFor(() =>
      expect([titles(), topTitles()?.toSorted()]).toEqual([expected, expected.toSorted()]),
    )
  await shows(all)
  const [first] = rowsIn(unread) ?? []
  patchArticles([first?.id ?? ''], { read: true })
  await client.call('articles.mark', { ids: [first?.id ?? ''], read: true })
  await client.call('folders.update', { id, options: { onHome: false } })
  await shows(['One', 'Two'])
  // The lists have nothing to do with it, so what was read stays in them.
  await settled()
  expect(titles(unread)).toEqual(all)

  // What arrives there is not announced on Home either.
  pages[other] = rss('Beta', [
    { title: 'Four', age: 0 },
    { title: 'Three', age: 3 },
  ])
  pass(40)
  expect((await client.call('feeds.refresh', { onHome: true })).added).toBe(0)
  await renewHome(client)
  await shows(['One', 'Two'])

  await client.call('feeds.update', { id: feeds[1]?.id ?? '', folderId: null })
  await shows(['Four', ...all])
  await client.call('feeds.update', { id: feeds[1]?.id ?? '', folderId: id })
  await shows(['One', 'Two'])

  const data = (await client.call('data.export', {})) as { folders: object[] }
  pass(5)
  const time = Date.now()
  const folders = data.folders.map((folder) => ({
    ...folder,
    options: {},
    optionsChangedAt: time,
    updatedAt: time,
  }))
  await client.call('sync.exchange', { data: { ...data, folders } })
  await shows(['Four', ...all])
  stop()
})

test('no story stands twice on Home', async () => {
  const { client } = await visited()
  const { articles } = await client.call('articles.list', homeInput)
  const [one, two] = articles
  const page = places({ list: articles } as unknown as HomeModel)
  expect(page.take(articles, 1)).toEqual([one])
  expect(page.take(articles, 1)).toEqual([two])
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

test('marks what came after a list was loaded only where nobody looks at that list', () => {
  const list = { view: 'unread', feedId: 'a' } as const
  const queryKey = ['articles.list', list]
  queries.setQueryData(queryKey, { pages: [{ articles: [], loadedAt: start }], pageParams: [] })
  expect(seenIn({ feedId: 'a' }).before).toBeUndefined()
  const stop = new QueryObserver(queries, { queryKey, staleTime: Infinity }).subscribe(() => {})
  expect(seenIn({ feedId: 'a' }).before).toBe(start)
  expect(seenIn({ feedId: 'b' }).before).toBeUndefined()
  stop()
  expect(seenIn({ feedId: 'a' }).before).toBeUndefined()
})

test('names the sender of an email, and the feed only next to them', () => {
  const feedId = `mail-${'a'.repeat(24)}`
  const email = { feedId, feedTitle: 'Family', author: 'Anna Berg' }
  const feeds = new Map([['f1', 'My Alpha']])
  expect(namesOf(email, feeds)).toEqual({ outlet: 'Anna Berg', feed: 'Family' })
  // In the list of this feed, and where both have the same name, it would say nothing.
  expect(namesOf(email)).toEqual({ outlet: 'Anna Berg' })
  expect(namesOf(email, new Map([[feedId, 'Anna Berg']])).feed).toBeUndefined()
  expect(namesOf({ ...email, author: null }, feeds)).toEqual({ outlet: 'Family' })
  // Many people write for an outlet, and it is still the outlet that one looks for.
  const article = { feedId: 'f1', feedTitle: 'Alpha', author: 'Anna Berg' }
  expect(namesOf(article, feeds)).toEqual({ outlet: 'My Alpha' })
  expect(namesOf(article)).toEqual({ outlet: undefined })
})
