import { expect, test } from 'vitest'
import { splitTerms, usualNameOf } from '../src/rules.ts'

test.each([
  ['CVE, zero day', ['CVE', 'zero day']],
  ['foo, /a{1,2}b/, bar', ['foo', '/a{1,2}b/', 'bar']],
  ['/https?:\\/\\/evil/i, foo', ['/https?:\\/\\/evil/i', 'foo']],
  ['/r/linux, and/or', ['/r/linux', 'and/or']],
])('%j has the words %j', (text, terms) => {
  expect(splitTerms(text)).toEqual(terms)
})

test('names a rule after its words or its feeds, as long as nobody gives it a name', () => {
  const places = ['Tech', 'Hafenpost'].map((name) => ({ id: name[0] ?? '', name, isFolder: false }))
  expect(usualNameOf(['CVE', 'zero day'], places, ['H'])).toBe('CVE, zero day')
  expect(usualNameOf([], places, ['H', 'T'])).toBe('Tech, Hafenpost')
  // The engine takes no longer one.
  expect(usualNameOf(['night train '.repeat(9)], places, []).length).toBeLessThanOrEqual(80)
})
