import type { ArticleRow, Output } from '@flugpost/core'
import { dayOf } from '@flugpost/core/search'
import { type InfiniteData, useQuery } from '@tanstack/react-query'
import {
  knownArticle,
  type ListInput,
  patchArticles,
  queries,
  useClient,
  useData,
  useMarks,
  useRun,
} from './data.ts'
import { isOnHome } from './folders.ts'
import { plural, t } from './language.ts'
import { waitsForWifi } from './pictures.ts'
import type { Route } from './route.ts'
import { shown } from './shown.ts'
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

/**
 * Checks one feed or all of them. Feeds that are being checked already are not asked twice. With `onHome`, the answer
 * counts only what appears there.
 */
export function useVisit() {
  const run = useRun()
  const client = useClient()
  return async (id?: string, onHome?: boolean) => {
    if (visits++ === 0) refreshing.set({ done: 0, total: 0 })
    const stop = client.subscribe((event) => {
      if (event.type === 'refresh') refreshing.set({ done: event.done, total: event.total })
    })
    const result = await run('feeds.refresh', { id, onHome })
    stop()
    if (--visits === 0) refreshing.set(undefined)
    return result
  }
}

/** Without a network the feeds are not to blame. */
export const offlineLine = () =>
  navigator.onLine
    ? undefined
    : t(
        waitsForWifi()
          ? 'This device is offline. Your feeds load again as soon as it is on Wi-Fi.'
          : 'This device is offline. Your feeds load again as soon as it is back online.',
      )

type Checked = Output<'feeds.refresh'>

/**
 * Why nothing came, when that is the network. This device knows best whether it is offline and waits for Wi-Fi. `null`
 * says that a website has answered.
 */
export const networkLine = ({ trouble }: Pick<Checked, 'trouble'>) =>
  trouble === null ? null : (offlineLine() ?? trouble)

const brokenLine = (broken: Checked['broken'], first: Checked['broken'][number], count: number) =>
  offlineLine() ??
  (count === 1
    ? t('{name} could not be loaded: {problem}', { name: first.title, problem: first.error })
    : broken.length === count
      ? t('None of your feeds could be loaded.')
      : plural(broken.length, '{n} feed could not be loaded.', '{n} feeds could not be loaded.'))

/**
 * Checks one feed or all of them, and says what came of it. Some feeds are always down for a while, so among many only
 * their own page tells about it. It is worth an error when most of them failed, such as without a connection. Those that
 * were checked a moment ago were not asked again. `takeIn` brings what came to the page, together with what was there
 * before the check and only `offered`. Someone who `isAtHome` hears only of what they find there.
 */
export function useRefresh(
  showBroken?: () => void,
  takeIn?: () => Promise<void>,
  offered = () => 0,
  isAtHome = () => false,
) {
  const visit = useVisit()
  return async (id?: string) => {
    if (refreshing.get()) return
    const waiting = offered()
    const result = await visit(id, isAtHome() || undefined)
    if (!result) return
    await takeIn?.()
    const { added, broken } = result
    const problem = waiting + added === 0 && networkLine(result)
    if (problem) return toast(problem, { tone: 'error', of: 'feeds.refresh' })
    const count = id
      ? 1
      : queries.getQueryData<Output<'feeds.list'>>(['feeds.list', {}])?.feeds.length
    const [first] = broken
    if (!first || !count || added > 0 || broken.length * 2 <= count)
      return toast(
        waiting > 0
          ? newerLabel(waiting + added)
          : added > 0
            ? plural(added, '{n} new article', '{n} new articles')
            : t('Nothing new'),
      )
    toast(brokenLine(broken, first, count), {
      tone: 'error',
      // The next check takes it away, whatever that one says.
      of: 'feeds.refresh',
      action:
        showBroken && !id && navigator.onLine ? { label: t('Show'), run: showBroken } : undefined,
    })
  }
}

/**
 * What a list holds. What arrived after it was loaded does not count while it is on the screen, because the person has
 * not seen it. Elsewhere, such as in a menu under Feeds, they only see how many are unread by now.
 */
export function seenIn(input: ListInput) {
  const queryKey = ['articles.list', input]
  // The menu of a feed also stands above a list that shows only its unread articles.
  const list = queries
    .getQueryCache()
    .find<InfiniteData<Output<'articles.list'>>>({ queryKey, exact: false, type: 'active' })
  return { ...input, before: list?.state.data?.pages[0]?.loadedAt }
}

/** With `olderThan`, what was published in the last days stays unread. */
export function useMarkAll() {
  const run = useRun()
  const marks = useMarks()
  return async (input: ListInput, olderThan?: number) => {
    const result = await run('articles.markAllRead', { ...seenIn(input), olderThan })
    if (!result) return
    const { ids } = result
    if (ids.length === 0) return toast(t('Everything was read already'))
    patchArticles(ids, { read: true })
    toast(plural(ids.length, '{n} marked as read', '{n} marked as read'), {
      async undo() {
        const { list, ids: here } = shown.get()
        if (!(await marks.read(ids, false)) || list.view === 'home') return
        // A list that was opened after that does not hold them yet.
        const back = new Set(ids)
        if (!here.some((id) => back.has(id)))
          await queries.refetchQueries({ queryKey: ['articles.list'], type: 'active' })
      },
    })
  }
}

