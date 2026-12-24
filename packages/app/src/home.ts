import type { ArticleRow, Client, Output, Settings, Summary } from '@flugpost/core'
import { hashKey, type InfiniteData, type Query } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { prepareArticles, prepareData, queries, useArticles, useClient, useData } from './data.ts'
import { plural, since, t } from './language.ts'
import { useNewer } from './lists.ts'
import { store } from './store.ts'

export interface HomeModel {
  counts: Output<'home.get'> | undefined
  /** "18 new since yesterday", split so that themes can set it in two lines. */
  news: { count: string; since: string }
  /** The most important story right now, preferably one with a photo. */
  lead: ArticleRow | undefined
  /** Good stories with photos, best first. */
  features: ArticleRow[]
  /** Everything, newest first. */
  latest: ArticleRow[]
  /** The folders that someone gave a place of their own here, each with its first unread stories. */
  sections: HomeSection[]
  alerts: ArticleRow[]
  /** Empty when there is none, and unknown while the AI may still write it. */
  briefing: Summary | null | undefined
  outletOf(article: ArticleRow): string | undefined
  isFresh(article: ArticleRow): boolean
  isAlert(article: ArticleRow): boolean
  /** How many stories have arrived that the page does not show yet. */
  newer: number
  hasMore: boolean
  loadMore(): void
  /** Every story of the page by its id, for whoever reads one after the other. */
  ids: string[]
}

export interface HomeSection {
  /** The id of the folder. */
  id: string
  name: string
  articles: ArticleRow[]
}

export const homeInput = { view: 'all', limit: 60 } as const
const listKey = ['articles.list', homeInput] as const
const topKey = ['articles.top', {}] as const
/** A few more than a section shows, because others of them may stand further up already. */
const sectionsInput = { limit: 8 } as const
const sectionsKey = ['articles.sections', sectionsInput] as const
const hour = 3_600_000

export const outletCount = (article: ArticleRow) =>
  new Set([article.feedId, ...article.others.map(({ feedId }) => feedId)]).size

/** Fresh stories that many outlets report on come first. Read ones step back. */
function score(article: ArticleRow, now: number): number {
  const age = Math.max(0, now - article.publishedAt) / hour
  return (
    2 ** (-age / 14) *
    (1 + 0.55 * (outletCount(article) - 1)) *
    (article.imageUrl ? 1.6 : 1) *
    (article.read ? 0.35 : 1)
  )
}

/** The best ones first, each of them once. */
function rank(articles: ArticleRow[]): ArticleRow[] {
  const now = Date.now()
  return [...new Map(articles.map((article) => [article.id, article])).values()]
    .map((article) => ({ article, score: score(article, now) }))
    .sort((a, b) => b.score - a.score)
    .map(({ article }) => article)
}

/**
 * Chosen once for each visit to Home. The page does not rearrange itself while someone looks at it, and whoever comes
 * back from an article finds everything where it was.
 */
let chosen: { key: string; ids: string[]; read: Set<string> } = {
  key: '',
  ids: [],
  read: new Set(),
}

/** What the front page is made of. */
export interface Stories {
  page: Output<'articles.list'>
  /** The newest articles alone would hide the story of the morning from someone with many feeds. */
  top: Output<'articles.top'>
  sections: Output<'articles.sections'>
}
type Pages = InfiniteData<Stories['page']>

const storiesOf = ({ articles }: { articles: ArticleRow[] }) => articles

export async function readStories(client: Client): Promise<Stories> {
  const [top, page, sections] = await Promise.all([
    client.call('articles.top', {}),
    client.call('articles.list', homeInput),
    client.call('articles.sections', sectionsInput),
  ])
  return { page, top, sections }
}

/** The pictures that the page begins with, so that they are there before someone opens it. */
export const firstPhotos = ({ page, top }: Pick<Stories, 'page' | 'top'>): string[] =>
  rank([...top, ...page.articles])
    .flatMap(({ imageUrl }) => imageUrl ?? [])
    .slice(0, 3)

