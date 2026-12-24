import type { Client, EngineEvent, Topic } from '@flugpost/core'
import { afterEach, beforeEach, expect, test, vi } from 'vitest'
import { followChanges } from '../src/pace.ts'

beforeEach(() => {
  vi.useFakeTimers()
})
afterEach(() => {
  vi.useRealTimers()
})

function setUp() {
  let tell = (_: EngineEvent) => {}
  const reloads: Topic[][] = []
  const client = {
    subscribe(listener: typeof tell) {
      tell = listener
      return () => {}
    },
  } as Client
  followChanges(client, (topics) => reloads.push([...topics]))
  return { reloads, tell: (event: EngineEvent) => tell(event) }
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
