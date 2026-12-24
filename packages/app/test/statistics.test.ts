import { expect, test } from 'vitest'
import { halfOf } from '../src/statistics.ts'

test('says when a few feeds send half of everything', () => {
  expect(halfOf([60, 10, 10, 10, 10])).toBe('More than half came from one of 5 feeds.')
  expect(halfOf([40, 30, 10, 10, 10, 10, 10])).toBe('More than half came from 2 of 7 feeds.')
  // Nothing to learn from feeds that send about the same, from two feeds, or from the first days.
  expect(halfOf([20, 20, 20, 20, 20])).toBe('')
  expect(halfOf([90, 10])).toBe('')
  expect(halfOf([20, 1, 1, 1, 1])).toBe('')
  expect(halfOf([])).toBe('')
})
