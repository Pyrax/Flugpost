import { expect, test } from 'vitest'
import { swipeHints } from '../src/swipes.ts'

test('says what a finger does with an article, and leaves out a side that does nothing', () => {
  expect(swipeHints({ right: 'read', left: 'bookmark' })).toEqual([
    'Swipe right to mark as read',
    'Swipe left to bookmark',
    'Hold an article for more',
  ])
  expect(swipeHints({ right: 'nothing', left: 'site' })).toEqual([
    'Swipe left to open the website',
    'Hold an article for more',
  ])
})
