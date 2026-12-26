import type {
  Article,
  ArticleRow,
  Client,
  CommandName,
  Input,
  Output,
  Settings,
  Topic,
} from '@flugpost/core'
import { storageTrouble } from '@flugpost/core/db'
import { type Fields, fieldsOf, isRecord } from '@flugpost/core/fields'
import {
  type InfiniteData,
  keepPreviousData,
  type Query,
  QueryClient,
  type QueryKey,
  type UseQueryResult,
  useInfiniteQuery,
  useQuery,
} from '@tanstack/react-query'
import { createContext, useContext, useEffect } from 'react'
import { play } from './feedback.ts'
import { t } from './language.ts'
import { followChanges } from './pace.ts'

import { pathOf } from './route.ts'
import { store } from './store.ts'
import { during, rememberUndo, settle, toast } from './toast.ts'

export const ClientContext = createContext<Client | undefined>(undefined)

export function useClient(): Client {
  const client = useContext(ClientContext)
  if (!client) throw new Error('No client')
  return client
}

export const queries = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: Number.POSITIVE_INFINITY,
      retry: false,
      refetchOnWindowFocus: false,
      // Most apps carry their data with them. Where it is on a server, an error says more than waiting forever.
      networkMode: 'always',
    },
    mutations: { networkMode: 'always' },
  },
})

/** What a command reads. When one of these topics changes, its answer is loaded again. */
const readsFrom: Partial<Record<CommandName | 'head', Topic[]>> = {
  'articles.get': ['articles', 'texts', 'settings'],
  'articles.versions': ['articles'],
  // Lists and Home stay as they are while someone reads. What is new only announces itself.
  'articles.list': ['lists'],
  'articles.top': ['lists'],
  // Home itself looks for folders that have other feeds, see fillSections.
  'articles.sections': ['lists'],
  head: ['lists', 'articles'],
  'home.get': ['articles', 'feeds', 'rules'],
  'feeds.list': ['feeds', 'articles', 'notices'],
  'settings.get': ['settings'],
  'rules.list': ['rules'],
  'notices.list': ['notices'],
  'summaries.list': ['summaries'],
  'summaries.get': ['summaries'],
  'summaries.teaser': ['summaries'],
  'summaries.visit': ['ai', 'settings', 'summaries'],
  'chat.list': ['chats'],
  'chat.get': ['chats'],
  'ai.state': ['ai'],
  'ai.device': ['ai'],
  'accounts.me': ['accounts'],
  'accounts.devices': ['accounts'],
  'accounts.list': ['accounts'],
  'groups.list': ['accounts', 'feeds'],
  'sync.state': ['settings', 'connections'],
  'push.state': ['settings'],
  'markdown.state': ['settings', 'connections'],
  'plugins.list': ['settings'],
  'plugins.offers': ['settings'],
  'connections.list': ['connections'],
  'connections.catalog': ['connections'],
  'mail.list': ['connections'],
  'discover.browse': ['feeds'],
  'stats.reading': ['articles', 'feeds', 'rules'],
  'storage.state': ['storage'],
}

/**
 * Settings that the engine has not saved yet. What it answers in the meantime does not know about them,
 * and would take back for a moment what someone has just chosen.
 */
const unsaved = new Set<Input<'settings.update'>>()

/** The settings with some of them changed. Groups such as notifications can change in part. */
export function patchSettings(settings: Settings, patch: Input<'settings.update'>): Settings {
  const next: Fields = { ...settings }
  for (const [key, value] of Object.entries(patch))
    next[key] = isRecord(value) ? { ...fieldsOf(next[key]), ...value } : value
  return next as unknown as Settings
}

async function read<Name extends CommandName>(
  client: Client,
  name: Name,
  input: Input<Name>,
): Promise<Output<Name>> {
  const answer: Output<Name> = await client.call(name, input)
  if (name !== 'settings.get') return answer
  return [...unsaved].reduce(patchSettings, answer as Settings) as Output<Name>
}

/**
 * Shows a change of the settings until `save` is done, whatever the engine answers in between. It gets the change with
 * the switch for a look of its own, when that is still on its way: a theme could overtake it, and change all devices.
 */
