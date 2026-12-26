import { UserError } from '@flugpost/core'
import { bodyLimit } from 'hono/body-limit'

/** Refuses what is longer than a request can sensibly be. */
export const sizeLimit = (maxSize: number) =>
  bodyLimit({
    maxSize,
    onError: () => {
      throw new UserError('This is too large.', 413)
    },
  })

/** IPv4 addresses that are written as IPv6 ones begin like this, and only their end tells them apart. */
const ipv4Networks = ['0:0:0:0', '64:ff9b:0:0']

/**
 * What counts as one visitor. With IPv6, every home has a network of countless addresses, and whoever guesses passwords
 * could use another one each time. The first four of the eight groups name that network.
 */
export function visitorOf(address: string): string {
  if (!address.includes(':') || address.includes('.')) return address
  // Two colons stand for as many groups of zeros as are missing.
  const [head = [], tail = []] = address.split('::').map((part) => part.split(':').filter(Boolean))
  const gap = Array<string>(Math.max(0, 8 - head.length - tail.length)).fill('0')
  const network = [...head, ...gap, ...tail].slice(0, 4).join(':')
  return ipv4Networks.includes(network) ? address : network
}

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
