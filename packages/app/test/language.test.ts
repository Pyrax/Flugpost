import { afterEach, expect, it, vi } from 'vitest'
import { number } from '../src/language.ts'

afterEach(() => vi.unstubAllGlobals())

it('writes numbers and dates like the region of the person', () => {
  vi.stubGlobal('navigator', { language: 'de-DE' })
  expect(number(1000)).toBe('1.000')
  vi.stubGlobal('navigator', { language: 'en-US' })
  expect(number(1000)).toBe('1,000')
  vi.stubGlobal('flugpostRegion', 'DE')
  expect(number(1000)).toBe('1.000')
})

it('works on a computer without a language', () => {
  vi.stubGlobal('navigator', { language: 'C' })
  expect(number(1000)).toBe('1,000')
})