export async function changeSettings(
  patch: Input<'settings.update'>,
  save: (patch: Input<'settings.update'>) => Promise<Settings | false>,
): Promise<boolean> {
  const queryKey = ['settings.get', {}]
  const show = (settings: Settings) => queries.setQueryData(queryKey, settings)
  const before = queries.getQueryData<Settings>(queryKey)
  const { ownLook } = [...unsaved].findLast((one) => one.ownLook !== undefined) ?? {}
  unsaved.add(patch)
  if (before) show(patchSettings(before, patch))
  const saved = await save(ownLook === undefined ? patch : { ownLook, ...patch })
  unsaved.delete(patch)
  const after = saved || before
  if (after) show([...unsaved].reduce(patchSettings, after))
  // An answer that is still on its way may be older than the change, so it is asked for again.
  void queries.invalidateQueries({ queryKey })
  return saved !== false
}

/** Whoever comes back from a long article finds Home and the lists as they were. The rest is kept for five minutes. */
const gcTime = 30 * 60_000
const longer = new Set<CommandName>([
  'articles.top',
  'articles.sections',
  'home.get',
  'notices.list',
  'summaries.teaser',
  'summaries.visit',
])

/** How a command is asked and where its answer is kept. */
export const queryOf = <Name extends CommandName>(
  client: Client,
  name: Name,
  input: Input<Name>,
) => ({
  queryKey: [name, input] as const,
  queryFn: () => read(client, name, input),
  ...(longer.has(name) && { gcTime }),
})

/** These change without telling, such as with every article that was read, so their pages load them each time they open. */
const changing = new Set<CommandName>([
  'ai.state',
  'ai.device',
  'ai.models',
  'accounts.list',
  'accounts.devices',
  'stats.reading',
])

export function useData<Name extends CommandName>(
  name: Name,
  input: Input<Name> = {} as Input<Name>,
  {
    enabled = true,
    keep = false,
    every,
  }: {
    enabled?: boolean
    keep?: boolean
    /** Milliseconds until it is loaded again, 0 for never. It can depend on what is there. */
    every?: number | ((now: Output<Name> | undefined) => number)
  } = {},
): UseQueryResult<Output<Name>, Error> {
  const client = useClient()
  return useQuery<Output<Name>, Error>({
    ...queryOf(client, name, input),
    enabled,
    refetchInterval:
      typeof every === 'function'
        ? ({ state }: Query<Output<Name>>) => every(state.data) || false
        : every,
    refetchOnMount: changing.has(name) ? 'always' : undefined,
    ...(keep ? { placeholderData: keepPreviousData } : {}),
  } as Parameters<typeof useQuery<Output<Name>, Error>>[0])
}

export type ListInput = Input<'articles.list'>
type ListPage = Output<'articles.list'>

const articlesQuery = (client: Client, input: ListInput) => ({
  queryKey: ['articles.list', input],
  queryFn: ({ pageParam }: { pageParam: string | undefined }) =>
    readPage(client, { ...input, cursor: pageParam }),
  initialPageParam: undefined as string | undefined,
  getNextPageParam: (page: ListPage) => page.cursor,
  gcTime,
})

/** `isReturn` tells whether the person came back to the list. Then it is still the one they left. */
export function useArticles(input: ListInput, enabled = true, isReturn = () => false) {
  const client = useClient()
  return useInfiniteQuery({
    ...articlesQuery(client, input),
    // A list stays as it is while someone reads it. Opening it anew loads it again.
    staleTime: 0,
    // A list that was prepared before it is shown does not have to be loaded twice.
    refetchOnMount: ({ state }) => !isReturn() && Date.now() - state.dataUpdatedAt > 1500,
    refetchOnReconnect: false,
    // While someone types a search, what was found last stays until the next answer is there.
    placeholderData: input.query ? keepPreviousData : undefined,
    enabled,
  })
}

/** Loads the beginning of a list before it is shown. Whoever comes back finds the one they left. */
export function prepareArticles(
  client: Client,
  input: ListInput,
  isReturn: boolean,
): Promise<unknown> | undefined {
  const { data, dataUpdatedAt = 0 } = queries.getQueryState(['articles.list', input]) ?? {}
  if (data && (isReturn || Date.now() - dataUpdatedAt < 1500)) return undefined
  return queries.prefetchInfiniteQuery({ ...articlesQuery(client, input), staleTime: 0, pages: 1 })
}

/** Loads what a page will ask for. Holds nothing when it is here already. */
export function prepareData<Name extends CommandName>(
  client: Client,
  name: Name,
  input: Input<Name> = {} as Input<Name>,
): Promise<unknown> | undefined {
  const query = queryOf(client, name, input)
  return queries.getQueryData(query.queryKey) === undefined
    ? queries.prefetchQuery(query)
    : undefined
}

