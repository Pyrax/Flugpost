import { type Article, type Client, UserError } from '@flugpost/core'
import { useEffect, useState } from 'react'
import { messageOf, queries, useClient, useData } from './data.ts'
import { t } from './language.ts'
import { isOriginal, showVersion } from './original.ts'
import { stopWaiting } from './speech.ts'
import { store } from './store.ts'
import { during } from './toast.ts'

/** A translation that is on its way. */
interface Coming {
  /** The paragraphs that are finished. More follow below them, and none of them changes. */
  text: string
  /** The translated title, when the article got it just now. */
  title?: string
  isRunning?: boolean
  /** Nobody works on it right now, but it goes on by itself. */
  isPaused?: boolean
  /** How often it was tried since the connection broke. */
  tries?: number
  /** Why it has stopped until someone wants to try again. */
  problem?: string
}
const coming = store<ReadonlyMap<string, Coming>>(new Map())
const comingOf = (id: string) => coming.get().get(id)
const remember = (id: string, next?: Coming) =>
  coming.set((now) => {
    const all = new Map(now)
    if (next) all.set(id, next)
    else all.delete(id)
    return all
  })

/** The article on the screen. */
let open: string | undefined

/** Whoever only passes an article on the way to the next one needs no translation. */
const glance = 800

/** Back in the app, the connection may need a moment too. Each try waits longer than the one before. */
const mostTries = 5

/** Waits until someone looks at the app again. */
const seen = () =>
  new Promise<void>((resolve) => {
    if (!document.hidden) return resolve()
    document.addEventListener('visibilitychange', () => resolve(), { once: true })
  })

const articleOf = (id: string) => queries.getQueryData<Article>(['articles.get', { id }])

/**
 * What a translation that broke off waits for. The engine stops when someone leaves an article, and they may be back by
 * now. The AI of a phone stops when the app is not on the screen, and so may a connection. These go on by themselves.
 */
function afterBreak(error: unknown, wasHidden: boolean, tries: number): Partial<Coming> {
  const status = error instanceof UserError ? error.status : 500
  if (status === 409) return { isPaused: true }
  const isCutOff = status === 503 || (status === 504 && wasHidden)
  if (isCutOff && (wasHidden || (tries > 0 && tries < mostTries)))
    return { isPaused: true, tries: wasHidden ? 1 : tries + 1 }
  return { problem: messageOf(error) }
}

/** Translates an article, or its rest, and shows each paragraph as soon as it is there. */
async function translate(client: Client, id: string): Promise<void> {
  const tries = comingOf(id)?.tries ?? 0
  const change = articleOf(id)?.change
  const before = change?.content ?? ''
  let wasHidden = document.hidden
  const onHide = () => {
    wasHidden ||= document.hidden
  }
  document.addEventListener('visibilitychange', onHide)
  const show = (text: string, title?: string) => remember(id, { text, title, isRunning: true })
  // One from before an edit is written anew.
  show(comingOf(id)?.text || (change?.isOutdated ? '' : before))
  const stop = client.subscribe((event) => {
    if (event.type !== 'translation' || event.articleId !== id) return
    // After a break, it begins with what is on the screen already. Anything else would change what someone reads.
    if (event.text.startsWith(comingOf(id)?.text ?? '')) show(event.text, event.title)
  })
  let end: Coming
  try {
    const article = await client.call('articles.translate', { id })
    queries.setQueryData(['articles.get', { id }], article)
    // The title in the lists belongs to the version that was chosen before there was a title to choose.
    const original = isOriginal(id)
    if (article.change?.title) {
      if (article.change.hidden !== original)
        void client.call('articles.showOriginal', { id, original }).catch(() => {})
      showVersion(article, original)
    }
    // The screen shows the article a moment later, and until then nothing may be missing.
    const text = article.change?.content ?? ''
    // The whole text may have come in the meantime. Then its rest is next, unless the website has edited the article.
    const isNext = article.translateInto && text !== before && !article.change?.isOutdated
    end = { text, isPaused: Boolean(isNext) }
  } catch (error) {
    await seen()
    end = { text: comingOf(id)?.text ?? '', ...afterBreak(error, wasHidden, tries) }
  } finally {
    stop()
    document.removeEventListener('visibilitychange', onHide)
  }
  // Whoever opens the article again later gets a new try.
  remember(id, open === id ? end : undefined)
}

