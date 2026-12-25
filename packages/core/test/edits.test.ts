import { expect, test } from 'vitest'
import { isOtherText, isOtherTitle } from '../src/content/edits.ts'
import { parseContent } from '../src/content/nodes.ts'

const isEdit = (before: string, after: string) =>
  isOtherText(parseContent(before), parseContent(after))

test.each([
  ['The harbour is closed 2 hours ago', 'The harbour is closed 3 hours ago', false],
  ['24. Dezember: Der Hafen ist zu', '25. Dezember: Der Hafen ist zu', false],
  ['港は閉鎖されています 2時間前', '港は閉鎖されています 5時間前', false],
  ['Hafen gesperrt vor 3 Std.', 'Hafen gesperrt vor 2 Tagen', false],
  ['Le port est fermé il y a 3 jours', 'Le port est fermé il y a 4 jours', false],
  ['Harbour closed just now', 'Harbour closed 5m ago', false],
  ['The strike lasts 3 days', 'The strike lasts 5 days', true],
  ['A start-up raises $5m', 'A start-up raises $8m', true],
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
  // Words such as "in" and "the" also stand in "in the last hour".
  ['a short heading', '<h2>Explosion in Berlin</h2>', '<h2>Fehlalarm in Berlin</h2>', 1],
  [
    'a number in a short sentence',
    '<p>12 people were injured in the storm.</p>',
    '<p>45 people were injured in the storm.</p>',
    1,
  ],
  [
    'a cell beside one with a number',
    '<table><tr><td>Anna Schmidt wins the race</td><td>2021</td></tr></table>',
    '<table><tr><td>Anna Schmidt wins the cup</td><td>2021</td></tr></table>',
    1,
  ],
  ['a line that says when', '<p>One.</p>', '<p>One.</p><p>Updated: 24 December, 10:14</p>', 0],
])('%s', (_, before, after, expected) => {
  expect(isEdit(before, after)).toBe(expected === 1)
})

const isFigure = (line: string, now: string, tag = 'p') =>
  isEdit(`<p>A ship.</p><${tag}>${line}</${tag}>`, `<p>A ship.</p><${tag}>${now}</${tag}>`)

test.each([
  ['150 dead', '5 dead'],
  ['Magnitude: 6.4', 'Magnitude: 5.4'],
  ['3 people were killed', '4 people were killed'],
  ['Yes: 312 votes', 'Yes: 298 votes'],
  ['Analysts expected 1.1 percent.', 'Analysts expected 2.1 percent.'],
  ['死者150人', '死者5人'],
  ['Total: 150 dead', 'Total: 5 dead'],
  ['12 hits by missiles', '3 hits by missiles'],
  ['Rating: 8/10', 'Rating: 3/10'],
])('other figures in a short line are an edit: %s', (before, after) => {
  expect(isFigure(before, after)).toBe(true)
})

test.each([
  ['5 min read', '6 min read'],
  ['Lesezeit: 3 Minuten', 'Lesezeit: 4 Minuten'],
  ['Points: 57', 'Points: 63'],
  ['4.5/5 - (23 votes)', '4.4/5 - (25 votes)'],
  ['[Total: 23 Average: 4.5]', '[Total: 24 Average: 4.6]'],
  ['Average rating 4.6 / 5. Vote count: 23', 'Average rating 4.5 / 5. Vote count: 24'],
  ['(12 votes, average: 4.50 out of 5)', '(13 votes, average: 4.38 out of 5)'],
  ['Visited 12 times, 1 visit(s) today', 'Visited 14 times, 3 visit(s) today'],
  ['Hits: 120', 'Hits: 121'],
  ['4,5 (120 Bewertungen)', '4,6 (121 Bewertungen)'],
  ['Просмотров: 120', 'Просмотров: 121'],
  ['댓글 12', '댓글 13'],
  ['Par Ada Lovelace, le 24 décembre 2026 à 10h14', 'Par Ada Lovelace, le 25 décembre 2026 à 9h30'],
  ['Di Ada Lovelace, ore 10.14', 'Di Ada Lovelace, ore 9.30'],
  ['1.2k views, 14 likes', '1.3k views, 15 likes'],
  ['12 Kommentare', '340 Kommentare'],
  ['3件のコメント', '5件のコメント'],
  ['💬 12', '💬 13'],
  ['Stand: 24.12.2026, 10:14 Uhr', 'Stand: 25.12.2026, 9:07 Uhr'],
  ['Rome, 2026-12-24 9.30 am', 'Rome, 2026-12-25 11 pm'],
  ['By Ada Lovelace, 24 December 2026', 'By Ada Lovelace, 25 December 2026'],
  ['© 2026 Alpha', '© 2027 Alpha'],
])('a date or a counter in a short line is no edit: %s', (before, after) => {
  expect(isFigure(before, after)).toBe(false)
})

test('the numbers of a table are what it is about', () => {
  const row = (...cells: string[]) => `<tr>${cells.map((cell) => `<td>${cell}</td>`).join('')}</tr>`
  const isOther = (before: string, after: string) => isFigure(before, after, 'table')
  expect(isOther(row('Bern', '150', '300'), row('Bern', '5', '10'))).toBe(true)
  expect(isOther(row('<p>2024</p>', '<p>12</p>'), row('<p>2024</p>', '<p>14</p>'))).toBe(true)
  const [team, other] = ['<a href="/a">Bayern München</a>', '<a href="/b">Werder Bremen</a>']
  expect(isOther(row(team, '45'), row(team, '48'))).toBe(true)
  expect(isOther(row(team, ''), row(other, ''))).toBe(false)
  expect(isOther(row('4 comments', '2 hours ago'), row('9 comments', 'just now'))).toBe(false)
})
