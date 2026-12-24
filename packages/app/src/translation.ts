import type { Article, Client } from '@flugpost/core'
import { useEffect } from 'react'
import { messageOf, queries, useClient } from './data.ts'
import { store } from './store.ts'

/** A translation that is on its way. */
interface Coming {
  /** The paragraphs that are finished. More follow below them, and none of them changes. */
  text: string
  /** The translated title, when the article got it just now. */
  title?: string
  /** Nobody works on it right now, but it goes on by itself. */
  isPaused?: boolean
  /** Why it has stopped until someone wants to try again. */
  problem?: string
}
const coming = store<ReadonlyMap<string, Coming>>(new Map())
const textOf = (id: string) => coming.get().get(id)?.text ?? ''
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

/** Translates an article and shows each paragraph as soon as it is there. */
async function translate(client: Client, id: string): Promise<void> {
  let wasHidden = document.hidden
  const onHide = () => {
    wasHidden ||= document.hidden
  }
  document.addEventListener('visibilitychange', onHide)
  remember(id, { text: textOf(id) })
  const stop = client.subscribe((event) => {
    if (event.type !== 'translation' || event.articleId !== id) return
    const { title, text } = event
    // After a break, it begins with what is on the screen already.
    if (text.length > textOf(id).length) remember(id, { title, text })
  })
  let end: Coming
  try {
    const article = await client.call('articles.translate', { id })
    queries.setQueryData(['articles.get', { id }], article)
    // The article shows it a moment later, and until then nothing may be missing.
    end = { text: article.change?.content ?? '' }
  } catch (error) {
    await seen()
    // The AI of a phone stops when someone leaves the app, and so may a connection. That is no reason to give up.
    end = wasHidden
      ? { text: textOf(id), isPaused: true }
      : { text: textOf(id), problem: messageOf(error) }
  } finally {
    stop()
    document.removeEventListener('visibilitychange', onHide)
  }
  // Whoever opens the article again later gets a new try.
  remember(id, open === id ? end : undefined)
}

export interface Translation extends Coming {
  language: string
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
  const isDue = Boolean(language) && isReady && (!now || now.isPaused)
  const isDone = !language && Boolean(now)
  useEffect(() => {
    open = id
    return () => {
      if (open === id) open = undefined
    }
  }, [id])
  useEffect(() => {
    if (isDone) remember(id)
    if (!isDue) return
    const timer = setTimeout(() => void translate(client, id), glance)
    return () => clearTimeout(timer)
  }, [isDue, isDone, client, id])
  if (!language) return undefined
  // A new title moves everything below it, so it comes first.
  const isTitled = !now?.title || now.title === article.change?.title
  return {
    ...now,
    text: (isTitled && now?.text) || '',
    language,
    tryAgain: () => void translate(client, id),
  }
}
