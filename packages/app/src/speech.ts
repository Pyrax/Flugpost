import type { Article } from '@flugpost/core'
import { guessLanguage, langOf } from './content.ts'
import { t } from './language.ts'
import { inVersion, readsOriginal } from './original.ts'
import type { Route } from './route.ts'
import { forgetOldTimer, isTimeOver, onNap, setNap, timer } from './sleep.ts'
import { store } from './store.ts'
import { toast } from './toast.ts'

/** What turns text into speech: the browser on the web, the app on a phone. */
export interface Voice {
  /** Reads from the portion `at` on, instead of what it read before, and tells how far it is. */
  read(reading: Reading, rate: number, tell: (news: Heard) => void): void
  /** Stays ready to go on. */
  pause(): void
  /** Another speed for later, where something else than this page can go on, such as the lock screen of a phone. */
  pace?(rate: number): void
  /** The time at which it stops by itself, or 0, where it goes on while this page sleeps. */
  sleep?(at: number): void
  /** Called in a tap that has to wait for its text, where the voice would refuse to begin without one. */
  wake?(): void
  stop(): void
}

/** The portion that begins, or the end. A phone can pause by itself, for example when a call comes in. */
export type Heard = { at: number; isPaused?: boolean } | 'over' | 'silent'

export interface Reading {
  /** Where it can be read: a page, or an article, which opens on top of any page. */
  place: Route | { article: string }
  title: string
  lang?: string
  parts: string[]
  at: number
  isPaused: boolean
}

export const speech = store<Reading | undefined>(undefined)
export const speed = store(1, 'speech-rate')
export const speeds = [0.8, 1, 1.25, 1.5, 1.75, 2]

let voice: Voice | undefined
export const setVoice = (next: Voice) => {
  voice = next
}
export const canListen = () => Boolean(voice)

onNap(() => speech.get()?.isPaused === false)
timer.subscribe(() => {
  const { nap, at = 0 } = timer.get() ?? {}
  voice?.sleep?.(nap === 'end' ? 0 : at)
})

/** Someone waits until a text is there and can be read to them. */
let waiting: AbortController | undefined
/** They have left the article, stopped it or listen to something else by now. */
export const stopWaiting = () => waiting?.abort()
export function waitToListen(): AbortController {
  stopWaiting()
  waiting = new AbortController()
  return waiting
}
export const wakeVoice = () => voice?.wake?.()

/** Every start and stop begins a new turn, so that an old one does not go on in the background. */
let turn = 0

function speak(): void {
  const now = speech.get()
  const mine = ++turn
  if (!now) return
  forgetOldTimer()
  // A podcast that rests meanwhile never comes to its end.
  if (timer.get()?.nap === 'end') setNap()
  voice?.read(now, speed.get(), (news) => {
    if (mine !== turn) return
    if (typeof news === 'object') {
      if (speech.get()?.isPaused) forgetOldTimer()
      speech.set((reading) => reading && { ...reading, isPaused: false, ...news })
      // Not in the middle of a sentence. What this page hears late from another voice says nothing about now.
      if (isTimeOver() && !voice?.sleep) pause(true)
      return
    }
    stopListening()
    if (news === 'silent')
      toast(t('This device has no voice for this language.'), { tone: 'error' })
  })
}

/**
 * A voice that knows one portion at a time. `say` resolves when the text was spoken or stopped, and with false when
 * this language cannot be spoken.
 */
export function sayInParts(
  say: (text: string, lang: string | undefined, rate: number) => Promise<boolean>,
  stop: () => void,
): Voice {
  let round = 0
  const end = () => {
    round++
    stop()
  }
  return {
    async read({ parts, lang, at }, rate, tell) {
      end()
      const mine = round
      for (const [index, part] of parts.entries()) {
        if (index < at) continue
        tell({ at: index })
        if (mine !== round) return
        const isSpoken = await say(part, lang, rate).catch(() => false)
        if (mine !== round) return
        if (!isSpoken) return tell('silent')
      }
      tell('over')
    },
    pause: end,
    stop: end,
  }
}

