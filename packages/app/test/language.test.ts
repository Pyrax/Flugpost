import { expect, test, vi } from 'vitest'
import { clockAt } from '../src/language.ts'

test('writes a stored time of day the way it is written where someone lives', () => {
  vi.stubGlobal('navigator', { language: 'en-DE' })
  expect(clockAt('22:05')).toBe('22:05')
  vi.unstubAllGlobals()
})
