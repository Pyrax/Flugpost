import { expect, test } from 'vitest'
import { isOtherText, isOtherTitle } from '../src/content/edits.ts'
import { parseContent } from '../src/content/nodes.ts'

const isEdit = (before: string, after: string) =>
  isOtherText(parseContent(before), parseContent(after))

test.each([
  ['The harbour is closed 2 hours ago', 'The harbour is closed 3 hours ago', false],
  ['24. Dezember: Der Hafen ist zu', '25. Dezember: Der Hafen ist zu', false],
  ['港は閉鎖されています 2時間前', '港は閉鎖されています 5時間前', false],
  ['Storm: 12 injured', 'Storm: 15 injured', true],
  ['Strike ends on Monday', 'Strike ends on Friday', true],
])('a time beside a title is no part of it: %s', (before, after, expected) => {
  expect(isOtherTitle(before, after)).toBe(expected)
})

const lines = (count: number, last = '') =>
  `<p>${Array.from({ length: count / 5 }, (_, index) => `Line ${index} is about ships.`).join(' ')}</p>${last}`

test.each([
  ['a counter in a text', '<p>A ship.</p><p>3 comments</p>', '<p>A ship.</p><p>4 comments</p>', 0],
  ['only the beginning', lines(300), lines(50), 0],
  ['a beginning that says so', lines(150), lines(100).replace('</p>', '…</p>'), 0],
  // A correction may take a short article below the length of a teaser.
  ['a sentence taken back', lines(120, '<p>The mayor was arrested.</p>'), lines(115), 1],
  // Without spaces, a number and the words around it look like one word.
  [
    'a number in Japanese',
    '<p>東京都内で新たに3人の感染が確認された。</p>',
    '<p>東京都内で新たに30人が死亡した。</p>',
    1,
  ],
  [
    'a new line about an update',
    '<li>One</li>',
    '<li>One</li><li>Updated the German translation</li>',
    1,
  ],
  ['a line that says when', '<p>One.</p>', '<p>One.</p><p>Updated: 24 December, 10:14</p>', 0],
])('%s', (_, before, after, expected) => {
  expect(isEdit(before, after)).toBe(expected === 1)
})