/** The page shows the stories of the last time, because the engine was not there yet. */
let isEarly = false

/** Shows the stories of the last time, before the engine is there. */
export function showStories({ page, top, sections }: Stories): void {
  const cache = queries.getQueryCache()
  cache.build(queries, { queryKey: topKey, initialData: top })
  // What was kept by an older version does not have them.
  cache.build(queries, { queryKey: sectionsKey, initialData: sections ?? [] })
  cache.build(queries, {
    queryKey: listKey,
    initialData: { pages: [page], pageParams: [undefined] },
  })
  isEarly = true
}

let renewedAt = 0

/** Brings the front page up to date, all of it in one step. Afterwards it stays as it is until the next visit. */
export async function renewHome(client: Client): Promise<void> {
  const old = queries.getQueryData<Pages>(listKey)
  if (!old) return
  renewedAt = Date.now()
  const { page, top, sections } = await readStories(client)
  queries.setQueryData(sectionsKey, sections)
  // Whoever has scrolled far down keeps the place as long as there is nothing new above it.
  if (old.pages.length > 1 && old.pages[0]?.articles[0]?.id === page.articles[0]?.id) return
  queries.setQueryData<Pages>(listKey, { pages: [page], pageParams: [undefined] })
  queries.setQueryData(topKey, top)
}

const prepareSections = (client: Client) =>
  queries.prefetchQuery({
    queryKey: sectionsKey,
    queryFn: () => client.call('articles.sections', sectionsInput),
  })

/** Loads the front page before it is shown, so that it does not change in front of someone. */
export function prepareHome(client: Client, isReturn: boolean): Promise<unknown> | undefined {
  if (queries.getQueryData<Pages>(listKey)) {
    if (!isReturn) return renewHome(client)
    // Someone may have given a folder its place here in the meantime.
    const isOld = queries.getQueryState(sectionsKey)?.isInvalidated
    return isOld ? prepareSections(client) : undefined
  }
  renewedAt = Date.now()
  return Promise.allSettled([
    prepareArticles(client, homeInput, true),
    prepareData(client, 'articles.top'),
    prepareSections(client),
    prepareData(client, 'home.get'),
    prepareData(client, 'notices.list'),
  ])
}

/** Takes over what was read or changed elsewhere. Which stories the page shows and where they are stays the same. */
export async function checkHome(client: Client): Promise<void> {
  isEarly = false
  const before = new Set([
    ...(queries.getQueryData<Pages>(listKey)?.pages.flatMap(({ articles }) => articles) ?? []),
    ...(queries.getQueryData<Stories['top']>(topKey) ?? []),
    ...(queries.getQueryData<Stories['sections']>(sectionsKey)?.flatMap(storiesOf) ?? []),
  ])
  const { page, top, sections } = await readStories(client)
  const rows = new Map(
    [...sections.flatMap(storiesOf), ...top, ...page.articles].map((article) => [
      article.id,
      article,
    ]),
  )
  // A story that was opened or marked in the meantime is another object by now, and newer than the answer.
  const renew = (article: ArticleRow) => (before.has(article) && rows.get(article.id)) || article
  queries.setQueryData<Pages>(
    listKey,
    (old) =>
      old && {
        ...old,
        pages: old.pages.map((page) => ({ ...page, articles: page.articles.map(renew) })),
      },
  )
  queries.setQueryData<Stories['top']>(topKey, (old) => old?.map(renew))
  queries.setQueryData<Stories['sections']>(sectionsKey, (old) =>
    old?.map((section) => {
      const now = sections.find(({ id }) => id === section.id)?.articles
      const left = new Set(now?.flatMap(({ id, others }) => [id, ...others.map(({ id }) => id)]))
      // All that is unread in the folder is in the answer, so what is missing was read elsewhere.
      const isWhole = now && now.length < sectionsInput.limit
      return {
        ...section,
        articles: section.articles.map((article) =>
          isWhole && before.has(article) && !rows.has(article.id) && !left.has(article.id)
            ? { ...article, read: true }
            : renew(article),
        ),
      }
    }),
  )
}

