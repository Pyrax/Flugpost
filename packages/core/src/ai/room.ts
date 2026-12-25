import { UserError } from '../context.ts'
import type { Model } from './connections.ts'

/** Of the models that refused a question as too long: into how many parts the usual amount goes since then. */
const narrow = new Map<string, number>()
const most = 8
/** The same model may take less with the account of another person on this server. */
const keyOf = ({ connection, model }: Model) => `${connection.id} ${model}`

/**
 * Models differ in how much they can read at once, and no service says it before. What most of them can read is divided
 * by this. On the own computer or phone, every page takes memory and time, and some programs leave out what is too long
 * without a word.
 */
export const dividerFor = (target: Model): number =>
  narrow.get(keyOf(target)) ?? (['device', 'local'].includes(target.provider.privacy) ? 4 : 1)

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

/**
 * Whether a model refused a question as too long and can get a shorter one. `lengthWith` tells how long it would be with
 * another divider. What stays as long as it was, such as a short article, would only be refused once more.
 */
export function wantsLess(
  target: Model,
  error: unknown,
  length: number,
  lengthWith: (divider: number) => number,
): boolean {
  if (!(error instanceof UserError) || !tooLong.test(error.message)) return false
  for (let divider = dividerFor(target) * 2; divider <= most; divider *= 2) {
    if (lengthWith(divider) >= length) continue
    narrow.set(keyOf(target), divider)
    return true
  }
  return false
}
