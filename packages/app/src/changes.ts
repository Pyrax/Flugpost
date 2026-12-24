import { type Change, countWords, diffWords } from '@flugpost/core'
import { number, t } from './language.ts'

const hasSpaces = (text: string) => !/[\u3040-\u30ff\u3400-\u9fff\u0e00-\u0e7f]/.test(text)

/** 420 to 130 words, 69% shorter. */
export function lengthChange(before: string, after: string): string {
  const [a, b] = [countWords(before), countWords(after)]
  const words = t('{a} to {b} words', { a: number(a), b: number(b) })
  // Between languages with and without spaces, a percentage says nothing about the length.
  if (a === 0 || a === b || hasSpaces(before) !== hasSpaces(after)) return words
  const percent = Math.round((Math.abs(b - a) / a) * 100)
  return `${words}, ${t(b < a ? '{n}% shorter' : '{n}% longer', { n: number(percent) })}`
}

/** The words that differ, and how much of the new text was already in the old one. A translation keeps almost nothing. */
export function compare(before: string, after: string): { changes: Change[]; kept: number } {
  const changes = diffWords(before, after)
  const same = changes.reduce(
    (sum, { type, text }) => (type === 'same' ? sum + text.trim().length : sum),
    0,
  )
  return { changes, kept: same / (after.length || 1) }
}