/**
 * Runs a command and says what went wrong. `wait` tells what is going on, where no button shows that it takes a while.
 * What the app does by itself is not worth a message when nothing can be stored. Home says that once.
 */
export function useRun() {
  const client = useClient()
  return async <Name extends CommandName>(
    name: Name,
    input: Input<Name>,
    wait?: string,
    isByItself = false,
  ): Promise<Output<Name> | false> => {
    try {
      const work = client.call(name, input)
      const result = await (wait ? during(wait, work) : work)
      settle(name)
      return result
    } catch (error) {
      if (isByItself && storageTrouble(error)) return false
      play('error')
      // Only the settings of AI help, such as when there is none or its limit is reached.
      const place = pathOf({ view: 'settings', id: 'ai' })
      const isElsewhere = (error as { status?: number }).status === 402 && location.hash !== place
      const action = isElsewhere && {
        label: t('Settings'),
        run: () => {
          location.hash = place
        },
      }
      toast(messageOf(error), { tone: 'error', action: action || undefined, of: name })
      return false
    }
  }
}

/** What is wrong with the file that has everything in it, in words that help. */
function storageProblem(error: unknown): string | undefined {
  const trouble = storageTrouble(error)
  if (trouble === 'full') return t('This device is full. Free some space and try again.')
  if (trouble === 'closed') return t('Flugpost may not write to the folder of its data.')
  // Home and the page that did not load lead to Rescue.tsx.
  if (trouble === 'damaged') return t('Some of your data on this device is damaged.')
  return undefined
}

export function messageOf(error: unknown): string {
  // The commands of the app give a text alone.
  const text = error instanceof Error ? error.message : typeof error === 'string' && error
  if (!text) return t('Something went wrong. Try it again.')
  // What Linux says about notifications.
  if (/DBus\.Error\.ServiceUnknown/.test(text))
    return t('This desktop has no service that shows notifications.')
  return storageProblem(error) ?? text
}

/** The rows of every list and of Home. */
const loadedRows = (): ArticleRow[] => [
  ...(queries.getQueryData<ArticleRow[]>(['articles.top', {}]) ?? []),
  ...queries
    .getQueriesData<Output<'articles.sections'>>({ queryKey: ['articles.sections'] })
    .flatMap(([, sections]) => sections?.flatMap(({ articles }) => articles) ?? []),
  ...queries
    .getQueriesData<InfiniteData<ListPage>>({ queryKey: ['articles.list'] })
    .flatMap(([, data]) => data?.pages.flatMap(({ articles }) => articles) ?? []),
]

/** Puts other rows in the place of the loaded ones, wherever they are. */
function changeRows(
  change: <Row extends ArticleRow>(row: Row) => Row,
  gone = new Set<string>(),
): void {
  const update = <Data>(queryKey: QueryKey, changed: (data: Data) => Data) => {
    // It is as old as before. Otherwise a list that is opened now would not be loaded again, and an article that has
    // changed on another device would stay as it was here.
    for (const { queryKey: key, state } of queries.getQueryCache().findAll({ queryKey })) {
      queries.setQueryData<Data>(key, (data) => data && changed(data), {
        updatedAt: state.dataUpdatedAt,
      })
      if (state.isInvalidated)
        void queries.invalidateQueries({ queryKey: key, exact: true, refetchType: 'none' })
    }
  }
  const inside = <Part extends { articles: ArticleRow[] }>(part: Part): Part => ({
    ...part,
    articles: part.articles.filter(({ id }) => !gone.has(id)).map(change),
  })
  update<InfiniteData<ListPage>>(['articles.list'], (data) => ({
    ...data,
    pages: data.pages.map(inside),
  }))
  update<ArticleRow[]>(['articles.top'], (top) => top.filter(({ id }) => !gone.has(id)).map(change))
  update<Output<'articles.sections'>>(['articles.sections'], (sections) => sections.map(inside))
  update<Output<'articles.get'>>(['articles.get'], change)
}

/** Only a row that shows the note goes on with the one of now. Without one it is empty, and the article is there again. */
const lineFor = (row: ArticleRow, line = '') => (row.noteLine === undefined ? undefined : line)

/** Changes rows in every loaded list at once, before the engine has answered. */
export function patchArticles(ids: string[], patch: Partial<Article>): void {
  const changed = new Set(ids)
  changeRows((row) => {
    if (!changed.has(row.id)) return row
    return { ...row, ...patch, noteLine: lineFor(row, patch.noteLine ?? row.noteLine) }
  })
}

