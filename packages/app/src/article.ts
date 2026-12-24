import {
  type Article,
  type Client,
  countWords,
  type Node,
  parseContent,
  toText,
} from '@flugpost/core'
import { continueTeaser, teaserWords } from '@flugpost/core/content/whole'
import { useEffect, useMemo } from 'react'
import { withoutImage } from './content.ts'
import { messageOf, patchArticles, queries, useClient, useData, useMarks } from './data.ts'
import { listenToArticle } from './speech.ts'
import { store } from './store.ts'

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

/** What came of asking websites for whole articles. A refusal holds for a while, then the website is asked again. */
const asked = store<ReadonlyMap<string, 'loading' | { reason: string; at: number }>>(new Map())
const answer = (id: string, state?: 'loading' | { reason: string; at: number }) =>
  asked.set((now) => {
    const next = new Map(now)
    if (state) next.set(id, state)
    else next.delete(id)
    return next
  })

/** Asks the website for the whole article. Everyone who shows the article gets it. */
export async function loadWhole(client: Client, id: string): Promise<Article | undefined> {
  if (asked.get().get(id) === 'loading') return undefined
  answer(id, 'loading')
  try {
    const whole = await client.call('articles.loadFull', { id })
    queries.setQueryData(['articles.get', { id }], whole)
    // The lists now know how long it is.
    patchArticles([id], { minutes: whole.minutes })
    answer(id)
    return whole
  } catch (error) {
    answer(id, { reason: messageOf(error), at: Date.now() })
    return undefined
  }
}

/** Films and sound stay what they are. */
const isMedia = (url: string) => /\/\/([\w-]+\.)*(youtube\.com|youtu\.be|vimeo\.com)\//.test(url)

const read = (html: string, article: Article): Node[] => {
  const nodes = parseContent(html, article.url)
  return article.imageUrl ? withoutImage(nodes, article.imageUrl) : nodes
}
const isBare = (nodes: Node[]) => countWords(toText(nodes)) < 4

/** What the feed sent, or the summary in its place when that is only a title. */
function teaserOf(article: Article): Node[] {
  const nodes = read(article.teaser ?? article.content, article)
  if (!isBare(nodes) || !article.excerpt) return nodes
  return [...nodes, { tag: 'p', children: [article.excerpt] }]
}

/** The text of an article in two parts, so that what someone has read stays where it is when the rest arrives. */
export function useParts(article: Article): { start: Node[]; rest: Node[]; goesOn: boolean } {
  // biome-ignore lint/correctness/useExhaustiveDependencies: marks of the article do not change its text
  return useMemo(
    () =>
      article.teaser === undefined
        ? { start: teaserOf(article), rest: [], goesOn: true }
        : continueTeaser(teaserOf(article), read(article.content, article)),
    [article.id, article.content, article.teaser, article.excerpt, article.imageUrl],
  )
}

/** Whether the feed sent only the beginning, and the website has the rest. */
const isTeaser = ({ words, full, url }: Article) =>
  words < teaserWords && !full && Boolean(url) && !isMedia(url ?? '')

/** Reads the whole article aloud, also when only its teaser is open. */
export async function readAloud(client: Client, article: Article): Promise<void> {
  const whole = isTeaser(article) ? await loadWhole(client, article.id) : undefined
  listenToArticle(whole ?? article)
}

export type Whole = 'here' | 'offered' | 'loading' | 'refused'

/**
 * Many feeds send only a teaser. The rest comes from the website when the person asks for it, or by itself for feeds
 * and people that want it so.
 */
export function useWholeArticle(article: Article): {
  state: Whole
  /** Why the website did not hand out more. */
  reason?: string
  /** It loads without being asked, so nobody has to tap a button. */
  isAutomatic: boolean
  load: () => Promise<unknown>
} {
  const client = useClient()
  const { data: settings } = useData('settings.get')
  const { data: feeds } = useData('feeds.list')
  const { id, url, full, excerpt, content } = article
  const state = asked.use().get(id)
  const reason =
    typeof state === 'object' && state.at > Date.now() - 10 * 60_000 ? state.reason : undefined

  const isShort = isTeaser(article)
  const isEmpty = useMemo(
    () => isShort && !excerpt && isBare(parseContent(content, url)),
    [isShort, excerpt, content, url],
  )
  const always = feeds?.feeds.find((feed) => feed.id === article.feedId)?.options.fullText
  const isAutomatic = always ?? (isShort && (settings?.wholeArticles || isEmpty))
  const isWanted = Boolean(settings && feeds && url && !full && !reason) && isAutomatic
  useEffect(() => {
    if (isWanted) void loadWhole(client, id)
  }, [isWanted, client, id])

  return {
    state: full
      ? 'here'
      : state === 'loading' || isWanted
        ? 'loading'
        : reason
          ? 'refused'
          : isShort
            ? 'offered'
            : 'here',
    reason,
    isAutomatic,
    load: () => loadWhole(client, id),
  }
}
