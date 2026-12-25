import { UserError } from '../context.ts'
import type { Model } from './connections.ts'
import { nameOf } from './usage.ts'

/** Of the models that refused a question as too long: into how many parts the usual amount goes since then. */
const narrow = new Map<string, number>()
const most = 8

/**
 * Models differ in how much they can read at once, and no service says it before. What most of them can read is divided
 * by this. On the own computer or phone, every page takes memory and time, and some programs leave out what is too long
 * without a word.
 */
export const dividerFor = (target: Model): number =>
  ['device', 'local'].includes(target.provider.privacy) ? 4 : (narrow.get(nameOf(target)) ?? 1)

/** Every service has its own words for it. */
const tooLong = new RegExp(
  [
    /context.{0,12}(length|window|size|limit)|(prompt|input|request) (is )?too (long|large)/,
    /too large for (this )?model|maximum prompt length|maximum number of tokens/,
    /exceed\w*.{0,30}(token limit|max(imum)? length)/,
  ]
    .map(({ source }) => source)
    .join('|'),
  'i',
)

/** Whether a model refused a question as too long and may take a shorter one. From then on, it gets half as much. */
export function wantsLess(target: Model, error: unknown): boolean {
  const divider = dividerFor(target)
  if (divider >= most || !(error instanceof UserError) || !tooLong.test(error.message)) return false
  narrow.set(nameOf(target), divider * 2)
  return true
}
