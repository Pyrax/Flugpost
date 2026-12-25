import type { ChatMessage } from '@flugpost/core'
import { expect, test } from 'vitest'
import { type Live, stepText, type Turn, turnsOf } from '../src/chat.ts'
import { linkCitations, readLink } from '../src/content.ts'

const message = (id: string, role: ChatMessage['role'], text: string): ChatMessage => ({
  id,
  role,
  text,
  steps: [],
  createdAt: 0,
})
const inShort = (turns: Turn[]) =>
  turns.map(({ question, answers }) => [question, ...answers.map(({ id, text }) => id + text)])

test('a chat never shows anything twice or not at all while an answer gets stored', () => {
  const old = [message('1', 'user', 'Hello'), message('2', 'assistant', 'Hi')]
  const asked = [...old, message('3', 'user', 'Hello')]
  const answered = [...asked, message('4', 'assistant', 'Hi again')]
  const live: Live = { question: 'Hello', before: 1, answers: [], isBusy: true }
  const answers = [{ id: '4', text: 'Hi again' }]

  // The same question is asked again, and an empty answer stands for the one to come.
  for (const stored of [old, asked])
    expect(inShort(turnsOf(stored, live))).toEqual([
      ['Hello', '2Hi'],
      ['Hello', ''],
    ])
  for (const isBusy of [true, false])
    for (const stored of [asked, answered])
      expect(inShort(turnsOf(stored, { ...live, answers, isBusy }))).toEqual([
        ['Hello', '2Hi'],
        ['Hello', '4Hi again'],
      ])
})

test('a step says what became of it', () => {
  const step = { name: 'feeds.move', summary: '' }
  const shown = [{}, { undone: 'all' }, { undone: 'part' }, { failed: 'refused' }] as const
  expect(shown.map((more) => stepText({ ...step, ...more }))).toEqual([
    'Moved feeds',
    'Moved feeds (undone)',
    'Moved feeds (undone, except for what has changed again since then)',
    'Not done: Move feeds',
  ])
})

test('a link that cannot be read breaks nothing', () => {
  expect(readLink('https://article.invalid/100%', [])).toEqual({ article: '100%' })
  expect(linkCitations('[x](article:\ud83d)', [])).toContain('https://article.invalid/')
})

test('the names of several sources stand apart', () => {
  const source = { id: 'a', title: 'Night trains', url: 'https://a.example', outlet: 'Hafenpost' }
  const shown = (text: string) =>
    linkCitations(text, [source, source]).replace(/\(https:[^)]+\)/g, '')
  expect(shown('Trains.[1][2]')).toBe('Trains. [1] [2]')
  expect(shown('Trains [1, 2].')).toBe('Trains [1] [2].')
  expect(shown('Trains ([1]) and [3]')).toBe('Trains ([1]) and [3]')
})