/** Takes over what was read or changed elsewhere. Which articles a list holds and where they are stays the same. */
export async function checkRows(client: Client): Promise<void> {
  const before = new Set(loadedRows())
  const ids = [...new Set([...before].map(({ id }) => id))]
  const found = new Map<string, ArticleRow>()
  // One question takes 200 articles.
  for (let at = 0; at < ids.length; at += 200) {
    const part = { ids: ids.slice(at, at + 200), limit: 200 }
    for (const row of (await client.call('articles.list', part)).articles) found.set(row.id, row)
  }
  changeRows((row) => {
    const now = found.get(row.id)
    // A row that was opened or marked in the meantime is another object by now, and newer than the answer.
    if (!now || !before.has(row)) return row
    // The one of a search can be from the middle of the note.
    const noteLine = now.noteAt === row.noteAt ? row.noteLine : lineFor(row, now.noteLine)
    return { ...row, ...now, noteLine, others: row.others }
  })
}

/**
 * To be called before rows are asked for again. The function that it gives shows the answer, and then puts back what
 * someone has marked since, because the answer does not know about it.
 */
export function keepingMarks(): (show: () => void) => void {
  const before = new Set(loadedRows())
  return (show) => {
    const marked = new Map(loadedRows().flatMap((row) => (before.has(row) ? [] : [[row.id, row]])))
    show()
    changeRows((row) => {
      const { read, bookmarked, note } = marked.get(row.id) ?? row
      return { ...row, read, bookmarked, note }
    })
  }
}

/** An article that some list or page has loaded already, as whoever asked last got it. The others may be older. */
export function knownArticle(id: string): ArticleRow | undefined {
  const copies = <Data>(queryKey: QueryKey, rowsOf: (data: Data) => ArticleRow[]) =>
    queries
      .getQueryCache()
      .findAll({ queryKey })
      .flatMap(({ state: { data, dataUpdatedAt: at } }) => {
        const row = (data ? rowsOf(data as Data) : []).find((row) => row.id === id)
        return row ? [{ row, at }] : []
      })
  return [
    ...copies<ArticleRow>(['articles.get', { id }], (article) => [article]),
    ...copies<ArticleRow[]>(['articles.top'], (top) => top),
    ...copies<Output<'articles.sections'>>(['articles.sections'], (sections) =>
      sections.flatMap(({ articles }) => articles),
    ),
    ...copies<InfiniteData<ListPage>>(['articles.list'], ({ pages }) =>
      pages.flatMap(({ articles }) => articles),
    ),
  ].sort((a, b) => b.at - a.at)[0]?.row
}

/** Marks on their way to the engine. What it says about their articles may be older than the screen. */
const marking = new Set<Input<'articles.mark'>>()
/** The last ones that it has. A list that was asked for earlier does not know them, such as in a new tab. */
let marked: { input: Input<'articles.mark'>; at: number }[] = []

/** A page of a list, with everything that was marked since it was asked for. */
export async function readPage(client: Client, input: ListInput): Promise<ListPage> {
  const start = Date.now()
  const page = await client.call('articles.list', input)
  const newer = [...marked.filter(({ at }) => at >= start).map(({ input }) => input), ...marking]
  const renew = (row: ArticleRow) =>
    Object.assign({}, row, ...newer.map(({ ids, ...patch }) => ids.includes(row.id) && patch))
  return { ...page, articles: page.articles.map(renew) }
}

/**
 * On the first visit ever, the articles come in one feed after the other. Home takes them in until someone reads further
 * down, or opens or marks one. From then on it keeps still and offers them.
 */
export const isGrowing = store(true)
export const keepStill = () => isGrowing.set(false)

