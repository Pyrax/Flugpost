import type { ArticleRow, Output } from '@flugpost/core'
import { type InfiniteData, useQuery } from '@tanstack/react-query'
import {
  type ListInput,
  patchArticles,
  queries,
  useClient,
  useData,
  useMarks,
  useRun,
} from './data.ts'
import { plural, t } from './language.ts'
import type { Route } from './route.ts'
import { store } from './store.ts'
import { toast } from './toast.ts'

/** How many feeds were visited so far, while all of them are being checked. */
export const refreshing = store<{ done: number; total: number } | undefined>(undefined)
/** Folders and feeds show everything or only what is unread. */
export const onlyUnread = store(false, 'only-unread')

export function inputOf({ view, id }: Route, unread = onlyUnread.get()): ListInput {
  const only = unread ? ({ view: 'unread' } as const) : {}
  switch (view) {
    case 'bookmarks':
      return id === 'notes' ? { query: 'has:note' } : { view }
    case 'unread':
    case 'alerts':
      return { view }
    case 'feed':
      return { ...only, feedId: id }
    case 'folder':
      return { ...only, folderId: id }
    case 'search':
      return { query: id }
    default:
      return {}
  }
}

let visits = 0

/** Checks one feed or all of them. Feeds that are being checked already are not asked twice. */
export function useVisit() {
  const run = useRun()
  const client = useClient()
  return async (id?: string) => {
    if (visits++ === 0) refreshing.set({ done: 0, total: 0 })
    const stop = client.subscribe((event) => {
      if (event.type === 'refresh') refreshing.set({ done: event.done, total: event.total })
    })
    const result = await run('feeds.refresh', { id })
    stop()
    if (--visits === 0) refreshing.set(undefined)
    return result
  }
}

/**
 * Checks one feed or all of them, and says what came of it. Some feeds are always down for a while, so among many only
 * their own page tells about it. It is worth an error when nothing could be loaded at all.
 */
export function useRefresh(showBroken?: () => void) {
  const visit = useVisit()
  return async (id?: string) => {
    if (refreshing.get()) return
    const result = await visit(id)
    if (!result) return
    await Promise.all([
      queries.invalidateQueries({ queryKey: ['articles.list'] }),
      queries.invalidateQueries({ queryKey: ['articles.top'] }),
    ])
    const { added, broken } = result
    const count = id
      ? 1
      : queries.getQueryData<Output<'feeds.list'>>(['feeds.list', {}])?.feeds.length
    const [first] = broken
    if (!first || broken.length !== count)
      return toast(
        added > 0 ? plural(added, '{n} new article', '{n} new articles') : t('Nothing new'),
      )
    toast(
      count === 1
        ? t('{name} could not be loaded: {problem}', { name: first.title, problem: first.error })
        : t('None of your feeds could be loaded.'),
      {
        tone: 'error',
        action: showBroken && !id ? { label: t('Show'), run: showBroken } : undefined,
      },
    )
  }
}

export function useMarkAll() {
  const run = useRun()
  const marks = useMarks()
  return async (input: ListInput) => {
    const { limit: _, cursor: __, since: ___, ...scope } = input
    // What arrived after the list was loaded is not marked, because the person has not seen it.
    const before = queries.getQueryData<InfiniteData<Output<'articles.list'>>>([
      'articles.list',
      input,
    ])?.pages[0]?.loadedAt
    const result = await run('articles.markAllRead', { ...scope, before })
    if (!result) return
    const { ids } = result
    if (ids.length === 0) return toast(t('Everything was read already'))
    patchArticles(ids, { read: true })
    toast(plural(ids.length, '{n} marked as read', '{n} marked as read'), {
      undo: () => void marks.read(ids, false),
    })
  }
}

/**
 * Tells whether something newer than the list has arrived, without moving the list under the reader. With `all` of its
 * articles, late ones count too: a slow feed may bring something that is older than the first article.
 */
export function useNewer(
  input: ListInput,
  top: ArticleRow | undefined,
  newest: boolean,
  all?: ArticleRow[],
) {
  const client = useClient()
  // Bookmarks stand in the order in which they were saved, and only the person adds any.
  const isWatched = newest && !input.query && input.view !== 'bookmarks'
  const { data } = useQuery({
    queryKey: ['head', input],
    queryFn: () => client.call('articles.list', { ...input, limit: 20 }),
    enabled: Boolean(top) && isWatched,
    staleTime: Number.POSITIVE_INFINITY,
  })
  // An answer from before the order was changed would still be here.
  if (!isWatched || !data || !top) return 0
  if (all) {
    const known = new Set(all.flatMap(({ id, others }) => [id, ...others.map(({ id }) => id)]))
    return data.articles.filter(({ id }) => !known.has(id)).length
  }
  return data.articles.filter(
    ({ fetchedAt, publishedAt }) => fetchedAt > top.fetchedAt && publishedAt > top.publishedAt,
  ).length
}

/** Why a list is empty, when the reason is not that everything was read. */
export function useEmptyReason({ view, id }: Route): {
  isWaiting: boolean
  /** Empty as long as one of the feeds works. */
  broken: { id: string; title: string; error: string }[]
} {
  const { data } = useData('feeds.list')
  const feeds = (data?.feeds ?? []).filter(
    (feed) => (view !== 'feed' || feed.id === id) && (view !== 'folder' || feed.folderId === id),
  )
  const broken = feeds.flatMap(({ id, title, error }) => (error ? [{ id, title, error }] : []))
  return {
    // Nothing can be said about a feed that was never visited.
    isWaiting: feeds.some(({ fetchedAt, error }) => fetchedAt === null && !error),
    broken: broken.length === feeds.length ? broken : [],
  }
}

/** Why a search found nothing, when a part of it cannot match anything. */
export function useSearchHint(search = ''): string | undefined {
  const { data } = useData('feeds.list')
  const [, date] = /(?:^|\s)-?(?:after|before):(\S+)/i.exec(search) ?? []
  if (
    date &&
    !/^(?:today|yesterday|week|month|year)$/i.test(date) &&
    Number.isNaN(Date.parse(date))
  )
    return t('Write a date such as 2026-12-01, or yesterday, week or month.')
  const [, phrase, word] = /(?:^|\s)folder:(?:"([^"]+)"|(\S+))/i.exec(search) ?? []
  const name = phrase ?? word
  if (!data || !name) return
  const isKnown = data.folders.some((folder) =>
    folder.name.toLowerCase().includes(name.toLowerCase()),
  )
  return isKnown ? undefined : t('There is no folder called “{name}”.', { name })
}

/** Shown before someone has searched for anything. */
export const searchExamples: [example: string, meaning: string][] = [
  ['"supply chain"', 'These words next to each other'],
  ['linux -ubuntu', 'With one word and without another'],
  ['rust OR go', 'One of the two'],
  ['title:election', 'Only in titles'],
  ['site:heise', 'Only from one outlet. Also folder:, author:, tag: and lang:'],
  ['is:bookmarked', 'Also is:unread and has:note'],
  ['after:2026-12-01', 'Also before:, and words such as after:yesterday or after:week'],
]
