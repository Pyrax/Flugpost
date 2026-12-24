import type { ArticleRow, Client, Output, Summary } from '@flugpost/core'
import type { InfiniteData } from '@tanstack/react-query'
import { useEffect, useMemo, useRef } from 'react'
import { queries, useArticles, useClient, useData } from './data.ts'
import { plural, since, t } from './language.ts'
import { shown } from './shown.ts'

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
  alerts: ArticleRow[]
  briefing: Summary | null | undefined
  outletOf(article: ArticleRow): string | undefined
  isFresh(article: ArticleRow): boolean
  isAlert(article: ArticleRow): boolean
  hasMore: boolean
  loadMore(): void
}

const input = { view: 'all', limit: 60 } as const
const listKey = ['articles.list', input] as const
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

/**
 * Chosen once for each visit to Home. The page does not rearrange itself while someone looks at it, and whoever comes
 * back from an article finds everything where it was.
 */
let chosen: { key: string; ids: string[]; read: Set<string> } = {
  key: '',
  ids: [],
  read: new Set(),
}

/** Brings the front page up to date, all of it in one step. Afterwards it stays as it is until the next visit. */
export async function renewHome(client: Client): Promise<void> {
  type Pages = InfiniteData<Output<'articles.list'>>
  const old = queries.getQueryData<Pages>(listKey)
  if (!old) return
  const [top, page] = await Promise.all([
    client.call('articles.top', {}),
    client.call('articles.list', input),
  ])
  // Whoever has scrolled far down keeps the place as long as there is nothing new above it.
  if (old.pages.length > 1 && old.pages[0]?.articles[0]?.id === page.articles[0]?.id) return
  queries.setQueryData<Pages>(listKey, { pages: [page], pageParams: [undefined] })
  queries.setQueryData(['articles.top', {}], top)
}

/** `isReturn` tells whether the person came back to Home, for example from an article. */
export function useHome(
  isReturn = () => false,
): HomeModel & { isPending: boolean; error: Error | null; retry(): void } {
  const client = useClient()
  const { data: counts } = useData('home.get')
  const { data: briefing } = useData('summaries.visit')
  const { data: feeds } = useData('feeds.list')
  const { data: notices } = useData('notices.list')
  // The newest articles alone would hide the story of the morning from someone with many feeds.
  const { data: top } = useData('articles.top')
  const list = useArticles(input, true, () => true)

  // biome-ignore lint/correctness/useExhaustiveDependencies: once for each visit
  useEffect(() => {
    void client.call('home.visit', {}).catch(() => {})
    if (!isReturn()) void renewHome(client).catch(() => {})
  }, [client])

  const latest = useMemo(
    () => list.data?.pages.flatMap(({ articles }) => articles) ?? [],
    [list.data],
  )
  const best = useMemo(() => {
    const byId = new Map([...(top ?? []), ...latest].map((article) => [article.id, article]))
    const key = [...(top ?? []), ...latest.slice(0, 60)].map(({ id }) => id).join()
    if (chosen.key !== key) {
      const now = Date.now()
      chosen = {
        key,
        ids: [...new Set([...(top ?? []), ...latest.slice(0, 120)].map(({ id }) => id))]
          .flatMap((id) => byId.get(id) ?? [])
          .map((article) => ({ id: article.id, score: score(article, now) }))
          .sort((a, b) => b.score - a.score)
          .map(({ id }) => id),
        read: new Set([...byId.values()].flatMap(({ id, read }) => (read ? [id] : []))),
      }
    }
    return chosen.ids.flatMap((id) => byId.get(id) ?? [])
  }, [latest, top])

  const outlets = useMemo(() => new Map(feeds?.feeds.map(({ id, title }) => [id, title])), [feeds])
  const alertIds = useMemo(
    () =>
      new Set(
        notices
          ?.filter(({ kind, status }) => kind === 'alert' && status !== 'held')
          .map(({ articleId }) => articleId),
      ),
    [notices],
  )
  // An old article does not get to the front because it has a picture.
  const recent = best.filter(({ publishedAt }) => publishedAt > Date.now() - 3 * 24 * hour)
  const front = recent.length > 0 ? recent : best
  const lead = front.find(({ imageUrl }) => imageUrl) ?? front[0]

  useEffect(() => {
    const first = [...(lead ? [lead] : []), ...latest, ...(top ?? [])]
    const ids = [...new Set(first.map(({ id }) => id))]
    shown.set({ list: { view: 'home' }, ids })
  }, [latest, lead, top])

  const from = counts?.since
  return {
    counts,
    news: newsOf(counts),
    lead,
    features: front.filter((article) => article.imageUrl && article.id !== lead?.id),
    latest,
    alerts: latest.filter(({ id }) => alertIds.has(id) && !chosen.read.has(id)),
    briefing,
    outletOf: ({ feedId }) => outlets.get(feedId),
    isFresh: ({ fetchedAt, publishedAt, read }) =>
      Boolean(from && fetchedAt > from && publishedAt > from - 48 * hour && !read),
    isAlert: ({ id }) => alertIds.has(id),
    hasMore: list.hasNextPage,
    loadMore: () => {
      if (list.hasNextPage && !list.isFetchingNextPage) void list.fetchNextPage()
    },
    isPending: list.isPending,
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
  return { take, rest: () => home.latest.filter(({ storyId }) => !used.has(storyId)) }
}
