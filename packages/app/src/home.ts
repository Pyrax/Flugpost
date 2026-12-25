import type { ArticleRow, Client, Output, Summary, Teaser } from '@flugpost/core'
import type { InfiniteData } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import {
  checkRows,
  isGrowing,
  keepingMarks,
  prepareArticles,
  prepareData,
  queries,
  queryOf,
  useArticles,
  useClient,
  useData,
} from './data.ts'
import { useNewer } from './lists.ts'

export interface HomeModel {
  /** The end of the last visit. The first visit has none before it. */
  since: number | undefined
  /** The most important story right now, preferably one with a photo. */
  lead: ArticleRow | undefined
  /** Good stories with photos, best first. */
  features: ArticleRow[]
  /** Everything, newest first. */
  latest: ArticleRow[]
  /** The same for reading from top to bottom: first everything that came since the last visit, then the rest. */
  list: ArticleRow[]
  /** The folders that someone gave a place of their own here, each with its first unread stories. */
  sections: HomeSection[]
  alerts: ArticleRow[]
  /** Empty when there is none, and unknown while the AI may still write it. */
  briefing: Summary | null | undefined
  /** The newest summary, whether it was read or not. */
  teaser: Teaser | null
  namesOf(article: ArticleRow): Names
  /** Came since the last visit, whether it was read by now or not. */
  isNew(article: ArticleRow): boolean
  isAlert(article: ArticleRow): boolean
  /** How many stories have arrived that the page does not show yet. */
  newer: number
  hasMore: boolean
  loadMore(): void
  /** Why there is no more, although there should be. */
  problem: Error | null
  /** Every story of the page by its id, for whoever reads one after the other. */
  ids: string[]
}

export interface HomeSection {
  /** The id of the folder. */
  id: string
  name: string
  /** How many are unread in the folder by now. The stories below are those of the beginning of the visit. */
  unread: number
  articles: ArticleRow[]
}

/** The front page tells what is new, also to someone who reads their lists from the oldest article on. */
export const homeInput = { view: 'all', order: 'newest', limit: 60 } as const
const listKey = ['articles.list', homeInput] as const
const topKey = ['articles.top', {}] as const
/** A few more than a section shows, because others of them may stand further up already. */
const sectionsInput = { limit: 8 } as const
const sectionsKey = ['articles.sections', sectionsInput] as const
const countsKey = ['home.get', {}] as const
const teaserKey = ['summaries.teaser', {}] as const
const hour = 3_600_000

const isEmail = ({ feedId }: Pick<ArticleRow, 'feedId'>) => feedId.startsWith('mail-')

/** An email can be in several feeds of a person, but only its sender wrote it. */
export const outletCount = (article: ArticleRow) =>
  isEmail(article)
    ? 1
    : new Set([article.feedId, ...article.others.map(({ feedId }) => feedId)]).size

/** Whom a list names below a title, and the feed of an email where there is room for both. */
export interface Names {
  outlet: string | undefined
  feed?: string
}

/**
 * All emails of a feed would say the same, so each says who has sent it. This is only for the screen. Without the names
 * of the feeds, it is for the list of one.
 */
export function namesOf(
  article: Pick<ArticleRow, 'feedId' | 'feedTitle' | 'author'>,
  feeds?: Map<string, string>,
): Names {
  const { feedId, feedTitle, author } = article
  const feed = feeds && (feeds.get(feedId) ?? feedTitle)
  if (!author || !isEmail(article)) return { outlet: feed }
  return { outlet: author, feed: feed === author ? undefined : feed }
}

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

/**
 * Some articles come late, after others that were published later. Whoever has read down to the last new one has seen
 * them all. What a longer list brings further down stays there, because nothing moves above someone who reads.
 */
export function newFirst(
  pages: Pick<Stories['page'], 'articles'>[],
  isNew: (article: ArticleRow) => boolean,
): ArticleRow[] {
  const end = pages.findIndex(({ articles }) => !articles.every(isNew)) + 1
  const start = pages.slice(0, end).flatMap(storiesOf)
  return [
    ...start.filter(isNew),
    ...start.filter((article) => !isNew(article)),
    ...pages.slice(end).flatMap(storiesOf),
  ]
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
  /** Unknown when it could not be asked for. */
  teaser: Teaser | null | undefined
}
type Pages = InfiniteData<Stories['page']>
type Section = Stories['sections'][number]
type Feeds = Output<'feeds.list'>
type Counts = Output<'home.get'>

