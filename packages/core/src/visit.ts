export const visitKey = 'device:visit'

/** Whoever comes back after this long begins a new visit. */
export const visitGap = 30 * 60_000

export interface Visit {
  /** End of the visit before this one. Articles after it are new. The first visit has none before it. */
  since?: number
  last: number
}

/** After a break, the last visit is the one before the break, also before this one was recorded. */
export const sinceOf = ({ since, last }: Visit, now: number) =>
  now - last > visitGap ? last : since
