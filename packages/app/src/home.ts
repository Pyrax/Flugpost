import type { ArticleRow, Output, Summary } from '@flugpost/core'
import { useEffect, useMemo } from 'react'
import { useArticles, useClient, useData } from './data.ts'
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

/** Chosen once for each visit to Home, so the page does not rearrange itself while someone looks at it. */
let chosen: { key: string; ids: string[] } = { key: '', ids: [] }

export function useHome(): HomeModel & { isPending: boolean; error: Error | null; retry(): void } {
  const client = useClient()
  const { data: counts } = useData('home.get')
  const { data: briefing } = useData('summaries.visit')
  const { data: feeds } = useData('feeds.list')
  const { data: notices } = useData('notices.list')
  const list = useArticles(input)

  useEffect(() => {
    void client.call('home.visit', {}).catch(() => {})
  }, [client])

  const latest = useMemo(
    () => list.data?.pages.flatMap(({ articles }) => articles) ?? [],
    [list.data],
  )
  const best = useMemo(() => {
    const key = latest
      .slice(0, 60)
      .map(({ id }) => id)
      .join()
    if (chosen.key !== key) {
      const now = Date.now()
      chosen = {
        key,
        ids: latest
          .slice(0, 120)
          .map((article) => ({ id: article.id, score: score(article, now) }))
          .sort((a, b) => b.score - a.score)
          .map(({ id }) => id),
      }
    }
    const byId = new Map(latest.map((article) => [article.id, article]))
    return chosen.ids.flatMap((id) => byId.get(id) ?? [])
  }, [latest])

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
  const lead = best.find(({ imageUrl }) => imageUrl) ?? best[0]

  useEffect(() => {
    const ids = [...new Set([...(lead ? [lead.id] : []), ...latest.map(({ id }) => id)])]
    shown.set({ list: { view: 'home' }, ids })
  }, [latest, lead])

  const from = counts?.since
  return {
    counts,
    news: counts
      ? from
        ? {
            count: counts.fresh > 0 ? t('{n} new', { n: counts.fresh }) : t('Nothing new'),
            since: since(from),
          }
        : { count: plural(counts.unread, '{n} unread', '{n} unread'), since: '' }
      : { count: '', since: '' },
    lead,
    features: best.filter((article) => article.imageUrl && article.id !== lead?.id),
    latest,
    alerts: latest.filter(({ id, read }) => alertIds.has(id) && !read),
    briefing,
    outletOf: ({ feedId }) => outlets.get(feedId),
    isFresh: ({ fetchedAt, read }) => Boolean(from && fetchedAt > from && !read),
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

/** Takes stories for the places of a front page, so none appears twice. */
export function places(home: HomeModel) {
  const used = new Set<string>()
  const take = (from: ArticleRow[], count: number) => {
    const chosen: ArticleRow[] = []
    for (const article of from) {
      if (chosen.length >= count) break
      if (used.has(article.id)) continue
      used.add(article.id)
      chosen.push(article)
    }
    return chosen
  }
  return { take, rest: () => home.latest.filter(({ id }) => !used.has(id)) }
}
