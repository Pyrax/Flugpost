import { beforeEach, expect, test, vi } from 'vitest'
import { chatPanel, openChat, returnToUnsent } from '../src/chat.ts'
import { addUnsent, keepUnsent, lastUnsent, moveUnsent, unsent, unsentIn } from '../src/unsent.ts'

const day = 86_400_000
/** What the page had kept, as it finds it after a start. */
const restart = () => {
  const kept = Object.values(unsent.get())
  unsent.set({})
  chatPanel.set({ open: false })
  return kept
}

beforeEach(() => {
  vi.useFakeTimers({ now: 0 })
  restart()
})

test('each chat keeps what was typed in it, until it is sent or deleted', () => {
  keepUnsent({}, 'Hello')
  keepUnsent({ articleId: 'a' }, 'Who wrote this?')
  keepUnsent({ chatId: '1', articleId: 'a' }, 'And why?')
  expect(unsentIn({})).toBe('Hello')
  expect(unsentIn({ articleId: 'a' })).toBe('Who wrote this?')
  expect(unsentIn({ articleId: 'b' })).toBe('')
  // A chat stays the same one, whatever it is opened from.
  expect(unsentIn({ chatId: '1' })).toBe('And why?')
  keepUnsent({ chatId: '1' }, '')
  keepUnsent({ articleId: 'a' }, '')
  expect(Object.values(unsent.get()).map(({ text }) => text)).toEqual(['Hello'])
})

test('what is typed while a new chat gets its id goes along, and nothing is lost on the way', () => {
  keepUnsent({ articleId: 'a' }, 'Second')
  moveUnsent({ articleId: 'a' }, { articleId: 'a', chatId: '1' })
  expect(unsentIn({ chatId: '1' })).toBe('Second')
  expect(unsentIn({ articleId: 'a' })).toBe('')
  keepUnsent({}, 'First')
  moveUnsent({ chatId: '1' }, {})
  expect(unsentIn({})).toBe('First\n\nSecond')
  moveUnsent({}, {})
  expect(unsentIn({})).toBe('First\n\nSecond')
})

test('after a start, the assistant opens with the last question and its article', () => {
  keepUnsent({ chatId: '1' }, 'Older')
  vi.setSystemTime(1000)
  keepUnsent({ articleId: 'a' }, 'Who wrote')
  const kept = restart()
  // Someone may type before it was read.
  keepUnsent({ chatId: '1' }, 'Newer')
  addUnsent(kept)
  expect(unsentIn({ chatId: '1' })).toBe('Newer')
  keepUnsent({ chatId: '1' }, '')
  returnToUnsent()
  expect(chatPanel.get()).toEqual({ open: false, articleId: 'a' })
  openChat()
  expect(chatPanel.get()).toMatchObject({ open: true, articleId: 'a' })
  expect(unsentIn(chatPanel.get())).toBe('Who wrote')
  // Whoever asks for something else gets that.
  openChat({ articleId: 'b' })
  expect(chatPanel.get()).toMatchObject({ articleId: 'b' })
  // And without a question that waits, the button opens a new chat as always.
  openChat()
  expect(chatPanel.get().articleId).toBeUndefined()
})

test('a question about another article, or from days ago, does not come back by itself', () => {
  keepUnsent({ articleId: 'a' }, 'Who wrote this?')
  expect(lastUnsent({ articleId: 'b' })).toBeUndefined()
  expect(lastUnsent({ articleId: 'a' })).toEqual({ articleId: 'a' })
  expect(lastUnsent({}, day + 1)).toBeUndefined()
  expect(unsentIn({ articleId: 'a' })).toBe('Who wrote this?')
})
