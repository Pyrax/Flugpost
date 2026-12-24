import { expect, test } from 'vitest'
import { matches, ruleSpec } from '../src/rules.ts'

const finds = (term: string, title: string) =>
  matches(ruleSpec.parse({ terms: [term] }), { title, text: '', tags: [], feedId: 'one' })

test.each([
  ['night train', 'Night trains return'],
  ['temples', 'A temple in Kyoto'],
  ['library', 'Flaw in popular libraries'],
  ['vulnerabilities', 'A vulnerability in Linux'],
  ['virus', 'New viruses'],
  ['Kirche', 'Zwei alte Kirchen'],
  ['CVE', 'Three CVEs this week'],
  ['C++', 'Better C++ in 2026'],
  ['大雪', '東京で大雪、交通に影響'],
  ['AI', '生成AIの時代'],
  ['ニュース', 'NHKニュース7'],
])('%j finds %j', (term, title) => expect(finds(term, title)).toBe(true))

test.each([
  ['train', 'A new training'],
  ['AI', 'He said nothing'],
  ['news', 'A new phone'],
  ['AI', 'OpenAIの時代'],
  ['/trains/', 'One train'],
])('%j does not find %j', (term, title) => expect(finds(term, title)).toBe(false))
