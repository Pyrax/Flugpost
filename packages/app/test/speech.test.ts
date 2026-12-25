import type { Article, ArticleRow } from '@flugpost/core'
import { expect, test, vi } from 'vitest'
import { guessLanguage, langOf } from '../src/content.ts'
import { comparing, preferOriginal } from '../src/original.ts'
import { setNap, timer } from '../src/sleep.ts'
import {
  type Heard,
  listen,
  listenToArticle,
  pause,
  sayInParts,
  setVoice,
  skip,
  speech,
  split,
  stopListening,
  waitToListen,
} from '../src/speech.ts'

test('A text is read out in portions of whole sentences', () => {
  const long = 'This is a sentence. '.repeat(30)
  const parts = split(`${long}\n***\nVersion 2.4 is out!`, 100)
  expect(parts.every((part) => part.length <= 100 && /[.!]$/.test(part))).toBe(true)
  expect(parts.join(' ')).toBe(`${long.trim()} Version 2.4 is out!`)
})

test('A text without a full stop is cut, because Android refuses long ones', () => {
  const words = 'and then they said something else '.repeat(200)
  const hindi = `${'यह एक वाक्य है। '.repeat(300)}`
  const letters = '東'.repeat(2500)
  for (const text of [words, hindi, letters]) {
    const parts = split(text)
    expect(Math.max(...parts.map((part) => part.length))).toBeLessThanOrEqual(1001)
    expect(parts.join('').replace(/\s/g, '')).toBe(text.replace(/\s/g, ''))
  }
  expect(split(hindi)[0]?.length).toBeLessThanOrEqual(220)
})

test('The voice follows the language of the text, not the settings', () => {
  expect(
    guessLanguage('Die Bahn hat das nicht mit den Ländern besprochen, und das ist ein Problem.'),
  ).toBe('de')
  expect(
    guessLanguage('The ministers said that the plan was not ready, and this is a problem.'),
  ).toBe('en')
  expect(guessLanguage('東京で新しい駅が開業した')).toBeUndefined()
})

test('A text says more about its language than the feed does', () => {
  const article = {
    title: 'Was nun?',
    excerpt: 'Die Züge fallen aus, und das ist nicht der einzige Grund.',
    lang: 'en-us',
    ai: { title: false, excerpt: false },
  } as unknown as ArticleRow
  expect(langOf(article, 'title')).toBe('de')
  expect(langOf({ ...article, excerpt: '' }, 'title')).toBe('en-us')
  // Nobody knows into which language a short title was rewritten.
  expect(langOf({ ...article, ai: { ...article.ai, title: true } }, 'title')).toBeUndefined()
})

test('Pausing keeps the place, and nothing is spoken twice at once', async () => {
  const spoken: string[] = []
  let done: (() => void) | undefined
  const say = (text: string) => {
    spoken.push(text)
    return new Promise<boolean>((resolve) => {
      done = () => resolve(true)
    })
  }
  setVoice(sayInParts(say, () => done?.()))
  const next = async () => {
    done?.()
    await new Promise((resolve) => setTimeout(resolve))
  }
  listen({ place: { article: 'a' }, title: 'Title', text: 'One.\nTwo.\nThree.' })
  await next()
  expect(spoken).toEqual(['Title', 'One.'])
  pause(true)
  await next()
  expect(spoken).toEqual(['Title', 'One.'])
  pause(false)
  await next()
  skip(1)
  await next()
  expect(spoken).toEqual(['Title', 'One.', 'One.', 'Two.', 'Three.'])
  await next()
  expect(speech.get()).toBeUndefined()
})

test('Whoever waits for a text no longer hears it after a stop, or after they chose something else', () => {
  setVoice({ read() {}, pause() {}, stop() {} })
  const first = waitToListen()
  expect(first.signal.aborted).toBe(false)
  const second = waitToListen()
  expect(first.signal.aborted).toBe(true)
  listen({ place: { view: 'home' }, title: 'Briefing', text: 'Something else.' })
  expect(second.signal.aborted).toBe(true)
  const third = waitToListen()
  stopListening()
  expect(third.signal.aborted).toBe(true)
})

test('A phone can pause by itself and go on, and what it says about an earlier text does not count', () => {
  const said: string[] = []
  let tell: (news: Heard) => void = () => {}
  setVoice({
    read({ title, at }, _rate, next) {
      said.push(`${title} ${at}`)
      tell = next
    },
    pause: () => said.push('pause'),
    stop: () => said.push('stop'),
  })
  listen({ place: { article: 'a' }, title: 'First', text: 'One.\nTwo.' })
  tell({ at: 1 })
  // A call comes in.
  tell({ at: 1, isPaused: true })
  expect(speech.get()).toMatchObject({ at: 1, isPaused: true })
  tell({ at: 1, isPaused: false })
  expect(speech.get()?.isPaused).toBe(false)
  pause(true)
  pause(false)
  expect(said).toEqual(['First 0', 'pause', 'First 1'])
  // Someone goes on from the lock screen.
  pause(true)
  tell({ at: 2, isPaused: false })
  expect(speech.get()).toMatchObject({ at: 2, isPaused: false })
  const old = tell
  listen({ place: { article: 'b' }, title: 'Second', text: 'One.' })
  old({ at: 2 })
  expect(speech.get()).toMatchObject({ title: 'Second', at: 0 })
  tell('over')
  expect(speech.get()).toBeUndefined()
})

