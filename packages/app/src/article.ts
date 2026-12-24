import type { Output } from '@flugpost/core'
import { teaserWords } from '@flugpost/core/content/whole'
import { useEffect, useState } from 'react'
import { queries, useClient, useData, useMarks, useRun } from './data.ts'

type Article = Output<'articles.get'>

/** Opening an article marks it as read, also when someone moves on before it is on the screen. */
export function useReadOnOpen(id: string) {
  const client = useClient()
  const marks = useMarks()
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when another article opens
  useEffect(() => {
    if (!id) return
    queries
      .ensureQueryData({
        queryKey: ['articles.get', { id }],
        queryFn: () => client.call('articles.get', { id }),
      })
      .then((article) => {
        if (!article.read) void marks.readStory(article)
      })
      .catch(() => {})
  }, [id])
}

/** Articles whose website had nothing more, and when. After a while it is asked again. */
const refusals = new Map<string, number>()
const refused = {
  add: (id: string) => refusals.set(id, Date.now()),
  has: (id: string) => (refusals.get(id) ?? 0) > Date.now() - 10 * 60_000,
}

/** Films and sound stay what they are. */
const isMedia = (url: string) => /\/\/([\w-]+\.)*(youtube\.com|youtu\.be|vimeo\.com)\//.test(url)

const keep = (whole: Article | false) => {
  if (whole) queries.setQueryData(['articles.get', { id: whole.id }], whole)
}

/** Many feeds send only a teaser. The rest comes from the website, by itself unless the person turned that off. */
export function useWholeArticle(article: Article) {
  const client = useClient()
  const run = useRun()
  const { data: settings } = useData('settings.get')
  const { data: feeds } = useData('feeds.list')
  const [loading, setLoading] = useState<string>()

  const { id, url } = article
  const isTeaser = article.words < teaserWords && !article.full && Boolean(url)
  const always = feeds?.feeds.find((feed) => feed.id === article.feedId)?.options.fullText
  const wants =
    Boolean(settings && feeds && url && !article.full) &&
    (always ?? (settings?.wholeArticles && isTeaser && !isMedia(url ?? '')))

  useEffect(() => {
    if (!wants || refused.has(id)) return
    setLoading(id)
    client
      .call('articles.loadFull', { id })
      .then(keep, () => {
        refused.add(id)
      })
      .finally(() => setLoading((now) => (now === id ? undefined : now)))
  }, [wants, id, client])

  return {
    isTeaser,
    /** The website has been asked and has no more than the feed. */
    isRefused: refused.has(id),
    loading: loading === id || (wants && !refused.has(id)),
    async load() {
      setLoading(id)
      keep(await run('articles.loadFull', { id }))
      setLoading(undefined)
    },
  }
}
