import { expect, test } from 'vitest'
import { scheduleLine } from '../src/summaries.ts'

const digests = {
  daily: true,
  weekly: false,
  monthly: false,
  at: '07:00',
  topics: [],
  notify: true,
  home: true,
}
// A Thursday.
const at = (hours: number) => new Date(2026, 11, 24, hours).getTime()

test('says when the next summary comes', () => {
  expect(scheduleLine(digests, 'every', at(5))).toBe('The next one comes today at 07:00.')
  expect(scheduleLine(digests, 'every', at(9))).toBe('The next one comes tomorrow at 07:00.')
  expect(scheduleLine({ ...digests, daily: false }, 'every', at(9))).toBe('None write themselves.')
})

test('looks only at the kind that is shown', () => {
  expect(scheduleLine(digests, 'week', at(9))).toBe('Weekly ones are off.')
  const weekly = scheduleLine({ ...digests, weekly: true }, 'week', at(9))
  expect(weekly).toContain('Monday')
  expect(scheduleLine({ ...digests, monthly: true }, 'month', at(9))).toContain('January 1')
  expect(scheduleLine({ ...digests, topics: ['Linux'] }, 'topic', at(9))).toContain('tomorrow')
})
