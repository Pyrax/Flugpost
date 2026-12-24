import { z } from 'zod'
import { dense } from './content/dense.ts'
import { compilePattern, type Pattern } from './pattern.ts'

export const ruleSpec = z.object({
  terms: z
    .array(z.string().trim().min(1).max(200))
    .max(100)
    .default([])
    .describe(
      'Words or phrases to look for. Whole words only, and a word also finds its plural. Wrap in slashes for a regular expression without look-around and back-references, such as /CVE-\\d+/.',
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
    .describe(
      'Alerts only. A question an AI must answer with yes before the alert is sent. Empty for none.',
    ),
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

/** Rules come from other devices and files too, so a damaged one is left out. */
export function readSpec(json: string): RuleSpec | undefined {
  const parsed = ruleSpec.safeParse(JSON.parse(json))
  return parsed.success ? parsed.data : undefined
}

/** The pattern inside a term such as /CVE-\d+/. */
const customPattern = (term: string) => /^\/(.+)\/i?$/.exec(term)?.[1]

/** False for a pattern that has a mistake or needs what is not supported. */
export function isUsable(term: string): boolean {
  const custom = customPattern(term)
  return !custom || compilePattern(custom) !== undefined
}

/** A word in the singular also finds its plural, and the other way round. The first ending that fits counts. */
const forms: [ending: RegExp, forms: string][] = [
  [/([^aeiou])y$/i, '$1(?:y|ies)'],
  [/ies$/i, '(?:ies|ie|y)'],
  [/(\p{L}{3}[^su])s$/iu, '$1s?'],
  [/([sxz]|[cs]h)$/i, '$1(?:es)?'],
  // The plural of many German words.
  [/e$/i, 'e(?:s|n)?'],
  [/([\p{L}])$/u, '$1s?'],
]
function withPlural(word: string): string {
  if (!/\p{L}{3}$/u.test(word)) return word
  const [ending, form] = forms.find(([ending]) => ending.test(word)) ?? []
  return ending && form ? word.replace(ending, form) : word
}

/** Beside a word, it makes another word: "AI" is not in "said". Where people write without spaces, it says nothing. */
const letter = `(?![${dense}])[\\p{L}\\p{N}]`
const isDense = new RegExp(`[${dense}]`)

const cache = new Map<string, Pattern>()

function matcher(term: string): Pattern {
  let pattern = cache.get(term)
  if (!pattern) {
    const custom = customPattern(term)
    const start = isDense.test(term[0] ?? '') ? '' : `(?<!${letter})`
    const end = isDense.test(term.at(-1) ?? '') ? '' : `(?!${letter})`
    const literal = withPlural(term.replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/\s+/g, '\\s+'))
    pattern = (custom && compilePattern(custom)) || new RegExp(`${start}${literal}${end}`, 'iu')
    if (cache.size > 500) cache.clear()
    cache.set(term, pattern)
  }
  return pattern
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
