import { expect, test, vi } from 'vitest'
import { factsOf, scheduleLine, sourcesOf, toShare } from '../src/summaries.ts'

vi.stubGlobal('navigator', { language: 'en-US' })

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
  expect(scheduleLine(digests, 'every', at(5))).toBe('The next one comes today at 07:00 AM.')
  expect(scheduleLine(digests, 'every', at(9))).toBe('The next one comes tomorrow at 07:00 AM.')
  expect(scheduleLine({ ...digests, daily: false }, 'every', at(9))).toBe(
    'None come by themselves.',
  )
})

test('does not promise a second one for the same day', () => {
  const later = { ...digests, at: '20:00' }
  expect(scheduleLine(later, 'every', at(9))).toBe('The next one comes today at 08:00 PM.')
  const written = ['day-2026-12-24']
  expect(scheduleLine(later, 'every', at(9), written)).toContain('tomorrow')
  const withTopic = { ...later, topics: ['Linux'] }
  expect(scheduleLine(withTopic, 'every', at(9), written)).toContain('today')
  expect(scheduleLine(withTopic, 'day', at(9), written)).toContain('tomorrow')
})

test('looks only at the kind that is shown', () => {
  expect(scheduleLine(digests, 'week', at(9))).toBe('Weekly ones are off.')
  const weekly = scheduleLine({ ...digests, weekly: true }, 'week', at(9))
  expect(weekly).toContain('Monday')
  expect(scheduleLine({ ...digests, monthly: true }, 'month', at(9))).toContain('January 1')
  expect(scheduleLine({ ...digests, topics: ['Linux'] }, 'topic', at(9))).toContain('tomorrow')
})

const source = (id: string) => ({ id, title: id, outlet: 'Alpha', url: null })
const summary = {
  id: '1',
  kind: 'topic' as const,
  topic: 'Trains',
  title: 'Trains',
  content: 'They return [3].\n\n## Prices\n\n- **Beds** cost more [3][1], and flights less [1, 3].',
  sources: ['a', 'b', 'c'].map(source),
  model: 'small',
  prompt: '',
  articles: 3,
  startsAt: at(0),
  endsAt: at(9),
  createdAt: at(9),
}

test('names a topic only in the title', () => {
  expect(factsOf(summary)[0]).toBe('Topic')
})

test('names the year of a summary from long ago', () => {
  vi.setSystemTime(at(9))
  const day = { ...summary, kind: 'day' as const, topic: null, title: 'Thursday, 24 December' }
  expect(factsOf(day)).toEqual(['Day', '09:00 AM', '3 articles'])
  vi.setSystemTime(new Date(2027, 0, 2))
  expect(factsOf(day)).toHaveLength(3)
  vi.setSystemTime(new Date(2027, 5, 2))
  expect(factsOf(day)[1]).toBe('Dec 24, 2026')
  expect(factsOf({ ...day, kind: 'week', startsAt: at(-7 * 24) })[1]).toBe(
    'Dec 17, 2026 to Dec 24, 2026',
  )
  vi.useRealTimers()
})

test('tells the sources of the text from what was only read', () => {
  const { named, others } = sourcesOf(summary)
  expect([named, others].map((list) => list.map(({ id }) => id))).toEqual([['a', 'c'], ['b']])
})

test('sends a summary to others as plain words', () => {
  expect(toShare(summary)).toEqual({
    title: 'Trains',
    text: 'They return.\n\nPrices\n\n- Beds cost more, and flights less.',
  })
  // The app shows none of these, so nobody passes them on without knowing.
  const content =
    'Beds **cost** more [1]. ![](https://b.example/i.png) [Here](https://b.example/?me) https://b.example/?me'
  expect(toShare({ title: 'Trains', content }).text).toBe(
    'Beds cost more. Here https:/\u200b/b.\u200bexample/?me',
  )
})
