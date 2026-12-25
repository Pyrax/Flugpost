import { storageTrouble } from './db.ts'
import { fieldsOf } from './fields.ts'

/** Why nothing new can be kept at the moment, or that a part of what is here cannot be read any more. */
export interface Stop {
  kind: 'full' | 'limit' | 'damaged'
  /** When it goes on by itself. */
  until?: number
}

const day = 86_400_000

/** Cloudflare begins to count anew at midnight UTC. */
const untilTomorrow = (now: number): Stop => ({
  kind: 'limit',
  until: (Math.floor(now / day) + 1) * day,
})

export function stopOf(error: unknown, now: number): Stop | undefined {
  const kind = storageTrouble(error)
  if (kind === 'limit') return untilTomorrow(now)
  return kind === 'full' || kind === 'damaged' ? { kind } : undefined
}

/**
 * Why a server gives no answer, when it is for one of these reasons, see stopped.ts in apps/server. After the last request
 * of a day, Cloudflare does not even ask our program and answers with a page of its own, which has the number 1027.
 */
export function stopIn(answer: string, now: number): Stop | undefined {
  try {
    const { kind, until } = fieldsOf(fieldsOf(JSON.parse(answer)).stopped)
    if (kind === 'limit') return typeof until === 'number' ? { kind, until } : untilTomorrow(now)
    return kind === 'full' || kind === 'damaged' ? { kind } : undefined
  } catch {
    const text = answer.replace(/<[^>]*>/g, ' ')
    const isLimit = /\berror( code:)?\s+1027\b|owner has reached their plan limits/i.test(text)
    return isLimit ? untilTomorrow(now) : undefined
  }
}