const storiesOf = ({ articles }: { articles: ArticleRow[] }) => articles

export async function readStories(client: Client): Promise<Stories> {
  const [top, page, sections, teaser] = await Promise.all([
    client.call('articles.top', {}),
    client.call('articles.list', homeInput),
    client.call('articles.sections', sectionsInput),
    // The stories do not wait for it, nor for a server that does not know it yet.
    client.call('summaries.teaser', {}).catch(() => undefined),
  ])
  return { page, top, sections, teaser }
}

/** The pictures that the page begins with, so that they are there before someone opens it. */
export const firstPhotos = ({ page, top }: Pick<Stories, 'page' | 'top'>): string[] =>
  rank([...top, ...page.articles])
    .flatMap(({ imageUrl }) => imageUrl ?? [])
    .slice(0, 3)

/** The page shows the stories of the last time, because the engine was not there yet. */
let isEarly = false

/** Shows the stories of the last time, before the engine is there. */
export function showStories({ page, top, sections, teaser }: Stories): void {
  const cache = queries.getQueryCache()
  cache.build(queries, { queryKey: topKey, initialData: top })
  // What was kept by an older version does not have them.
  cache.build(queries, { queryKey: sectionsKey, initialData: sections ?? [] })
  cache.build(queries, { queryKey: teaserKey, initialData: teaser ?? null })
  cache.build(queries, {
    queryKey: listKey,
    initialData: { pages: [page], pageParams: [undefined] },
  })
  isEarly = true
}

let renewedAt = 0

/**
 * What the page counts as new. It stays the same as long as the page does: for the engine, a new visit begins after a
 * break, also when someone has only read a long article.
 */
let begun: { since?: number } | undefined
function sinceOf(counts: Counts | undefined): number | undefined {
  if (counts) begun ??= { since: counts.since }
  return begun?.since
}

/** Each visit has a briefing of its own. The old one goes at once, because an AI may take a while for the next. */
function renewBriefing(): void {
  const queryKey = ['summaries.visit', {}]
  const query = queries.getQueryCache().find<Summary | null>({ queryKey })
  if (query?.state.data) query.setState({ data: undefined, status: 'pending' })
  void queries.invalidateQueries({ queryKey })
}

/**
 * Brings the front page up to date, all of it in one step. Afterwards it stays as it is until the next visit. Whoever
 * sees the new stories was here, and only what comes after them is new the next time.
 */
export async function renewHome(client: Client): Promise<void> {
  const old = queries.getQueryData<Pages>(listKey)
  if (!old) return
  renewedAt = Date.now()
  const show = keepingMarks()
  const [{ page, top, sections, teaser }, counts] = await Promise.all([
    readStories(client),
    client.call('home.get', {}),
    client.call('home.visit', {}).catch(() => {}),
  ])
  if (begun && begun.since !== counts.since) renewBriefing()
  begun = { since: counts.since }
  queries.setQueryData(countsKey, counts)
  showTeaser(teaser)
  // Whoever has scrolled far down keeps the place as long as there is nothing new. That may also come further down.
  const known = new Set(old.pages.flatMap(storiesOf).map(({ id }) => id))
  const isSame = old.pages.length > 1 && page.articles.every(({ id }) => known.has(id))
  show(() => {
    queries.setQueryData(sectionsKey, sections)
    if (isSame) return
    queries.setQueryData<Pages>(listKey, { pages: [page], pageParams: [undefined] })
    queries.setQueryData(topKey, top)
  })
  // A folder may have come to the page while these answers were on their way.
  void fillSections(client)?.catch(() => {})
}

const prepareSections = (client: Client) =>
  queries.prefetchQuery(queryOf(client, 'articles.sections', sectionsInput))

/**
 * Loads the folders that came to the front page or got other feeds during a visit, also when the assistant or another
 * device did it. The others keep their stories. Holds nothing when all of them are here.
 */
