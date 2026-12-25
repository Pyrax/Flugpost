import {
  type Article,
  type Client,
  countWords,
  type Node,
  parseContent,
  toText,
} from '@flugpost/core'
import { partsOf, teaserWords, withoutTitle } from '@flugpost/core/content/whole'
import { useEffect, useMemo } from 'react'
import { messageOf, patchArticles, queries, queryOf, useClient, useData, useMarks } from './data.ts'
import { type Pairs, pairsFor } from './gallery.ts'
import { t } from './language.ts'
import { readsOriginal } from './original.ts'
import { comicOf, withoutImage } from './photo.ts'
import { listenToArticle, waitToListen, wakeVoice } from './speech.ts'
import { store } from './store.ts'
import { during, toast } from './toast.ts'
import { translated } from './translation.ts'

/** Opening an article marks it as read, also when someone moves on before it is on the screen. */
export function useReadOnOpen(id: string, isHere: boolean) {
  const client = useClient()
  const marks = useMarks()
  // biome-ignore lint/correctness/useExhaustiveDependencies: only when another article opens, or when it has arrived
  useEffect(() => {
    if (!id) return
    queries
      .ensureQueryData(queryOf(client, 'articles.get', { id }))
      .then((article) => {
        if (!article.read) void marks.readStory(article, true, true)
      })
      .catch(() => {})
  }, [id, isHere])
}

/** What came of asking a website for the whole article. */
interface Asked {
  isLoading: boolean
  /** The person waits for it, and wants to know when nothing comes. */
  byHand: boolean
  /** Why there is not more. It holds for a while, then the website is asked again. */
  note?: string
  /** There was no network, so the answer only holds until there is one. */
  wasOffline?: boolean
  at: number
}
const asked = store<ReadonlyMap<string, Asked>>(new Map())
const remember = (id: string, state?: Omit<Asked, 'at'>) =>
  asked.set((now) => {
    const next = new Map(now)
    if (state) next.set(id, { ...state, at: Date.now() })
    else next.delete(id)
    return next
  })

/** Who asks while an article is on its way waits for the same one. */
const running = new Map<string, Promise<Article | undefined>>()

/** Asks the website for the whole article. Everyone who shows the article gets it. */
function loadWhole(client: Client, id: string, byHand = false): Promise<Article | undefined> {
  if (byHand || !running.has(id)) remember(id, { isLoading: true, byHand })
  const work = running.get(id) ?? load(client, id).finally(() => running.delete(id))
  running.set(id, work)
  return work
}

async function load(client: Client, id: string): Promise<Article | undefined> {
  const isAwaited = () => asked.get().get(id)?.byHand ?? false
  try {
    const whole = await client.call('articles.loadFull', { id })
    queries.setQueryData(['articles.get', { id }], whole)
    // The lists now know how long it is.
    patchArticles([id], { minutes: whole.minutes })
    const note = t('The website does not offer more text than the feed.')
    const isMissed = !whole.full && isAwaited()
    remember(id, isMissed ? { isLoading: false, byHand: true, note } : undefined)
    return whole
  } catch (error) {
    const wasOffline = !navigator.onLine
    remember(id, { isLoading: false, byHand: isAwaited(), note: messageOf(error), wasOffline })
    return undefined
  }
}

/** For whoever asks in the menu. The text grows at its end, which they may not see from there. */
export async function askForWhole(client: Client, id: string): Promise<void> {
  const whole = await during(t('Loading the whole article'), loadWhole(client, id, true))
  const note = whole?.full ? t('The whole article is here') : asked.get().get(id)?.note
  if (note) toast(note, { tone: whole ? 'plain' : 'error' })
}

/** Looks whether the website has edited an article since its whole text was loaded. */
export async function lookForEdits(client: Client, { id }: Article): Promise<void> {
  try {
    const now = await during(
      t('Asking the website'),
      client.call('articles.loadFull', { id, again: true }),
    )
    queries.setQueryData(['articles.get', { id }], now)
    patchArticles([id], { minutes: now.minutes })
    toast(
      now.isLess
        ? t('The website shows less of this article by now. The text you have stays.')
        : now.isEdited
          ? t('The website has edited this article.')
          : t('There is no newer version of this article.'),
    )
  } catch (error) {
    toast(messageOf(error), { tone: 'error' })
  }
}

/** Films and sound stay what they are. */
const isMedia = (url: string) => /\/\/([\w-]+\.)*(youtube\.com|youtu\.be|vimeo\.com)\//.test(url)

const read = (html: string, article: Article): Node[] => {
  // Those that came inside of an email may stand in its text.
  const mayShow = article.mail && (() => true)
  const nodes = withoutTitle(parseContent(html, article.url, mayShow), article.title)
  const comic = isComic(article) ? comicOf(nodes) : undefined
  return comic ?? (article.imageUrl ? withoutImage(nodes, article.imageUrl) : nodes)
}
/** What the feed sent decides, so that nothing moves when the text of the website arrives. */
export const isComic = ({ content, teaser, url }: Article) =>
  comicOf(parseContent(teaser ?? content, url)) !== undefined
const isBare = (nodes: Node[]) => countWords(toText(nodes)) < 4

/** What the feed sent, or its summary in its place when that is only a title. One by an AI stands above the text. */
function teaserOf(article: Article): Node[] {
  const nodes = read(article.teaser ?? article.content, article)
  const excerpt = article.change?.originalExcerpt ?? article.excerpt
  // The summary may be made from those few words.
  const words = toText(nodes).replace(/\s+/g, ' ')
  if (!isBare(nodes) || words.includes(excerpt)) return nodes
  return [...nodes, { tag: 'p', children: [excerpt] }]
}

