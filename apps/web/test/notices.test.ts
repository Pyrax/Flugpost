import type { Notice } from '@flugpost/core'
import { expect, test } from 'vitest'
import { sortNotices } from '../src/app/notices.ts'

const alert = (id: string): Notice => ({
  id,
  kind: 'alert',
  title: id,
  body: '',
  articleId: id,
  summaryId: null,
  status: 'new',
  createdAt: 1,
})
const notifications = { enabled: true, quiet: false } as Parameters<
  typeof sortNotices
>[1]['notifications']
const settings = { notifications, timeZone: 'UTC' }

test('an alert that left the list for a moment is not told again', () => {
  const first = sortNotices([alert('a')], settings, new Set())
  expect(first.fresh).toHaveLength(1)
  const between = sortNotices([], settings, first.told)
  expect(sortNotices([alert('a'), alert('b')], settings, between.told).fresh).toEqual([alert('b')])
})

test('what is still in the list is not forgotten, however many alerts have come since', () => {
  let told: ReadonlySet<string> = new Set()
  for (let count = 0; count < 400; count++)
    told = sortNotices([alert(`${count}`), alert('a')], settings, told).told
  expect(told.size).toBe(300)
  expect(told).toContain('a')
})