test('The version that someone chose is read out, with its title', async () => {
  const article = {
    id: 'kyoto',
    title: 'Kyoto limits visitors',
    content: '<p>最初の段落。</p>',
    ai: { title: true, excerpt: false },
    change: {
      title: 'Kyoto limits visitors',
      excerpt: null,
      content: 'The first paragraph.',
      originalTitle: '京都の入場制限',
      originalExcerpt: '',
    },
  } as unknown as Article
  const { change } = article
  const parts = async () => {
    await listenToArticle(article)
    return speech.get()?.parts
  }
  expect(await parts()).toEqual(['Kyoto limits visitors', 'The first paragraph.'])
  preferOriginal('kyoto', true)
  expect(await parts()).toEqual(['京都の入場制限', '最初の段落。'])
  // The comparison shows the text by AI and what each of its paragraphs was before.
  comparing.set('kyoto')
  expect(await parts()).toEqual(['Kyoto limits visitors', 'The first paragraph.'])
  comparing.set(undefined)
  preferOriginal('kyoto', false)
  expect(await parts()).toEqual(['Kyoto limits visitors', 'The first paragraph.'])
  // The voice for the text cannot say a title in another language.
  article.change = { ...change, content: null } as Article['change']
  article.content =
    '<p>Die Tempel sind voll, und das ist nicht der einzige Grund für die Stadt.</p>'
  expect((await parts())?.[0]).toBe('京都の入場制限')
  expect(speech.get()).toMatchObject({ title: 'Kyoto limits visitors', lang: 'de' })
  stopListening()
})

test('The sleep timer lets a sentence end, keeps the place, and is over then', async () => {
  vi.useFakeTimers()
  const spoken: string[] = []
  // Each portion takes a minute.
  const say = async (text: string) => {
    spoken.push(text)
    await new Promise((resolve) => setTimeout(resolve, 60_000))
    return true
  }
  setVoice(sayInParts(say, () => {}))
  const text = Array.from({ length: 40 }, (_, at) => `Line ${at + 1}.`).join('\n')
  // Before, someone wanted to hear an episode to its end.
  setNap('end', Date.now() + 60 * 60_000)
  listen({ place: { article: 'a' }, title: 'Title', text })
  expect(timer.get()).toBeUndefined()
  setNap(15)
  await vi.advanceTimersByTimeAsync(14.5 * 60_000)
  expect(speech.get()).toMatchObject({ at: 14, isPaused: false })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(speech.get()).toMatchObject({ at: 15, isPaused: true })
  expect(spoken.at(-1)).toBe('Line 14.')
  expect(timer.get()).toBeUndefined()
  await vi.advanceTimersByTimeAsync(60 * 60_000)
  expect(spoken).toHaveLength(15)

  // Whoever wants to hear more does, also after a break in which the time has passed.
  setNap(30)
  await vi.advanceTimersByTimeAsync(31 * 60_000)
  expect(timer.get()).toBeUndefined()
  pause(false)
  await vi.advanceTimersByTimeAsync(3 * 60_000)
  expect(speech.get()).toMatchObject({ at: 18, isPaused: false })
  stopListening()
  vi.useRealTimers()
})

test('A phone that goes on while the page sleeps gets the time and stops by itself', () => {
  vi.useFakeTimers()
  let tell: (news: Heard) => void = () => {}
  const sleep = vi.fn()
  const pauses = vi.fn()
  setVoice({ read: (_, _rate, next) => (tell = next), pause: pauses, stop() {}, sleep })
  listen({ place: { article: 'a' }, title: 'Title', text: 'One.\nTwo.' })
  setNap(15)
  expect(sleep).toHaveBeenLastCalledWith(Date.now() + 15 * 60_000)
  // The page slept, and hears late what was read in the meantime.
  vi.setSystemTime(Date.now() + 20 * 60_000)
  tell({ at: 1 })
  expect(pauses).not.toHaveBeenCalled()
  tell({ at: 2, isPaused: true })
  vi.advanceTimersByTime(1000)
  expect(timer.get()).toBeUndefined()
  expect(sleep).toHaveBeenLastCalledWith(0)
  setNap(15)
  setNap()
  expect(sleep).toHaveBeenLastCalledWith(0)
  stopListening()
  vi.useRealTimers()
})
