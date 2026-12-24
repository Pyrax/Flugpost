import type { Article } from '@flugpost/core'
import { guessLanguage, langOf } from './content.ts'
import { t } from './language.ts'
import type { Route } from './route.ts'
import { store } from './store.ts'
import { toast } from './toast.ts'
import { inVersion, isOriginal } from './versions.ts'

/** What turns text into speech: the browser on the web, Android on a phone. */
export interface Voice {
  /** Resolves when the text was spoken or stopped, and with false when this language cannot be spoken. */
  say(text: string, lang: string | undefined, rate: number): Promise<boolean>
  stop(): void
}

interface Reading {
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

/** Every start and stop begins a new turn, so that an old one does not go on in the background. */
let turn = 0

async function speak(): Promise<void> {
  const mine = ++turn
  voice?.stop()
  while (voice) {
    const now = speech.get()
    if (!now || now.isPaused || mine !== turn) return
    const part = now.parts[now.at]
    // Stopping also lets other apps go on with their music.
    if (part === undefined) return stopListening()
    const spoken = await voice.say(part, now.lang, speed.get()).catch(() => false)
    if (mine !== turn) return
    if (!spoken) {
      stopListening()
      toast(t('This device has no voice for this language.'), { tone: 'error' })
      return
    }
    speech.set((reading) => reading && { ...reading, at: reading.at + 1 })
  }
}

export function listen(
  { place, title, text }: Pick<Reading, 'place' | 'title'> & { text: string },
  lang?: string,
) {
  const parts = [title, ...split(text)]
  speech.set({ place, title, lang: guessLanguage(text) ?? lang, parts, at: 0, isPaused: false })
  void speak()
}

export function stopListening(): void {
  turn++
  voice?.stop()
  speech.set(undefined)
}

export function pause(isPaused: boolean): void {
  speech.set((now) => now && { ...now, isPaused })
  if (!isPaused) return void speak()
  turn++
  voice?.stop()
}

export function skip(step: number): void {
  speech.set((now) => now && { ...now, at: Math.max(0, now.at + step), isPaused: false })
  void speak()
}

export function setSpeed(rate: number): void {
  speed.set(rate)
  if (speech.get()?.isPaused === false) void speak()
}

/** Sentences, joined to portions of a few lines. Browsers stop in the middle of longer ones. */
export function split(text: string, size = 220): string[] {
  return text.split('\n').flatMap((line) => {
    const parts: string[] = []
    for (const sentence of line.match(/[^.!?…。！？]+(?:[.!?…。！？]+["”“»’)]*\s*|$)/g) ?? [line]) {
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
  const { id, change, content } = article
  const isAi = Boolean(change?.content) && !isOriginal(id)
  const shown = change?.content ? inVersion(article, !isAi) : article
  const { textOfHtml, textOfMarkdown } = texts ?? (await prepareToListen())
  const text = isAi ? textOfMarkdown(change?.content ?? '') : textOfHtml(content)
  listen({ place: { article: id }, title: shown.title, text: text || shown.excerpt }, langOf(shown))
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