export function useMarks() {
  const run = useRun()
  const save = async (input: Input<'articles.mark'>, isByItself?: boolean) => {
    keepStill()
    marking.add(input)
    const answer = await run('articles.mark', input, undefined, isByItself)
    marking.delete(input)
    if (answer !== false) marked = [...marked.slice(-9), { input, at: Date.now() }]
    return answer
  }
  /** Says whether it has worked. `isByItself` is for articles that someone has only opened or passed. */
  const read = async (ids: string[], read = true, isByItself = false): Promise<boolean> => {
    patchArticles(ids, { read })
    // One request takes 500 articles. A whole month of news can be more.
    for (let at = 0; at < ids.length; at += 500) {
      const part = ids.slice(at, at + 500)
      if ((await save({ ids: part, read }, isByItself)) !== false) continue
      patchArticles(ids.slice(at), { read: !read })
      return false
    }
    return true
  }
  /** A story that several outlets report on is read once, not once for each of them. */
  const readStories = (
    list: Pick<ArticleRow, 'id' | 'others'>[],
    isRead = true,
    isByItself = false,
  ) =>
    read(
      list.flatMap(({ id, others }) => [id, ...others.map((other) => other.id)]),
      isRead,
      isByItself,
    )
  return {
    read,
    readStories,
    readStory: (story: Pick<ArticleRow, 'id' | 'others'>, isRead = true, isByItself = false) =>
      readStories([story], isRead, isByItself),
    async bookmark(id: string, bookmarked: boolean) {
      const of = `bookmark ${id}`
      // That it was removed a moment ago is over.
      settle(of)
      patchArticles([id], { bookmarked })
      play(bookmarked ? 'save' : 'done')
      const done = await save({ ids: [id], bookmarked })
      if (done === false) return patchArticles([id], { bookmarked: !bookmarked })
      const undo = () => {
        patchArticles([id], { bookmarked: !bookmarked })
        // The bookmarks stand in the order in which they were saved, and this one goes back to where it was.
        void save({ ids: [id], bookmarked: !bookmarked, bookmarkedAt: done?.bookmarkedAt })
      }
      if (bookmarked) rememberUndo(undo)
      else toast(t('Bookmark removed'), { undo, of })
    },
  }
}

/** What got a bookmark or a note, here or elsewhere, since the lists were loaded for the last change. */
const saved = { bookmarked: new Set<string>(), note: new Set<string>() }

/** Whether the answer of a query may be another one after a change. */
function isTouched({ queryKey: [name, input], state }: Query, topics: Set<Topic>): boolean {
  if (readsFrom[name as CommandName]?.some((topic) => topics.has(topic))) return true
  if (name !== 'articles.list') return false
  const { view, query } = input as ListInput
  const rows = (state.data as InfiniteData<ListPage> | undefined)?.pages.flatMap(
    ({ articles }) => articles,
  )
  // What was saved on another device or in another window has no button that offers it. Data from a device always comes
  // with this topic. What was only removed stays in the list, where it can be undone.
  const kind = view === 'bookmarks' ? 'bookmarked' : query === 'has:note' && 'note'
  if (kind) {
    if (topics.has('summaries')) return true
    const known = new Set(rows?.map(({ id }) => id))
    if ([...saved[kind]].some((id) => !known.has(id))) return true
  }
  // Nobody is reading in an empty list or in one that did not load, so it fills on its own.
  return topics.has('articles') && (rows ? rows.length === 0 : state.status === 'error')
}

/** Whether these are the articles of Home or of a list. */
export const holdsRows = ({ queryKey: [name] }: Query): boolean =>
  name === 'articles.list' || name === 'articles.top' || name === 'articles.sections'

/** Loads again what an event from the engine touches. `check` looks for what another device may have changed. */
export function follow(client: Client, check: (client: Client) => Promise<void>): () => void {
  // Home itself takes over another summary while someone looks at it, see checkHome.
  const isOnHome = (query: Query) => query.queryKey[0] === 'summaries.teaser' && query.isActive()
  const reload = (topics: Set<Topic>) => {
    void queries.invalidateQueries({
      predicate: (query) => isTouched(query, topics) && !isOnHome(query),
    })
    // Whoever comes back to Home or to a list finds it as it is now, because nothing is loaded then.
    void queries.refetchQueries({
      type: 'inactive',
      predicate: (query) => holdsRows(query) && isTouched(query, topics),
    })
    saved.bookmarked.clear()
    saved.note.clear()
    // Data from other devices always comes with this topic.
    if (topics.has('summaries')) void check(client).catch(() => {})
  }
  const tell = () =>
    void queries.invalidateQueries({ queryKey: ['notices.list', { status: 'new' }] })
  const stopMarks = client.subscribe((event) => {
    if (event.type === 'changed' && event.hidden) changeRows((row) => row, new Set(event.hidden))
    if (event.type !== 'changed' || !event.marks) return
    const { ids, ...patch } = event.marks
    for (const id of ids) {
      if (patch.bookmarked) saved.bookmarked.add(id)
      if (patch.note) saved.note.add(id)
    }
    const own = new Set([...marking].flatMap(({ ids }) => ids))
    patchArticles(
      ids.filter((id) => !own.has(id)),
      patch,
    )
  })
  const stop = followChanges(client, reload, tell)
  return () => {
    stopMarks()
    stop()
  }
}

export function useLiveUpdates(client: Client, check: (client: Client) => Promise<void>): void {
  useEffect(() => follow(client, check), [client, check])
}
