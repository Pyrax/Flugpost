import { z } from 'zod'

export const ruleSpec = z.object({
  terms: z
    .array(z.string().trim().min(1).max(200))
    .max(100)
    .default([])
    .describe(
      'Words or phrases to look for. Wrap in slashes for a regular expression, such as /CVE-\\d+/.',
    ),
  match: z.enum(['any', 'all']).default('any'),
  fields: z
    .array(z.enum(['title', 'text', 'author', 'tags']))
    .min(1)
    .default(['title', 'text']),
  feeds: z.array(z.string()).default([]).describe('Feed ids. Empty means every feed.'),
  folders: z.array(z.string()).default([]).describe('Folder ids. Empty means every folder.'),
  maxPerDay: z
    .number()
    .int()
    .min(1)
    .max(100)
    .default(3)
    .describe('Alerts only. More matches wait for the next summary.'),
  question: z
    .string()
    .trim()
    .max(500)
    .optional()
    .describe('Alerts only. A question an AI must answer with yes before the alert is sent.'),
})
export type RuleSpec = z.infer<typeof ruleSpec>

export interface RuleTarget {
  title: string
  text: string
  author?: string | null
  tags: string[]
  feedId: string
  folderId?: string | null
}

const cache = new Map<string, RegExp>()

function matcher(term: string): RegExp {
  let pattern = cache.get(term)
  if (!pattern) {
    const custom = /^\/(.+)\/i?$/.exec(term)?.[1]
    // Whole words only, so that "AI" does not match "said".
    const literal = term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+')
    pattern =
      custom && isSafePattern(custom)
        ? new RegExp(custom, 'iu')
        : new RegExp(`(?<![\\p{L}\\p{N}])${literal}(?![\\p{L}\\p{N}])`, 'iu')
    if (cache.size > 500) cache.clear()
    cache.set(term, pattern)
  }
  return pattern
}

/** Refuses nested repetition such as (a+)+, which can freeze the app on a long text. */
export function isSafePattern(source: string): boolean {
  if (source.length > 200 || /\([^)]*[+*}][^)]*\)\s*[+*{]/.test(source)) return false
  try {
    new RegExp(source, 'iu')
    return true
  } catch {
    return false
  }
}

export function matches(spec: RuleSpec, target: RuleTarget): boolean {
  const scoped = spec.feeds.length > 0 || spec.folders.length > 0
  if (
    scoped &&
    !spec.feeds.includes(target.feedId) &&
    !(target.folderId && spec.folders.includes(target.folderId))
  )
    return false
  if (spec.terms.length === 0) return scoped || Boolean(spec.question)
  const text = spec.fields
    .map((field) =>
      (field === 'tags' ? target.tags.join('\n') : (target[field] ?? '')).slice(0, 20_000),
    )
    .join('\n')
  const test = (term: string) => matcher(term).test(text)
  return spec.match === 'all' ? spec.terms.every(test) : spec.terms.some(test)
}
