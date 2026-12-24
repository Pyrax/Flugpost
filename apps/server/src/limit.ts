import { UserError } from '@flugpost/core'
import { bodyLimit } from 'hono/body-limit'

export const sizeLimit = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new UserError('This is too large.', 413)
    },
  })

/** Counts tries for each key. After a number of them in a span of time, the key has to wait. */
export function createLimit(tries: number, span: number, now: () => number) {
  const seen = new Map<string, { count: number; until: number }>()
  const current = (key: string) => {
    const entry = seen.get(key)
    return entry && entry.until >= now() ? entry : undefined
  }
  return {
    /** Counts before the answer is known, so that many tries at once do not slip through. */
    take(key: string): boolean {
      if ((current(key)?.count ?? 0) >= tries) return false
      const time = now()
      if (seen.size > 5000) for (const [old, { until }] of seen) if (until < time) seen.delete(old)
      const entry = current(key)
      if (entry) entry.count++
      else seen.set(key, { count: 1, until: time + span })
      return true
    },
    giveBack(key: string) {
      const entry = current(key)
      if (entry) entry.count--
    },
  }
}
