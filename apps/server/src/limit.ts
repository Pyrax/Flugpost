/** Counts failures for each key. After a number of them in a span of time, the key has to wait. */
export function createLimit(tries: number, span: number, now: () => number) {
  const seen = new Map<string, { count: number; until: number }>()
  const current = (key: string) => {
    const entry = seen.get(key)
    return entry && entry.until >= now() ? entry : undefined
  }
  return {
    isBlocked: (key: string) => (current(key)?.count ?? 0) >= tries,
    fail(key: string) {
      const time = now()
      if (seen.size > 5000) for (const [old, { until }] of seen) if (until < time) seen.delete(old)
      const entry = current(key)
      if (entry) entry.count++
      else seen.set(key, { count: 1, until: time + span })
    },
  }
}
