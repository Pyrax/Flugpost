import { afterEach, expect, it, vi } from 'vitest'
import { during, settle, toast, toasts, undoLast } from '../src/toast.ts'

afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

const texts = () =>
  toasts
    .get()
    .filter(({ isLeaving }) => !isLeaving)
    .map(({ text }) => text)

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

it('takes back the last change also after its message has left, but only once and not much later', async () => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { hidden: false })
  const undo = vi.fn()
  toast('23 marked as read', { undo })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(texts()).toEqual([])
  expect(undoLast()).toBe(true)
  expect(undoLast()).toBe(false)
  expect(undo).toHaveBeenCalledTimes(1)

  toast('One more', { undo })
  await vi.advanceTimersByTimeAsync(6 * 60_000)
  expect(undoLast()).toBe(false)
  expect(undo).toHaveBeenCalledTimes(1)
})

it('drops the message about a command that failed as soon as it works', () => {
  vi.useFakeTimers()
  vi.stubGlobal('document', { hidden: false })
  toast('Wrong password', { tone: 'error', of: 'sync.connect' })
  toast('No connection', { tone: 'error', of: 'feeds.add' })
  settle('sync.connect')
  expect(texts()).toEqual(['No connection'])
})