export function listen(
  { place, title, text }: Pick<Reading, 'place' | 'title'> & { text: string },
  lang?: string,
  spokenTitle = title,
) {
  stopWaiting()
  const parts = [spokenTitle, ...split(text)]
  speech.set({ place, title, lang: guessLanguage(text) ?? lang, parts, at: 0, isPaused: false })
  speak()
}

export function stopListening(): void {
  stopWaiting()
  turn++
  voice?.stop()
  speech.set(undefined)
}

export function pause(isPaused: boolean): void {
  speech.set((now) => now && { ...now, isPaused })
  // Someone may go on from the lock screen of a phone, so the turn stays the same.
  if (isPaused) voice?.pause()
  else speak()
}

export function skip(step: number): void {
  speech.set((now) => now && { ...now, at: Math.max(0, now.at + step), isPaused: false })
  speak()
}

export function setSpeed(rate: number): void {
  speed.set(rate)
  if (speech.get()?.isPaused === false) speak()
  else voice?.pace?.(rate)
}

/** Android takes no more than 4000 characters at once. Some transcripts have no full stop for much longer. */
const longest = 1000

/** Cuts at a comma or a space where it can. */
const cut = (sentence: string) =>
  sentence.length > longest
    ? (sentence.match(new RegExp(`.{1,${longest}}(?:[,;:،、，]|\\s|$)|.{1,${longest}}`, 'gu')) ??
      [])
    : [sentence]

/** Sentences, joined to portions of a few lines. Browsers stop in the middle of longer ones. */
export function split(text: string, size = 220): string[] {
  return text.split('\n').flatMap((line) => {
    const parts: string[] = []
    const sentences = line.match(/[^.!?…。！？।۔؟]+(?:[.!?…。！？।۔؟]+["”“»’)]*\s*|$)/g) ?? [line]
    for (const sentence of sentences.flatMap(cut)) {
      const last = parts.at(-1)
      if (last !== undefined && last.length + sentence.length <= size)
        parts[parts.length - 1] += sentence
      else parts.push(sentence)
    }
    return parts.map((part) => part.trim()).filter((part) => /[\p{L}\p{N}]/u.test(part))
  })
}

let texts: typeof import('./texts.ts') | undefined

/**
 * What finds the words of an article is large, so it comes after the first page. It has to be here before a tap asks
 * for it, because an iPhone only speaks at once after a tap and not when something had to be waited for.
 */
export async function prepareToListen() {
  texts ??= await import('./texts.ts')
  return texts
}

/** The text someone sees when the article is open: the AI version when there is one, unless they chose the original. */
export async function listenToArticle(article: Article): Promise<void> {
  const { id, change } = article
  const isAi = Boolean(change?.content) && !readsOriginal(article)
  const shown = change?.content ? inVersion(article, !isAi) : article
  const { textOfArticle, textOfMarkdown } = texts ?? (await prepareToListen())
  const { title, excerpt } = shown
  const text = (isAi ? textOfMarkdown(change?.content ?? '') : textOfArticle(article)) || excerpt
  // One voice reads all of it, and could not say a title that AI wrote in another language.
  const isOther = !isAi && change && (guessLanguage(title) ?? '') !== guessLanguage(text)
  listen(
    { place: { article: id }, title, text },
    // A translation is in the language of the person, as is the usual voice.
    isAi && change?.isTranslation ? undefined : langOf(shown),
    isOther ? change.originalTitle : title,
  )
}

export async function listenToMarkdown(place: Route, title: string, markdown: string) {
  const { textOfMarkdown } = texts ?? (await prepareToListen())
  listen({
    place,
    title,
    // The numbers of the sources help the eyes and not the ears.
    text: textOfMarkdown(markdown).replace(/\s*\[\d+(?:,\s*\d+)*\]/g, ''),
  })
}
