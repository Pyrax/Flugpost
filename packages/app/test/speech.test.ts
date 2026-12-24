import type { ArticleRow } from '@flugpost/core'
import { expect, test } from 'vitest'
import { guessLanguage, langOf } from '../src/content.ts'
import { setKeep } from '../src/store.ts'

setKeep({ read: () => undefined, write: () => {} })
const { listen, pause, setVoice, skip, speech, split } = await import('../src/speech.ts')

test('A text is read out in portions of whole sentences', () => {
  const long = 'This is a sentence. '.repeat(30)
  const parts = split(`${long}\n***\nVersion 2.4 is out!`, 100)
  expect(parts.every((part) => part.length <= 100 && /[.!]$/.test(part))).toBe(true)
  expect(parts.join(' ')).toBe(`${long.trim()} Version 2.4 is out!`)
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
  setVoice({
    say: (text) => {
      spoken.push(text)
      return new Promise((resolve) => {
        done = () => resolve(true)
      })
    },
    stop: () => done?.(),
  })
  const next = async () => {
    done?.()
    await new Promise((resolve) => setTimeout(resolve))
  }
  listen({ id: 'a', title: 'Title', text: 'One.\nTwo.\nThree.' })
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