interface Parts {
  start: Node[]
  rest: Node[]
  goesOn: boolean
  pairs: Pairs
}

export function readParts(article: Article): Parts {
  const { teaser, content } = article
  const isDrawn = isComic(article)
  const pairs = pairsFor(article, isDrawn)
  if (teaser === undefined) return { start: teaserOf(article), rest: [], goesOn: true, pairs }
  const picture = isDrawn ? read(teaser, article) : []
  const words = teaserOf(article).slice(picture.length)
  const { start, rest, goesOn } = partsOf(article, words, read(content, article))
  return { start: [...picture, ...start], rest, goesOn, pairs }
}

/** The text of an article in two parts, so that what someone has read stays where it is when the rest arrives. */
export function useParts(article: Article): Parts {
  // biome-ignore lint/correctness/useExhaustiveDependencies: marks of the article do not change its text
  return useMemo(
    () => readParts(article),
    [
      article.id,
      article.content,
      article.teaser,
      article.excerpt,
      article.imageUrl,
      article.full,
      article.editedAt,
    ],
  )
}

/** Whether the feed sent so little that the website may have more. */
const isTeaser = ({ words, full, url }: Article) =>
  words < teaserWords && !full && Boolean(url) && !isMedia(url ?? '')

/**
 * Reads the whole article aloud, also when only its teaser is open, or when its translation is not there yet. Nobody
 * hears it who has cancelled or left before that is here.
 */
export async function readAloud(client: Client, article: Article): Promise<void> {
  const { id, more, translateInto } = article
  const stop = waitToListen()
  const work = isTeaser(article) && more !== 'no' ? loadWhole(client, id) : undefined
  if (work || translateInto) wakeVoice()
  const text = t('Loading the article before reading aloud')
  const whole = (work && (await during(text, work, stop))) ?? article
  const isReady = readsOriginal(article) || stop.signal.aborted
  const shown = isReady ? whole : await translated(client, whole, stop)
  if (!stop.signal.aborted) await listenToArticle(shown)
}

/** Whether someone wants whole articles from this feed, if they chose that for it. */
const useFeedChoice = (id: string) =>
  useData('feeds.list').data?.feeds.find((feed) => feed.id === id)?.options.fullText

/**
 * The feed says that the article has changed since its whole text was loaded, so the website is asked again. People who
 * load whole articles on demand find that in the menu.
 */
function useRenewal({ id, feedId, stale }: Article) {
  const client = useClient()
  const { data: settings } = useData('settings.get')
  const isWanted = useFeedChoice(feedId) ?? settings?.wholeArticles
  useEffect(() => {
    if (stale && isWanted) void loadWhole(client, id)
  }, [stale, isWanted, client, id])
}

const isFresh = ({ isLoading, wasOffline, at }: Asked) =>
  isLoading || (at > Date.now() - 10 * 60_000 && !(wasOffline && navigator.onLine))

/**
 * Many feeds send only a teaser. The rest comes from the website by itself, or on demand for people who want it so.
 * Where the website has no more, nobody is offered anything or told so, unless they ask.
 */
export function useWholeArticle(article: Article): {
  state: 'here' | 'offered' | 'loading' | 'refused'
  /** Loading that nobody started. It has no button that could show it. */
  isComing: boolean
  /** The website is asked, or soon will be, with or without a word about it. */
  isBusy: boolean
  /** Why there is not more. */
  note?: string
  canAsk: boolean
  /** Asks the website, for someone who then waits for an answer. */
  load: () => Promise<unknown>
} {
  const client = useClient()
  const { data: settings } = useData('settings.get')
  const { data: feeds } = useData('feeds.list')
  const { id, url, full, more, excerpt, content } = article
  const last = asked.use().get(id)
  const answer = last && isFresh(last) ? last : undefined

  const isShort = isTeaser(article)
  const isEmpty = useMemo(
    () => isShort && !excerpt && isBare(parseContent(content, url)),
    [isShort, excerpt, content, url],
  )
  const always = useFeedChoice(article.feedId)
  const isAutomatic = always ?? (isShort && (settings?.wholeArticles || isEmpty))
  const isKnown = Boolean(settings && feeds)
  const isWanted = isKnown && isAutomatic && Boolean(url) && more !== 'no' && !answer
  useEffect(() => {
    if (!isWanted) return
    // An answer is there a moment before this article changes.
    const now = queries.getQueryData<Article>(['articles.get', { id }])
    if (!now?.full && now?.more !== 'no') void loadWhole(client, id)
  }, [isWanted, client, id])

  useRenewal(article)

  const isLikely = more === 'likely'
  const hasButton = isKnown && isShort && isLikely && !isAutomatic
  const isAsked = isWanted || Boolean(answer?.isLoading)
  // Where more is unlikely, it is looked for without a word.
  const isShown = isLikely || answer?.byHand
  const state = full
    ? 'here'
    : isShown && isAsked
      ? 'loading'
      : isShown && answer?.note
        ? 'refused'
        : hasButton
          ? 'offered'
          : 'here'
  return {
    state,
    isComing: state === 'loading' && !hasButton,
    isBusy: !isKnown || isAsked,
    note: answer?.note,
    canAsk: isShort && state !== 'loading',
    load: () => loadWhole(client, id, true),
  }
}