/** Loads the stories of Home again after a change that hides some of them or brings some back. */
export const reloadHome = () =>
  Promise.all(
    [listKey, topKey, sectionsKey].map((queryKey) => queries.invalidateQueries({ queryKey })),
  )

/** Shows at once what someone has changed about a folder on the front page. */
export const reloadSections = () => queries.invalidateQueries({ queryKey: sectionsKey })

/** The stories that someone looks at on Home. */
export function isOnHome({ queryKey }: Query): boolean {
  const key = hashKey(queryKey)
  if (![listKey, topKey, sectionsKey].some((ours) => key === hashKey(ours))) return false
  // A list that begins with the oldest articles cannot offer new ones, so they appear among the top stories.
  const settings = queries.getQueryData<Settings>(['settings.get', {}])
  if (key === hashKey(topKey) && settings?.order === 'oldest') return false
  const [page] = queries.getQueryData<Pages>(listKey)?.pages ?? []
  return Boolean(page?.articles.length)
}

/**
 * On the first visit ever, the articles come in one feed after the other. The page takes them in until someone reads
 * further down. From then on it keeps still and offers them.
 */
const isGrowing = store(true)
export const keepStill = () => isGrowing.set(false)

const idsOf = (articles: ArticleRow[]) => articles.map(({ id }) => id).join()

/** `isReturn` tells whether the person came back to Home, for example from an article. */
export function useHome(
  isReturn = () => false,
): HomeModel & { isPending: boolean; error: Error | null; retry(): void } {
  const client = useClient()
  const { data: counts } = useData('home.get')
  const { data: visit, isError: hasNoVisit } = useData('summaries.visit')
  const { data: feeds } = useData('feeds.list')
  const { data: notices } = useData('notices.list')
  const { data: settings } = useData('settings.get')
  const { data: top } = useData('articles.top')
  const { data: found, isPending: isFinding } = useData('articles.sections', sectionsInput)
  const list = useArticles(homeInput, true, () => true)

  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each visit
  useEffect(() => {
    void client.call('home.visit', {}).catch(() => {})
    if (isReturn()) return
    if (isEarly) void checkHome(client).catch(() => {})
    else if (Date.now() - renewedAt > 1500) void renewHome(client).catch(() => {})
  }, [client])

  const grows = isGrowing.use() && counts !== undefined && !counts.since
  // The counts are another object as soon as something has arrived.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (grows && !isReturn()) void renewHome(client).catch(() => {})
  }, [client, grows, counts])

  const latest = useMemo(
    () => list.data?.pages.flatMap(({ articles }) => articles) ?? [],
    [list.data],
  )
  const best = useMemo(() => {
    const byId = new Map([...(top ?? []), ...latest].map((article) => [article.id, article]))
    const key = idsOf([...(top ?? []), ...latest.slice(0, 60)])
    if (chosen.key !== key) {
      chosen = {
        key,
        ids: rank([...(top ?? []), ...latest.slice(0, 120)]).map(({ id }) => id),
        read: new Set([...byId.values()].flatMap(({ id, read }) => (read ? [id] : []))),
      }
    }
    return chosen.ids.flatMap((id) => byId.get(id) ?? [])
  }, [latest, top])

  const newer = useNewer(homeInput, latest[0], settings?.order !== 'oldest', latest)

  const outlets = useMemo(() => new Map(feeds?.feeds.map(({ id, title }) => [id, title])), [feeds])
  const alertIds = useMemo(
    () =>
      new Set(
        notices
          ?.filter(({ kind, status }) => kind === 'alert' && ['new', 'seen'].includes(status))
          .map(({ articleId }) => articleId),
      ),
    [notices],
  )
  // An old article does not get to the front because it has a picture.
  const recent = best.filter(({ publishedAt }) => publishedAt > Date.now() - 3 * 24 * hour)
  const front = recent.length > 0 ? recent : best
  const lead = front.find(({ imageUrl }) => imageUrl) ?? front[0]

  // The folders of the moment say which sections there are, so one that is gone or has a new name is right at once.
  const sections = useMemo(
    () =>
      (feeds?.folders ?? []).flatMap(({ id, name, options }) => {
        const section = found?.find((section) => section.id === id)
        const isShown = options.home && feeds?.feeds.some(({ folderId }) => folderId === id)
        return section && isShown ? [{ ...section, name }] : []
      }),
    [feeds, found],
  )

  const ids = useMemo(() => {
    const all = [...(lead ? [lead] : []), ...sections.flatMap(storiesOf), ...latest, ...(top ?? [])]
    return [...new Set(all.map(({ id }) => id))]
  }, [latest, lead, sections, top])

  const from = counts?.since
  return {
    counts,
    news: newsOf(counts),
    lead,
    features: front.filter((article) => article.imageUrl && article.id !== lead?.id),
    latest,
    sections,
    ids,
    alerts: latest.filter(({ id }) => alertIds.has(id) && !chosen.read.has(id)),
    // Without a text there will be none in this visit, and the page needs no room for it.
    briefing: (visit ? !visit.content : hasNoVisit) ? null : visit,
    outletOf: ({ feedId }) => outlets.get(feedId),
    isFresh: ({ fetchedAt, publishedAt, read }) =>
      Boolean(from && fetchedAt > from && publishedAt > from - 48 * hour && !read),
    isAlert: ({ id }) => alertIds.has(id),
    newer: grows ? 0 : newer,
    hasMore: list.hasNextPage,
    loadMore: () => {
      if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage()
    },
    isPending: list.isPending || isFinding,
    error: list.error,
    retry: () => void list.refetch(),
  }
}

