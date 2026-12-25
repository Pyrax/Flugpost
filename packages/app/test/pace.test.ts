import type { Client, EngineEvent, Topic } from '@flugpost/core'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { followChanges } from '../src/pace.ts'

beforeEach(() => {
  vi.useFakeTimers()
  vi.stubGlobal(
    'document',
    Object.assign(new EventTarget(), { hidden: false, documentElement: { dataset: {} } }),
  )
})
afterEach(() => {
  vi.useRealTimers()
  vi.unstubAllGlobals()
})

function setUp() {
  let tell = (_: EngineEvent) => {}
  const reloads: Topic[][] = []
  const tellNotices = vi.fn()
  const client = {
    subscribe(listener: typeof tell) {
      tell = listener
      return () => {}
    },
  } as Client
  followChanges(client, (topics) => reloads.push([...topics]), tellNotices)
  return { reloads, tellNotices, tell: (event: EngineEvent) => tell(event) }
}

test('a screen follows what a person did at once, and a long import with growing pauses', async () => {
  const { reloads, tell } = setUp()
  const arrive = () => tell({ type: 'changed', topics: ['articles', 'feeds'] })
  // Two hundred feeds in twenty seconds.
  for (let feed = 0; feed < 200; feed++) {
    arrive()
    await vi.advanceTimersByTimeAsync(100)
  }
  expect(reloads.length).toBeGreaterThanOrEqual(4)
  expect(reloads.length).toBeLessThanOrEqual(6)

  const before = reloads.length
  tell({ type: 'changed', topics: ['settings'], userId: 'local' })
  await vi.advanceTimersByTimeAsync(150)
  expect(reloads.length).toBe(before + 1)

  arrive()
  tell({ type: 'refresh', done: 200, total: 200, userId: 'local' })
  expect(reloads.length).toBe(before + 2)
  await vi.advanceTimersByTimeAsync(20_000)
  expect(reloads.length).toBe(before + 2)

  // Later, a single feed shows soon again.
  arrive()
  await vi.advanceTimersByTimeAsync(150)
  expect(reloads.length).toBe(before + 3)
})

test('a hidden window follows every ten minutes, and at once when someone comes back', async () => {
  const { reloads, tell } = setUp()
  const show = (isShown: boolean) => {
    Object.assign(document, { hidden: !isShown })
    document.dispatchEvent(new Event('visibilitychange'))
  }
  show(false)
  // A server finds something new every minute, and tells it feed by feed.
  const wait = async (minutes: number) => {
    for (let minute = 0; minute < minutes; minute++) {
      tell({ type: 'changed', topics: ['articles', 'feeds'] })
      tell({ type: 'refresh', done: 20, total: 20, userId: 'local' })
      await vi.advanceTimersByTimeAsync(60_000)
    }
  }
  await wait(60)
  expect(reloads.length).toBeGreaterThanOrEqual(5)
  expect(reloads.length).toBeLessThanOrEqual(7)

  await wait(2)
  const before = reloads.length
  tell({ type: 'changed', topics: ['settings'], userId: 'local' })
  show(true)
  expect(reloads.slice(before)).toEqual([expect.arrayContaining(['articles', 'settings'])])
  show(false)
  show(true)
  await vi.advanceTimersByTimeAsync(20 * 60_000)
  expect(reloads.length).toBe(before + 1)
  await wait(1)
  expect(reloads.length).toBe(before + 2)
})

test('a hidden window hears of alerts at once, and all that come in a second together', async () => {
  const { reloads, tellNotices, tell } = setUp()
  const arrive = () => tell({ type: 'changed', topics: ['articles', 'feeds', 'notices'] })
  arrive()
  await vi.advanceTimersByTimeAsync(150)
  expect(tellNotices).not.toHaveBeenCalled()
  Object.assign(document, { hidden: true })
  await vi.advanceTimersByTimeAsync(60_000)
  const before = reloads.length
  for (let feed = 0; feed < 5; feed++) arrive()
  await vi.advanceTimersByTimeAsync(1000)
  expect(tellNotices).toHaveBeenCalledOnce()
  arrive()
  await vi.advanceTimersByTimeAsync(1000)
  expect(tellNotices).toHaveBeenCalledTimes(2)
  tell({ type: 'changed', topics: ['articles', 'feeds'] })
  await vi.advanceTimersByTimeAsync(60_000)
  expect(tellNotices).toHaveBeenCalledTimes(2)
  // The rest waits, and then has the alerts with it.
  expect(reloads.length).toBe(before)
  await vi.advanceTimersByTimeAsync(10 * 60_000)
  expect(reloads.slice(before)).toEqual([['articles', 'feeds', 'notices']])
})

test('a hidden app on a phone waits until someone comes back', async () => {
  const { reloads, tellNotices, tell } = setUp()
  tell({ type: 'changed', topics: ['articles'] })
  Object.assign(document, { hidden: true, documentElement: { dataset: { shell: 'iphone' } } })
  await vi.advanceTimersByTimeAsync(20 * 60_000)
  tell({ type: 'changed', topics: ['settings', 'notices'], userId: 'local' })
  await vi.advanceTimersByTimeAsync(20 * 60_000)
  expect(reloads).toEqual([])
  expect(tellNotices).not.toHaveBeenCalled()
  Object.assign(document, { hidden: false })
  document.dispatchEvent(new Event('visibilitychange'))
  expect(reloads).toEqual([['articles', 'settings', 'notices']])
})
