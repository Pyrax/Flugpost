/**
 * A feed that was set aside counts as removed wherever feeds are visited or listed, and `aside` remembers that it can
 * come back. Between devices it travels as one of the options of the feed, see snapshot.ts.
 */
export const asideChanges = {
  true: 'aside = 1, aside_changed_at = ?',
  // Whoever never set it aside did not decide anything about that, so the word of another device stays the latest one.
  false: 'aside = 0, aside_changed_at = iif(aside, ?, aside_changed_at)',
}

/** Followed or set aside, but not removed. */
export const isKept = (table: string) => `(${table}.deleted = 0 OR ${table}.aside)`
