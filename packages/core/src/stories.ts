/** Recognises the same story across outlets by its rare words. Works without AI and costs nothing. */

const stop = new Set(
  `a about after all also an and are as at be been but by can could for from had has have he her his how i if in into is it its
  just like may more most new no not now of on one or our out over says she so some than that the their them then there these
  they this to up was we were what when where which who why will with would you your
  ab aber alle als am an auch auf aus bei bis das dass dem den der des die dies diese doch durch ein eine einem einen einer
  eines er es für gegen hat haben ich ihr im in ist kann kein mehr mit nach neu neue nicht noch nun nur ob oder sich sie sind
  so über um und uns unter vom von vor war was wegen wenn werden wie wieder will wir wird zu zum zur
  au aux avec ce ces dans de des du elle en est et il je la le les leur mais ne nous on ou par pas plus pour qu que qui sa se
  ses son sont sur un une vous con del el las los más para por se su una`.split(/\s+/),
)

export function termsOf(title: string, excerpt: string): string[] {
  const words = (text: string) =>
    text
      .normalize('NFD')
      .replace(/\p{M}/gu, '')
      .toLowerCase()
      .match(/[\p{L}\p{N}][\p{L}\p{N}.+-]*[\p{L}\p{N}]/gu)
      ?.filter((word) => word.length > 2 && !stop.has(word))
      .map((word) => (word.length > 5 ? word.replace(/(ings?|ern?|en|es|ed|s)$/, '') : word)) ?? []
  return [...new Set([...words(title), ...words(excerpt).slice(0, 24)])].slice(0, 32)
}

export interface StoryItem {
  id: string
  feedId: string
  storyId: string
  terms: string[]
  publishedAt: number
}

const window = 60 * 3600_000
const threshold = 0.42

/** Gives each new item the story of its closest match from another feed, or a story of its own. */
export function assignStories(fresh: StoryItem[], recent: StoryItem[]): void {
  const pool = [...recent]
  const frequency = new Map<string, number>()
  for (const item of [...recent, ...fresh])
    for (const term of item.terms) frequency.set(term, (frequency.get(term) ?? 0) + 1)
  const total = recent.length + fresh.length
  const weight = (term: string) => Math.log(1 + total / (frequency.get(term) ?? 1))
  const size = (item: StoryItem) => item.terms.reduce((sum, term) => sum + weight(term), 0)
  const index = new Map<string, StoryItem[]>()
  const remember = (item: StoryItem) => {
    for (const term of item.terms) {
      const list = index.get(term)
      if (list) list.push(item)
      else index.set(term, [item])
    }
  }
  for (const item of pool) remember(item)

  for (const item of [...fresh].sort((a, b) => a.publishedAt - b.publishedAt)) {
    const shared = new Map<StoryItem, { score: number; count: number }>()
    for (const term of item.terms) {
      const matches = index.get(term) ?? []
      if (matches.length > Math.max(12, total / 8)) continue // too common to mean anything
      for (const match of matches) {
        if (match.feedId === item.feedId || Math.abs(match.publishedAt - item.publishedAt) > window)
          continue
        const entry = shared.get(match) ?? { score: 0, count: 0 }
        entry.score += weight(term)
        entry.count++
        shared.set(match, entry)
      }
    }
    let best: StoryItem | undefined
    let bestScore = threshold
    for (const [match, { score, count }] of shared) {
      const similarity = score / Math.sqrt(size(item) * size(match))
      if (count >= 3 && similarity > bestScore) {
        best = match
        bestScore = similarity
      }
    }
    if (best) item.storyId = best.storyId
    remember(item)
  }
}
