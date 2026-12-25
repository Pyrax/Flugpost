import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { busy, giveTurn, rounds, stuck } from '../src/turns.ts'

beforeEach(() => vi.useFakeTimers())
afterEach(() => vi.useRealTimers())

const turn = (id: string) => ({ id, place: 'panel' as const })
const never = () => new Promise<void>(() => {})

it('gives plugins something to do one after the other', async () => {
  const done: string[] = []
  const work = (id: string, seconds: number) =>
    giveTurn(turn(id), async () => {
      await new Promise((end) => setTimeout(end, seconds * 1000))
      done.push(id)
    })
  work('trends', 8)
  giveTurn(turn('broken'), () => Promise.reject(new Error('It is gone')))
  work('units', 1)
  await vi.advanceTimersByTimeAsync(5000)
  expect([busy.get()?.id, done]).toEqual(['trends', []])
  await vi.advanceTimersByTimeAsync(20_000)
  expect([busy.get(), done, stuck.get(), rounds.get()]).toEqual([
    null,
    ['trends', 'units'],
    null,
    0,
  ])
})

it('says whose code does not end, and goes on with the others', async () => {
  const next = vi.fn(async () => {})
  giveTurn(turn('endless'), never)
  giveTurn(turn('units'), next)
  await vi.advanceTimersByTimeAsync(9000)
  expect([stuck.get(), next.mock.calls.length]).toEqual([null, 0])
  await vi.advanceTimersByTimeAsync(3000)
  expect([stuck.get(), rounds.get(), next.mock.calls.length]).toEqual([turn('endless'), 1, 1])
  expect(busy.get()).toBeNull()
})
