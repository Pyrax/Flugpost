import { afterEach, expect, it, vi } from 'vitest'
import { clock, clockAt, forgetTimes, number } from '../src/language.ts'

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

it('tells the time of the place where the device is after a journey', () => {
  vi.stubGlobal('navigator', { language: 'en-DE' })
  const time = Date.UTC(2026, 11, 24, 20, 52)
  vi.stubEnv('TZ', 'Europe/Berlin')
  forgetTimes()
  expect(clock(time)).toBe('21:52')
  vi.stubEnv('TZ', 'America/New_York')
  forgetTimes()
  expect(clock(time)).toBe('15:52')
  vi.unstubAllEnvs()
  forgetTimes()
})
