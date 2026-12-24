import { type Article, type Client, UserError } from '@flugpost/core'
import { useEffect } from 'react'
import { messageOf, queries, useClient } from './data.ts'
import { store } from './store.ts'

/** A translation that is on its way. */
interface Coming {
  /** The paragraphs that are finished. More follow below them, and none of them changes. */
  text: string
  /** The translated title, when the article got it just now. */
  title?: string
  /** The teaser is translated already, and this is what the whole article adds. */
  isRest?: boolean
  isRunning?: boolean
  /** The article has all of it, and the screen shows that a moment later. */
  isFinished?: boolean
  /** Nobody works on it right now, but it goes on by itself. */
  isPaused?: boolean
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

/** Waits until someone looks at the app again. */
const seen = () =>
  new Promise<void>((resolve) => {
    if (!document.hidden) return resolve()
    document.addEventListener('visibilitychange', () => resolve(), { once: true })
  })

const articleOf = (id: string) => queries.getQueryData<Article>(['articles.get', { id }])

/**
 * Whether a translation goes on by itself. The engine stops when someone leaves an article, and they may be back by now.
 * The AI of a phone stops when the app is not on the screen, and so may a connection.
 */
function isPassing(error: unknown, wasHidden: boolean): boolean {
  // fetch() fails with a TypeError when there is no connection.
  const status = error instanceof UserError ? error.status : error instanceof TypeError ? 503 : 500
  return status === 409 || (status === 503 && wasHidden)
}

const running = new Map<string, Promise<void>>()

/** Translates an article and shows each paragraph as soon as it is there. */
function translate(client: Client, id: string, isRest = false): Promise<void> {
  const work = follow(client, id, isRest).finally(() => running.delete(id))
  running.set(id, work)
  return work
}

async function follow(client: Client, id: string, isRest: boolean): Promise<void> {
  let wasHidden = document.hidden
  const onHide = () => {
    wasHidden ||= document.hidden
  }
  document.addEventListener('visibilitychange', onHide)
  const show = (text: string, title?: string) =>
    remember(id, { text, title, isRest, isRunning: true })
  show(comingOf(id)?.text || (isRest && articleOf(id)?.change?.content) || '')
  const stop = client.subscribe((event) => {
    if (event.type !== 'translation' || event.articleId !== id) return
    // After a break, it begins with what is on the screen already. Anything else would change what someone reads.
    if (event.text.startsWith(comingOf(id)?.text ?? '')) show(event.text, event.title)
  })
  let end: Coming
  try {
    const article = await client.call('articles.translate', { id, rest: isRest || undefined })
    queries.setQueryData(['articles.get', { id }], article)
    end = { text: article.change?.content ?? '', isRest, isFinished: true }
  } catch (error) {
    await seen()
    const text = comingOf(id)?.text ?? ''
    end = isPassing(error, wasHidden)
      ? { text, isRest, isPaused: true }
      : { text, isRest, problem: messageOf(error) }
  } finally {
    stop()
    document.removeEventListener('visibilitychange', onHide)
  }
  // Whoever opens the article again later gets a new try.
  remember(id, open === id ? end : undefined)
}

/** Someone wanted the whole article. When its teaser is translated, the rest follows below that. */
export async function translateRest(client: Client, id: string): Promise<void> {
  await running.get(id)
  if (open === id && articleOf(id)?.change?.isTranslation) await translate(client, id, true)
}

export interface Translation extends Coming {
  /** Nothing when only the rest is missing. */
  language?: string
  tryAgain: () => void
}

/**
 * The translation of an article that is to be read in another language, until it is finished and part of the article.
 * It begins when `isReady` says that all of the text is there and that someone wants to read it.
 */
export function useTranslation(article: Article, isReady: boolean): Translation | undefined {
  const client = useClient()
  const { id, translateInto: language } = article
  const now = coming.use().get(id)
  const isRest = Boolean(now?.isRest)
  const isDue = (Boolean(language) || isRest) && isReady && (!now || Boolean(now.isPaused))
  // Until the finished text is on the screen as a part of the article, nothing may be missing.
  const isShown = articleOf(id)?.change?.content === article.change?.content
  const isDone = !language && Boolean(now) && (!isRest || Boolean(now?.isFinished && isShown))
  useEffect(() => {
    open = id
    // Back again: the engine may have been told to stop.
    if (comingOf(id)?.isRunning) client.call('articles.translate', { id }).catch(() => {})
    return () => {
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
      if (!document.hidden) timer = setTimeout(() => void translate(client, id, isRest), glance)
    }
    look()
    document.addEventListener('visibilitychange', look)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', look)
    }
  }, [isDue, isDone, isRest, client, id])
  if (isDone || (!language && !isRest)) return undefined
  // A new title moves everything below it, so it comes first.
  const isTitled = !now?.title || now.title === article.change?.title
  return {
    ...now,
    text: (isTitled && now?.text) || '',
    language,
    tryAgain: () => void translate(client, id, isRest),
  }
}