export function fillSections(
  client: Client,
  feeds = queries.getQueryData<Feeds>(['feeds.list', {}]),
): Promise<void> | undefined {
  const old = queries.getQueryData<Section[]>(sectionsKey)
  const inOrder = (ids: string[] = []) => ids.toSorted().join()
  const late = new Set(
    feeds?.folders
      .filter(
        ({ id, options }) =>
          options.home &&
          inOrder(feeds.feeds.flatMap((feed) => (feed.folderId === id ? feed.id : []))) !==
            inOrder(old?.find((section) => section.id === id)?.feeds),
      )
      .map(({ id }) => id),
  )
  if (!old || late.size === 0) return undefined
  return client.call('articles.sections', sectionsInput).then((found) => {
    queries.setQueryData<Section[]>(sectionsKey, (old = []) => [
      ...old.filter(({ id }) => !late.has(id)),
      ...found.filter(({ id }) => late.has(id)),
    ])
  })
}

/** Loads the front page before it is shown, so that it does not change in front of someone. */
export function prepareHome(client: Client, isReturn: boolean): Promise<unknown> | undefined {
  if (queries.getQueryData<Pages>(listKey)) {
    if (!isReturn) return renewHome(client)
    const { data, isInvalidated } = queries.getQueryState(sectionsKey) ?? {}
    const sections = data && !isInvalidated ? fillSections(client) : prepareSections(client)
    // Another summary may have been written or deleted on the page before.
    if (!queries.getQueryState(teaserKey)?.isInvalidated) return sections
    return Promise.all([
      sections,
      queries.prefetchQuery(queryOf(client, 'summaries.teaser', teaserKey[1])),
    ])
  }
  renewedAt = Date.now()
  begun = undefined
  return Promise.allSettled([
    prepareArticles(client, homeInput, true),
    prepareData(client, 'articles.top'),
    prepareSections(client),
    prepareData(client, 'home.get'),
    prepareData(client, 'summaries.teaser'),
    prepareData(client, 'notices.list'),
  ])
}

/** Takes over what was read or changed elsewhere. Which stories the page shows and where they are stays the same. */
export async function checkHome(client: Client): Promise<void> {
  isEarly = false
  const [teaser] = await Promise.all([
    client.call('summaries.teaser', {}).catch(() => undefined),
    checkRows(client),
  ])
  // Where there was none, it would push the page down under someone who reads it. They get it with the next visit.
  if (queries.getQueryData(teaserKey) || isGrowing.get()) showTeaser(teaser)
}

/** Changes the newest summary on Home. Nothing happens where it is not known. */
const changeTeaser = (change: (old: Teaser) => Teaser | null) =>
  queries.setQueryData<HomeModel['teaser']>(teaserKey, (old) => old && change(old))

/** Takes in what the engine says about the newest summary. It may not know yet that this one was opened just now. */
const showTeaser = (now: Teaser | null | undefined) =>
  queries.setQueryData<HomeModel['teaser']>(teaserKey, (old) =>
    now && old?.id === now.id ? { ...now, read: now.read || old.read } : now,
  )

/** Someone has the text of this summary in front of them. On Home, it steps back like an article that was read. */
export async function markSummary(client: Client, id: string): Promise<void> {
  changeTeaser((old) => (old.id === id ? { ...old, read: true } : old))
  await client.call('summaries.mark', { id }).catch(() => {})
}

/** A summary was deleted, and its teaser would lead nowhere. */
export const dropTeaser = (id: string) => changeTeaser((old) => (old.id === id ? null : old))

