import { expect, test } from 'vitest'
import { splitTerms } from '../src/rules.ts'

test.each([
  ['CVE, zero day', ['CVE', 'zero day']],
  ['foo, /a{1,2}b/, bar', ['foo', '/a{1,2}b/', 'bar']],
  ['/https?:\\/\\/evil/i, foo', ['/https?:\\/\\/evil/i', 'foo']],
  ['/r/linux, and/or', ['/r/linux', 'and/or']],
])('%j has the words %j', (text, terms) => {
  expect(splitTerms(text)).toEqual(terms)
})
