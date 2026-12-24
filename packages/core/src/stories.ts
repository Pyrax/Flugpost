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

const wordsOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}.+-]*[\p{L}\p{N}]/gu)
    ?.filter((word) => word.length > 2 && !stop.has(word))
    .map((word) => (word.length > 5 ? word.replace(/(ings?|ern?|en|es|ed|s)$/, '') : word)) ?? []

/** Words of a headline that make sense in a filter, written as they are there. Longer ones say more. */
export function topicsOf(title: string, tags: string[] = []): string[] {
  const words = title.match(/[\p{L}\p{N}][\p{L}\p{N}.+-]*[\p{L}\p{N}]/gu) ?? []
  const good = words.filter(
    (word) =>
      !stop.has(word.toLowerCase()) &&
      !/^[\d.+-]+$/.test(word) &&
      // Short words help only as names, such as AI, EU or Go.
      (word.length > 3 || /^\p{Lu}/u.test(word)),
  )
  const seen = new Set<string>()
  return [...tags.slice(0, 4), ...good].filter((word) => {
    const key = word.toLowerCase()
    if (word.length > 40 || word.includes(',') || seen.has(key)) return false
    seen.add(key)
    return true
  })
}

/** The words that matter. Those of the title come first, because they say most about the story. */
export interface Terms {
  title: string[]
  all: string[]
}

export function termsOf(title: string, excerpt: string): Terms {
  const first = [...new Set(wordsOf(title))]
  return {
    title: first,
    all: [...new Set([...first, ...wordsOf(excerpt).slice(0, 24)])].slice(0, 32),
  }
}

export const writeTerms = ({ title, all }: Terms) =>
  `${title.join(' ')}|${all.slice(title.length).join(' ')}`

export function readTerms(text: string): Terms {
  const [title = [], rest = []] = text.split('|').map((part) => part.split(' ').filter(Boolean))
  return { title, all: [...title, ...rest] }
}

export interface StoryItem {
  id: string
  feedId: string
  storyId: string
  terms: Terms
  publishedAt: number
}

const window = 60 * 3600_000
/** Found by comparing headlines of twenty real outlets. Lower values join stories that only share a topic. */
const threshold = 0.44

/** Gives each new item the story of its closest match from another feed, or a story of its own. */
export function assignStories(fresh: StoryItem[], recent: StoryItem[]): void {
  const frequency = new Map<string, number>()
  for (const { terms } of [...recent, ...fresh])
    for (const term of terms.all) frequency.set(term, (frequency.get(term) ?? 0) + 1)
  const total = recent.length + fresh.length
  const weigh = (terms: string[]) =>
    terms.reduce((sum, term) => sum + Math.log(1 + total / (frequency.get(term) ?? 1)), 0)

  const index = new Map<string, StoryItem[]>()
  const remember = (item: StoryItem) => {
    for (const term of item.terms.title) {
      const list = index.get(term)
      if (list) list.push(item)
      else index.set(term, [item])
    }
  }
  for (const item of recent) remember(item)

  /** How much two items share: in their titles, of each title in the other item, and overall. */
  const compare = (a: Terms, b: Terms): number => {
    const titles = a.title.filter((term) => b.title.includes(term))
    const both = a.all.filter((term) => b.all.includes(term))
    if (titles.length < 2 || both.length < 3) return 0
    const [titleA, titleB] = [weigh(a.title), weigh(b.title)]
    const inOther =
      weigh(a.title.filter((term) => b.all.includes(term))) / titleA +
      weigh(b.title.filter((term) => a.all.includes(term))) / titleB
    return (
      (0.35 * weigh(titles)) / Math.sqrt(titleA * titleB) +
      0.2 * inOther +
      (0.4 * weigh(both)) / Math.sqrt(weigh(a.all) * weigh(b.all))
    )
  }

  for (const item of [...fresh].sort((a, b) => a.publishedAt - b.publishedAt)) {
    const candidates = new Set<StoryItem>()
    for (const term of item.terms.title) {
      const matches = index.get(term) ?? []
      if (matches.length > Math.max(12, total / 8)) continue // too common to mean anything
      for (const match of matches)
        if (
          match.feedId !== item.feedId &&
          Math.abs(match.publishedAt - item.publishedAt) <= window
        )
          candidates.add(match)
    }
    let best: StoryItem | undefined
    let bestScore = threshold
    for (const candidate of candidates) {
      const score = compare(item.terms, candidate.terms)
      if (score <= bestScore) continue
      best = candidate
      bestScore = score
    }
    if (best) item.storyId = best.storyId
    remember(item)
  }
}
