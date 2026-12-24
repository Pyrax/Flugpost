import type { Article } from '@flugpost/core'
import { fromMarkdown, parseContent, toText } from '@flugpost/core'
import { langOf } from './content.ts'
import { t } from './language.ts'
import { store } from './store.ts'
import { toast } from './toast.ts'

/** What turns text into speech: the browser on the web, Android on a phone. */
export interface Voice {
  /** Resolves when the text was spoken or stopped, and with false when this language cannot be spoken. */
  say(text: string, lang: string | undefined, rate: number): Promise<boolean>
  stop(): void
}

interface Reading {
  /** The article or summary that is read out. */
  id: string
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
export const setVoice = (next: Voice | undefined) => {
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
    if (part === undefined) return speech.set(undefined)
    const spoken = await voice.say(part, now.lang, speed.get()).catch(() => false)
    if (mine !== turn) return
    if (!spoken) {
      speech.set(undefined)
      toast(t('This device has no voice for this language.'), { tone: 'error' })
      return
    }
    speech.set((reading) => reading && { ...reading, at: reading.at + 1 })
  }
}

export function listen(
  { id, title, text }: { id: string; title: string; text: string },
  lang?: string,
) {
  const parts = [title, ...split(text)]
  speech.set({ id, title, lang: guessLanguage(text) ?? lang, parts, at: 0, isPaused: false })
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

const common = {
  en: 'the and of is that for with was are this from have',
  de: 'der die und das ist nicht mit für auf ein eine von',
  fr: 'le les des est une dans que pour sur pas avec du',
  es: 'el los las que del una por con para se es más',
}

/** Many feeds do not say in which language they write, and an AI may have written in another one. */
export function guessLanguage(text: string): string | undefined {
  const words = text
    .toLowerCase()
    .slice(0, 3000)
    .split(/[^\p{L}]+/u)
  const [best, second] = Object.entries(common)
    .map(([lang, list]) => {
      const known = new Set(list.split(' '))
      return { lang, count: words.filter((word) => known.has(word)).length }
    })
    .sort((a, b) => b.count - a.count)
  return best && best.count > words.length / 25 && best.count > 1.5 * (second?.count ?? 0)
    ? best.lang
    : undefined
}

/** The text someone sees when the article is open: the AI version when there is one. */
export function listenToArticle(article: Article): void {
  const { id, title, change, content, excerpt } = article
  const nodes = change?.content ? fromMarkdown(change.content) : parseContent(content)
  listen({ id, title, text: toText(nodes) || excerpt }, langOf(article))
}

export const listenToMarkdown = (id: string, title: string, markdown: string) =>
  listen({
    id,
    title,
    // The numbers of the sources help the eyes and not the ears.
    text: toText(fromMarkdown(markdown)).replace(/\s*\[\d+(?:,\s*\d+)*\]/g, ''),
  })
