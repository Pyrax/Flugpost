import { fromMarkdown } from '@flugpost/core/content/markdown'
import { expect, test } from 'vitest'
import { settled } from '../src/writing.ts'

const answer = `## What **stands** out

A [flaw in [one] library](article:a1) is *already* used, says _Kernel Weekly_. Set \`max_size\` to 2 * 3 or snake_case.

1. **Night trains** return.
2. [Coffee](article:c3) costs ~~less~~ more.

| Outlet | Tone |
| --- | --- |
| Orbit Report | neutral |

\`\`\`js
const a = b ** c [0]
\`\`\`

The end.`

test('shows only what stays as it is while the answer goes on', () => {
  const plain = (text: string) => JSON.stringify(fromMarkdown(text)).replace(/(\\n|[\s\]"}])+$/, '')
  const all = plain(answer)
  let before = ''
  for (let length = 0; length <= answer.length; length++) {
    const shown = settled(answer.slice(0, length))
    expect(shown.startsWith(before)).toBe(true)
    expect(all.slice(0, plain(shown).length)).toBe(plain(shown))
    before = shown
  }
  expect(before).toBe(answer.replace(' end.', ''))
})

test.each([
  ['a word that is still grow', 'a word that is still'],
  ['Done.\n\n1. ', 'Done.'],
  ['One **bold and *more* of', 'One'],
  ['See [the arti', 'See'],
  ['See [the article](article:1', 'See'],
  ['Costs 5 * 3 euros ', 'Costs 5 * 3 euros'],
  ['Results:\n| a | b |\n| - | - |\n| 1 | 2 |\n', 'Results:'],
  // Without spaces, all but the last sign can be shown.
  ['今日は三つの', '今日は三つ'],
])('%j shows %j', (text, shown) => {
  expect(settled(text)).toBe(shown)
})

test('finds the last word at once behind an endless one, because it looks after every few signs', () => {
  const start = `Look: ${'：-'.repeat(20_000)} and`
  expect(settled(`${start} so`)).toBe(start)
})
