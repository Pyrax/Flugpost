import type {
  ArticleRow,
  Client,
  CommandName,
  Input,
  Output,
  Settings,
  Topic,
} from '@flugpost/core'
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
  'articles.get': ['articles', 'settings'],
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
  'accounts.list': ['accounts'],
  'groups.list': ['accounts', 'feeds'],
  'sync.state': ['settings'],
  'markdown.state': ['settings', 'connections'],
  'plugins.list': ['settings'],
  'connections.list': ['connections'],
  'mail.list': ['connections'],
  'discover.browse': ['feeds'],
  'stats.reading': ['articles', 'feeds', 'rules'],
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

/** Shows a change of the settings until `save` is done, whatever the engine answers in between. */
export async function changeSettings(
  patch: Input<'settings.update'>,
  save: () => Promise<Settings | false>,
): Promise<boolean> {
  const queryKey = ['settings.get', {}]
  const show = (settings: Settings) => queries.setQueryData(queryKey, settings)
  const before = queries.getQueryData<Settings>(queryKey)
  unsaved.add(patch)
  if (before) show(patchSettings(before, patch))
  const saved = await save()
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
    client.call('articles.list', { ...input, cursor: pageParam }),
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

/** Runs a command and says what went wrong. `wait` tells what is going on, where no button shows that it takes a while. */
export function useRun() {
  const client = useClient()
  return async <Name extends CommandName>(
    name: Name,
    input: Input<Name>,
    wait?: string,
  ): Promise<Output<Name> | false> => {
    try {
      const work = client.call(name, input)
      const result = await (wait ? during(wait, work) : work)
      settle(name)
      return result
    } catch (error) {
      play('error')
      // Only the settings of AI help when its limit is reached.
      const isLimit = (error as { status?: number }).status === 402
      const action = isLimit && {
        label: t('Settings'),
        run: () => {
          location.hash = pathOf({ view: 'settings', id: 'ai' })
        },
      }
      toast(messageOf(error), { tone: 'error', action: action || undefined, of: name })
      return false
    }
  }
}

export const messageOf = (error: unknown) =>
  error instanceof Error && error.message ? error.message : t('Something went wrong. Try it again.')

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
function changeRows(change: <Row extends ArticleRow>(row: Row) => Row): void {
  const update = <Data>(queryKey: QueryKey, changed: (data: Data) => Data) => {
    // It is as old as before. Otherwise a list that is opened now would not be loaded again.
    for (const { queryKey: key, state } of queries.getQueryCache().findAll({ queryKey }))
      queries.setQueryData<Data>(key, (data) => data && changed(data), {
        updatedAt: state.dataUpdatedAt,
      })
  }
  const inside = <Part extends { articles: ArticleRow[] }>(part: Part): Part => ({
    ...part,
    articles: part.articles.map(change),
  })
  update<InfiniteData<ListPage>>(['articles.list'], (data) => ({
    ...data,
    pages: data.pages.map(inside),
  }))
  update<ArticleRow[]>(['articles.top'], (top) => top.map(change))
  update<Output<'articles.sections'>>(['articles.sections'], (sections) => sections.map(inside))
  update<Output<'articles.get'>>(['articles.get'], change)
}

/** Changes rows in every loaded list at once, before the engine has answered. */
export function patchArticles(ids: string[], patch: Partial<ArticleRow>): void {
  const changed = new Set(ids)
  changeRows((row) => (changed.has(row.id) ? { ...row, ...patch } : row))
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
    return now && before.has(row) ? { ...row, ...now, others: row.others } : row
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

/** An article that some list or page has loaded already. */
export const knownArticle = (id: string): ArticleRow | undefined =>
  queries.getQueryData<ArticleRow>(['articles.get', { id }]) ??
  loadedRows().find((row) => row.id === id)

/** Marks on their way to the engine. What it says about their articles may be older than the screen. */
const marking = new Set<Input<'articles.mark'>>()

export function useMarks() {
  const run = useRun()
  const save = async (input: Input<'articles.mark'>) => {
    marking.add(input)
    const answer = await run('articles.mark', input)
    marking.delete(input)
    return answer !== false
  }
  const read = async (ids: string[], read = true) => {
    patchArticles(ids, { read })
    // One request takes 500 articles. A whole month of news can be more.
    for (let at = 0; at < ids.length; at += 500) {
      const part = ids.slice(at, at + 500)
      if (await save({ ids: part, read })) continue
      patchArticles(ids.slice(at), { read: !read })
      return
    }
  }
  /** A story that several outlets report on is read once, not once for each of them. */
  const readStories = (list: Pick<ArticleRow, 'id' | 'others'>[], isRead = true) =>
    read(
      list.flatMap(({ id, others }) => [id, ...others.map((other) => other.id)]),
      isRead,
    )
  return {
    read,
    readStories,
    readStory: (story: Pick<ArticleRow, 'id' | 'others'>, isRead = true) =>
      readStories([story], isRead),
    async bookmark(id: string, bookmarked: boolean) {
      patchArticles([id], { bookmarked })
      play(bookmarked ? 'save' : 'done')
      if (!(await save({ ids: [id], bookmarked })))
        return patchArticles([id], { bookmarked: !bookmarked })
      const undo = () => {
        patchArticles([id], { bookmarked: !bookmarked })
        void save({ ids: [id], bookmarked: !bookmarked })
      }
      if (bookmarked) rememberUndo(undo)
      else toast(t('Bookmark removed'), { undo })
    },
  }
}

/** Whether the answer of a query may be another one after a change. */
function isTouched({ queryKey: [name, input], state }: Query, topics: Set<Topic>): boolean {
  if (readsFrom[name as CommandName]?.some((topic) => topics.has(topic))) return true
  if (name !== 'articles.list') return false
  // What was saved on another device has no button that offers it. Its data always comes with this topic.
  if ((input as ListInput).view === 'bookmarks' && topics.has('summaries')) return true
  // Nobody is reading in an empty list, so it fills on its own.
  const [page] = (state.data as InfiniteData<ListPage> | undefined)?.pages ?? []
  return topics.has('articles') && page?.articles.length === 0
}

/** Whether these are the articles of Home or of a list. */
export const holdsRows = ({ queryKey: [name] }: Query): boolean =>
  name === 'articles.list' || name === 'articles.top' || name === 'articles.sections'

/** Loads again what an event from the engine touches. `check` looks for what another device may have changed. */
export const follow = (client: Client, check: (client: Client) => Promise<void>): (() => void) =>
  followChanges(client, (topics) => {
    // Home itself takes over another summary while someone looks at it, see checkHome.
    const isOnHome = (query: Query) => query.queryKey[0] === 'summaries.teaser' && query.isActive()
    void queries.invalidateQueries({
      predicate: (query) => isTouched(query, topics) && !isOnHome(query),
    })
    // Whoever comes back to Home or to a list finds it as it is now, because nothing is loaded then.
    void queries.refetchQueries({
      type: 'inactive',
      predicate: (query) => holdsRows(query) && isTouched(query, topics),
    })
    // Data from other devices always comes with this topic.
    if (topics.has('summaries')) void check(client).catch(() => {})
  })

export function useLiveUpdates(client: Client, check: (client: Client) => Promise<void>): void {
  useEffect(
    () =>
      client.subscribe((event) => {
        if (event.type !== 'changed' || !event.marks) return
        const { ids, ...patch } = event.marks
        const own = new Set([...marking].flatMap(({ ids }) => ids))
        patchArticles(
          ids.filter((id) => !own.has(id)),
          patch,
        )
      }),
    [client],
  )
  useEffect(() => follow(client, check), [client, check])
}