/** The article a window shows and the one before, whose photo stays below until the new one covers it. */
export function useTrail(article: ArticleRow | undefined): ArticleRow[] {
  const trail = useRef<ArticleRow[]>([])
  if (!article) trail.current = []
  else if (trail.current.at(-1)?.id !== article.id)
    trail.current = [...trail.current.filter(({ id }) => id !== article.id).slice(-1), article]
  return trail.current
}

/** The greeting: what is new, or that everything new was read. */
function newsOf(counts: Output<'home.get'> | undefined): { count: string; since: string } {
  if (!counts) return { count: '', since: '' }
  const { since: from, fresh, arrived, unread } = counts
  if (from && fresh > 0) return { count: t('{n} new', { n: fresh }), since: since(from) }
  if (from && arrived === 0) return { count: t('Nothing new'), since: since(from) }
  return {
    count: unread > 0 ? plural(unread, '{n} unread', '{n} unread') : t('All read'),
    since: '',
  }
}

/** A folder on the front page with the stories that stand there. */
export type PlacedSection = ReturnType<ReturnType<typeof places>['sections']>[number]

/** Takes stories for the places of a front page, so none appears twice, also not from another outlet. */
export function places(home: HomeModel) {
  const used = new Set<string>()
  const take = (from: ArticleRow[], count: number) => {
    const chosen: ArticleRow[] = []
    for (const article of from) {
      if (chosen.length >= count) break
      if (used.has(article.storyId)) continue
      used.add(article.storyId)
      chosen.push(article)
    }
    return chosen
  }
  return {
    take,
    /** The folders with a place of their own. `isAbove` tells that every story of one stands further up already. */
    sections: () =>
      home.sections.map(({ id, name, articles }) => {
        const left = take(articles, 4)
        return { id, name, articles: left, isAbove: articles.length > 0 && left.length === 0 }
      }),
    rest: () => home.latest.filter(({ storyId }) => !used.has(storyId)),
  }
}
