/** Allows a number of tries in a span of time for each key. */
export function createLimit(tries: number, span: number, now: () => number) {
  const seen = new Map<string, { count: number; until: number }>()
  return (key: string): boolean => {
    const time = now()
    if (seen.size > 5000) for (const [old, { until }] of seen) if (until < time) seen.delete(old)
    const entry = seen.get(key)
    if (!entry || entry.until < time) {
      seen.set(key, { count: 1, until: time + span })
      return true
    }
    entry.count++
    return entry.count <= tries
  }
}
