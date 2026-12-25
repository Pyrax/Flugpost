import { afterEach, expect, it, vi } from 'vitest'
import { clockAt, number } from '../src/language.ts'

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

it('writes a stored time of day the way it is written where someone lives', () => {
  vi.stubGlobal('navigator', { language: 'en-DE' })
  expect(clockAt('22:05')).toBe('22:05')
})