/** `isReturn` tells whether the person came back to Home, for example from an article. */
export function useHome(
  isReturn = () => false,
): HomeModel & { isPending: boolean; error: Error | null; retry(): void } {
  const client = useClient()
  const { data: counts } = useData('home.get')
  const from = sinceOf(counts)
  const { data: visit, isError: hasNoVisit } = useData('summaries.visit')
  const { data: teaser } = useData('summaries.teaser')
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

  useEffect(() => {
    void fillSections(client, feeds)?.catch(() => {})
  }, [client, feeds])

  const grows = isGrowing.use() && counts !== undefined && !from
  // The counts are another object as soon as something has arrived.
  // biome-ignore lint/correctness/useExhaustiveDependencies: see above
  useEffect(() => {
    if (grows && !isReturn()) void renewHome(client).catch(() => {})
  }, [client, grows, counts])

  const isNew = useMemo(() => {
    const added = new Map(feeds?.feeds.map(({ id, addedAt }) => [id, addedAt]))
    return ({ feedId, fetchedAt, publishedAt }: ArticleRow) =>
      from !== undefined &&
      fetchedAt > from &&
      publishedAt > from - 48 * hour &&
      // A feed that was just added brings its past along.
      (publishedAt > from || fetchedAt > (added.get(feedId) ?? 0) + 60_000)
  }, [feeds, from])

  const latest = useMemo(
    () => list.data?.pages.flatMap(({ articles }) => articles) ?? [],
    [list.data],
  )
  const inOrder = useMemo(() => newFirst(list.data?.pages ?? [], isNew), [list.data, isNew])
  const best = useMemo(() => {
    const byId = new Map([...(top ?? []), ...latest].map((article) => [article.id, article]))
    const key = [...(top ?? []), ...latest.slice(0, 60)].map(({ id }) => id).join()
    if (chosen.key !== key) {
      chosen = {
        key,
        ids: rank([...(top ?? []), ...latest.slice(0, 120)]).map(({ id }) => id),
        read: new Set([...byId.values()].flatMap(({ id, read }) => (read ? [id] : []))),
      }
    }
    return chosen.ids.flatMap((id) => byId.get(id) ?? [])
  }, [latest, top])

  const newer = useNewer(homeInput, latest[0], true, latest)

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
      (feeds?.folders ?? []).flatMap(({ id, name, options, unread }) => {
        const section = found?.find((section) => section.id === id)
        const isShown = options.home && feeds?.feeds.some(({ folderId }) => folderId === id)
        return section && isShown ? [{ id, name, unread, articles: section.articles }] : []
      }),
    [feeds, found],
  )

  const ids = useMemo(() => {
    const all = [lead, ...sections.flatMap(storiesOf), ...inOrder, ...(top ?? [])]
    return [...new Set(all.flatMap((story) => story?.id ?? []))]
  }, [inOrder, lead, sections, top])

  return {
    since: from,
    lead,
    features: front.filter((article) => article.imageUrl && article.id !== lead?.id),
    latest,
    list: inOrder,
    sections,
    ids,
    alerts: latest.filter(({ id }) => alertIds.has(id) && !chosen.read.has(id)),
    // Without a text there will be none in this visit, and the page needs no room for it.
    briefing: (visit ? !visit.content : hasNoVisit) ? null : visit,
    teaser: (settings?.digests.home && teaser) || null,
    namesOf: (article) => namesOf(article, outlets),
    isNew,
    isAlert: ({ id }) => alertIds.has(id),
    newer: grows ? 0 : newer,
    hasMore: list.hasNextPage,
    loadMore: () => {
      if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage()
    },
    problem: list.isFetchNextPageError ? list.error : null,
    // Whoever comes back keeps the page, also when a folder on it has to be loaded again.
    isPending: list.isPending || (isFinding && !isReturn()),
    // Whoever reads the page keeps it when something more could not be loaded.
    error: list.isLoadingError ? list.error : null,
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

/** A folder on the front page with the stories that stand there. */
export type PlacedSection = ReturnType<ReturnType<typeof places>['sections']>[number]

/** Takes stories for the places of a front page, so none appears twice, also not from another outlet. */
export function places(home: HomeModel) {
  const used = new Set<string>()
  const take = (from: (ArticleRow | undefined)[], count: number) => {
    const chosen: ArticleRow[] = []
    for (const article of from) {
      if (chosen.length >= count) break
      if (!article || used.has(article.storyId)) continue
      used.add(article.storyId)
      chosen.push(article)
    }
    return chosen
  }
  return {
    take,
    /** The folders with a place of their own. `isAbove` tells that every story of one stands further up already. */
    sections: () =>
      home.sections.map((section) => {
        const articles = take(section.articles, 4)
        return { ...section, articles, isAbove: section.articles.length > 0 && !articles[0] }
      }),
    rest: () => home.list.filter(({ storyId }) => !used.has(storyId)),
  }
}
