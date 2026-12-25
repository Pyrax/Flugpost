const key = 'flugpost:damaged'

/**
 * What is wrong with the database, from the moment that it is noticed until the person has done something about it:
 * "gone" when it was empty all of a sudden, "asked" when they want to see what helps, or where the damaged file was moved.
 * The next start then leads to Rescue.tsx.
 */
export const damage = {
  now: () => localStorage.getItem(key) ?? undefined,
  keep: (what: string) => localStorage.setItem(key, what),
  ask() {
    damage.keep('asked')
    location.reload()
  },
  forget: () => localStorage.removeItem(key),
  /** The words of SQLite, which every screen knows. */
  error: () => new Error('database disk image is malformed'),
}