/** The article as someone wants to read it, for whoever cannot follow while it is translated. */
export async function translated(
  client: Client,
  article: Article,
  stop: AbortController,
): Promise<Article> {
  const { id } = article
  const now = articleOf(id) ?? article
  const { translateInto: language, change } = now
  // One from before an edit stays until someone wants another.
  if (!language || (change?.content && change.isOutdated)) return now
  const work = comingOf(id)?.isRunning
    ? client.call('articles.translate', { id }).catch(() => now)
    : translate(client, id).then(() => articleOf(id) ?? now)
  const next = await during(t('Translating before reading aloud'), work, stop)
  // The whole article may have come while its teaser was translated.
  const isNext = next.translateInto && next.change?.content !== change?.content
  return isNext && !stop.signal.aborted ? translated(client, next, stop) : next
}

export interface Translation extends Coming {
  language: string
  /** What the feed sent is translated already, and this is what the whole article adds. */
  isRest: boolean
  /** The website has edited the article while someone reads the translation, so that one stays until they want another. */
  isWaiting: boolean
  tryAgain: () => void
}

/**
 * The translation of an article that is to be read in another language, until it is finished and part of the article.
 * It begins when `isReady` says that all of the text is there and that someone wants to read it.
 */
export function useTranslation(article: Article, isReady: boolean): Translation | undefined {
  const client = useClient()
  const { id, translateInto: language, change } = article
  const now = coming.use().get(id)
  const isOutdated = Boolean(change?.isOutdated)
  const [isReading, setReading] = useState(false)
  // Opened again, the page first has the article as it was the last time, and an edit since then comes a moment later.
  const { isFetching } = useData('articles.get', { id })
  if (!isReading && !isFetching && (now?.text || (change?.content && !isOutdated))) setReading(true)
  const isWaiting = isOutdated && isReading && !now?.isRunning && !now?.isPaused && !now?.problem
  const isDue = Boolean(language) && isReady && !isWaiting && (!now || Boolean(now.isPaused))
  // Another version may have come in between, which ends this one as well.
  const isDone = !language && Boolean(now)
  useEffect(() => {
    open = id
    // Back again: the engine may have been told to stop.
    if (comingOf(id)?.isRunning) client.call('articles.translate', { id }).catch(() => {})
    return () => {
      stopWaiting()
      if (open === id) open = undefined
      if (comingOf(id)?.isRunning) client.call('articles.leave', { id }).catch(() => {})
      else remember(id)
    }
  }, [id, client])
  useEffect(() => {
    if (isDone) remember(id)
    if (!isDue) return
    let timer: ReturnType<typeof setTimeout> | undefined
    // An article in a tab behind this one is not open yet.
    const look = () => {
      clearTimeout(timer)
      const wait = glance * (1 + (comingOf(id)?.tries ?? 0))
      if (!document.hidden) timer = setTimeout(() => void translate(client, id), wait)
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [isDue, isDone, client, id])
  if (!language) return undefined
  // A new title moves everything below it, so it comes first.
  const isTitled = !now?.title || now.title === change?.title
  // One from before an edit is still better than none.
  const old = !isOutdated || isWaiting || now?.problem ? change?.content : undefined
  return {
    ...now,
    text: (isTitled && now?.text) || old || '',
    language,
    isRest: Boolean(change?.content) && !isOutdated,
    isWaiting,
    tryAgain: () => {
      if (isWaiting) remember(id)
      void translate(client, id)
    },
  }
}
