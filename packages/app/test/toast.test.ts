import { afterEach, expect, it, vi } from 'vitest'
import { during, toasts } from '../src/toast.ts'

afterEach(() => vi.useRealTimers())

const texts = () => toasts.get().map(({ text }) => text)

it('says what is going on only when it takes a while, and until it is done', async () => {
  vi.useFakeTimers()
  const quick = during('Quick', Promise.resolve('done'))
  await expect(quick).resolves.toBe('done')
  await vi.advanceTimersByTimeAsync(1000)
  expect(texts()).toEqual([])

  const slow = Promise.withResolvers<string>()
  const result = during('Slow', slow.promise)
  await vi.advanceTimersByTimeAsync(300)
  expect(texts()).toEqual([])
  await vi.advanceTimersByTimeAsync(10_000)
  expect(texts()).toEqual(['Slow'])
  slow.reject(new Error('Broken'))
  await expect(result).rejects.toThrow('Broken')
  expect(texts()).toEqual([])
})
