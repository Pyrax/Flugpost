import { expect, test, vi } from 'vitest'
import { queries } from '../src/data.ts'
import { networkLine, offlineLine } from '../src/lists.ts'
import { onWifi, setConnection, waitsForWifi, whenPictures } from '../src/pictures.ts'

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
  // The check itself does not know of that choice. But when a website has answered, the network is there.
  expect(networkLine({ trouble: 'This device is offline.' })).toBe(offlineLine())
  expect(networkLine({ trouble: null })).toBeNull()
  now(false, 'none')
  expect(offlineLine()).toContain('as soon as it is back online')
  vi.unstubAllGlobals()
})

test('joining a Wi-Fi counts once, and not each time when it becomes faster or slower', () => {
  const network = Object.assign(new EventTarget(), { type: 'wifi' })
  setConnection(network)
  let joined = 0
  onWifi(() => joined++)
  const change = (type: string) => {
    network.type = type
    network.dispatchEvent(new Event('change'))
    return joined
  }
  expect(['wifi', 'wifi', 'cellular', 'wifi', 'wifi', 'none', 'wifi'].map(change)).toEqual([
    0, 0, 0, 1, 1, 1, 2,
  ])
})
