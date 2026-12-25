import { afterEach, expect, it, vi } from 'vitest'
import { clockAt, clockFrom, number } from '../src/language.ts'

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

it('reads a time of day however someone types it', () => {
  const typed = [
    '1130P',
    '11:30 PM',
    '11:30\u202fp.m.',
    '23.30',
    '23 30',
    '2330',
    '12:05 am',
    '815',
    '8',
    '12p',
  ]
  expect(typed.map(clockFrom)).toEqual([
    ...Array(6).fill('23:30'),
    ...['00:05', '08:15', '08:00', '12:00'],
  ])
  expect(['', 'soon', '24:00', '9:75', '11:3'].map(clockFrom)).toEqual(Array(5).fill(undefined))
})
