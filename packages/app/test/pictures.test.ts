import { expect, test } from 'vitest'
import { whenPictures } from '../src/pictures.ts'

test('pictures in articles wait for Wi-Fi, and load where nobody knows the network', () => {
  const on = (...types: (string | undefined)[]) =>
    types.map((type) => whenPictures('wifi', { type }))
  expect(new Set(on('wifi', 'ethernet', 'unknown', undefined))).toEqual(new Set(['now']))
  expect(new Set(on('cellular', 'bluetooth', 'none', 'other'))).toEqual(new Set(['later']))
  expect(whenPictures('wifi')).toBe('now')

  expect(whenPictures('always', { type: 'cellular' })).toBe('now')
  expect(whenPictures('never', { type: 'wifi' })).toBe('never')
})
