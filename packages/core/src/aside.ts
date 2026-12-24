/**
 * A feed that was set aside counts as removed wherever feeds are visited or listed, and an option remembers that it can
 * come back. Options travel to other devices as they are, so a version of Flugpost that does not know this one still
 * hands it on.
 */
const isAside = "options ->> 'aside'"
export const asideChanges = {
  true: "options = json_set(options, '$.aside', json('true')), options_changed_at = ?",
  // Whoever never set it aside did not choose any options either, so those of another device stay the latest ones.
  false: `options = json_remove(options, '$.aside'), options_changed_at = iif(${isAside}, ?, options_changed_at)`,
}

/** Followed or set aside, but not removed. */
export const isKept = (table: string) => `(${table}.deleted = 0 OR ${table}.${isAside})`
