import { expect, test, vi } from 'vitest'
import { queries } from '../src/data.ts'
import { offlineLine } from '../src/lists.ts'
import { setConnection, waitsForWifi, whenPictures } from '../src/pictures.ts'

test('pictures in articles wait for Wi-Fi, and load where nobody knows the network', () => {
  const on = (...types: (string | undefined)[]) =>
    types.map((type) => whenPictures('wifi', { type }))
  expect(new Set(on('wifi', 'ethernet', 'unknown', undefined))).toEqual(new Set(['now']))
  expect(new Set(on('cellular', 'bluetooth', 'none', 'other'))).toEqual(new Set(['later']))
  expect(whenPictures('wifi')).toBe('now')

  expect(whenPictures('always', { type: 'cellular' })).toBe('now')
  expect(whenPictures('never', { type: 'wifi' })).toBe('never')
})

test('news wait for Wi-Fi only if someone wants that, and only where the network is known', () => {
  const now = (wifiOnly: boolean, type?: string) => {
    setConnection(Object.assign(new EventTarget(), { type }))
    queries.setQueryData(['settings.get', {}], { wifiOnly })
    return waitsForWifi()
  }
  expect([now(true, 'cellular'), now(true, 'none')]).toEqual([true, true])
  expect([now(true, 'wifi'), now(true), now(false, 'cellular')]).toEqual([false, false, false])

  vi.stubGlobal('navigator', { onLine: false })
  now(true, 'none')
  expect(offlineLine()).toContain('as soon as it is on Wi-Fi')
  now(false, 'none')
  expect(offlineLine()).toContain('as soon as it is back online')
  vi.unstubAllGlobals()
})