/** Marks what stands above an article, for whoever stops in the middle of a list. */
export function useMarkAbove() {
  const { readStories } = useMarks()
  return (id: string) => {
    const { ids } = shown.get()
    const above = ids.slice(0, Math.max(0, ids.indexOf(id))).flatMap((id) => knownArticle(id) ?? [])
    const unread = above.filter(({ read }) => !read)
    return {
      count: unread.length,
      async run() {
        if (!(await readStories(unread))) return
        toast(plural(unread.length, '{n} marked as read', '{n} marked as read'), {
          undo: () => void readStories(unread, false),
        })
      },
    }
  }
}

const ages = () => ({
  1: t('Older than a day'),
  3: t('Older than 3 days'),
  7: t('Older than a week'),
})

/**
 * How much of a list someone can mark as read, each with what that does. It is empty when there is nothing to choose,
 * so whoever clears the list every day is not asked.
 */
export function useAges() {
  const run = useRun()
  return async (input: ListInput) => {
    const counts = await run('articles.countUnread', seenIn(input), t('Counting the articles'))
    if (!counts) return undefined
    const { total, recent } = counts
    const isWorthIt = (unread: number) => unread > 0 && total - unread >= Math.max(10, total / 10)
    const names: Record<number, string> = ages()
    const older = recent.flatMap(({ days, unread }, index) =>
      isWorthIt(unread) && unread !== recent[index - 1]?.unread
        ? {
            label: names[days] ?? '',
            hint: plural(unread, '{n} stays unread', '{n} stay unread'),
            olderThan: days,
          }
        : [],
    )
    if (older.length === 0) return []
    const all = plural(total, '{n} article', '{n} articles')
    return [{ label: t('All'), hint: all, olderThan: undefined }, ...older]
  }
}

/** Nobody needs to know exactly how many more there are. */
const newerLimit = 20

/** The words on the button for them. */
export const newerLabel = (count: number): string =>
  count < newerLimit
    ? plural(count, '{n} new article', '{n} new articles')
    : t('{n}+ new articles', { n: newerLimit })

/**
 * Tells whether something newer than the list has arrived, without moving the list under the reader. With `all` of its
 * articles, late ones count too: a slow feed may bring something that is older than the first article. An answer from
 * before the list was `loadedAt` knows nothing newer, such as after a folder has left Home.
 */
export function useNewer(
  input: ListInput,
  top: ArticleRow | undefined,
  newest: boolean,
  all?: ArticleRow[],
  loadedAt = 0,
) {
  const client = useClient()
  // Bookmarks stand in the order in which they were saved, and only the person adds any.
  const isWatched = newest && !input.query && input.view !== 'bookmarks'
  const { data } = useQuery({
    queryKey: ['head', input],
    queryFn: () => client.call('articles.list', { ...input, limit: newerLimit }),
    enabled: Boolean(top) && isWatched,
    staleTime: Number.POSITIVE_INFINITY,
  })
  // An answer from before the order was changed would still be here.
  if (!isWatched || !data || !top || data.loadedAt < loadedAt) return 0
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
  /** On Home, when every feed is in a folder that someone has taken off it. */
  isAllOff: boolean
  isEmptyFolder: boolean
  /** The feed was removed or set aside. Its bookmarks still lead to it. */
  isLeft: boolean
  /** An old address can lead to a folder that is not there any more. */
  isGone: boolean
  /** Empty as long as one of the feeds works. */
  broken: { id: string; title: string; error: string }[]
} {
  const { data } = useData('feeds.list')
  const off = new Set(
    data?.folders.flatMap((folder) => (view === 'home' && !isOnHome(folder) ? folder.id : [])),
  )
  const feeds = (data?.feeds ?? []).filter(
    ({ id: feed, folderId }) =>
      (view !== 'feed' || feed === id) &&
      (view !== 'folder' || folderId === id) &&
      !(folderId && off.has(folderId)),
  )
  const isKnown = data?.folders.some((folder) => folder.id === id)
  const broken = feeds.flatMap(({ id, title, error }) => (error ? [{ id, title, error }] : []))
  return {
    // Nothing can be said about a feed that was never visited.
    isWaiting: feeds.some(({ fetchedAt, error }) => fetchedAt === null && !error),
    isAllOff: off.size > 0 && Boolean(data?.feeds.length) && feeds.length === 0,
    isEmptyFolder: view === 'folder' && Boolean(isKnown) && feeds.length === 0,
    isLeft: view === 'feed' && Boolean(data) && feeds.length === 0,
    isGone: view === 'folder' && Boolean(data) && !isKnown,
    broken: broken.length === feeds.length ? broken : [],
  }
}

/** Why a search found nothing, when a part of it cannot match anything. */
export function useSearchHint(search = ''): string | undefined {
  const { data } = useData('feeds.list')
  const [, date] = /(?:^|\s)-?(?:after|before):(\S+)/i.exec(search) ?? []
  if (date && Number.isNaN(dayOf(date)))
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
  ['"climate change"', 'These words next to each other'],
  ['football -transfer', 'Football, but nothing about transfers'],
  ['berlin OR hamburg', 'Articles with either word'],
  ['is:bookmarked', 'Only bookmarks. Also is:unread and has:note'],
  ['title:election', 'Only in titles'],
  ['site:bbc', 'Only from one outlet. Also folder:, author:, tag: and lang:'],
  ['after:yesterday', 'Since yesterday. Also before:, week, month, or a date such as 2026-12-01'],
]
