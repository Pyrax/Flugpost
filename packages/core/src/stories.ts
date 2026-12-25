import { breathe } from './breathe.ts'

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

/** Headlines are full of these, and a filter for one of them would find anything. */
const vague = new Set(
  `again back best big bring brings call calls come comes cost costs cut cuts day days down empty even ever every face
  faces fall falls find finds first full get gets give gives good help helps here high keep keeps last leave leaves less let
  lets long look looks lose loses made make makes many much need needs next offer offers old only open opens other over people
  plan plans popular real rise rises run runs same says second set sets show shows small start starts still stop stops take
  takes tell tells thing things time times today turn turns under until used uses using very want wants warn warns week weeks
  well wins without work works world worst year years`.split(/\s+/),
)

const wordsOf = (text: string) =>
  text
    .normalize('NFD')
    .replace(/\p{M}/gu, '')
    .toLowerCase()
    .match(/[\p{L}\p{N}][\p{L}\p{N}.+-]*[\p{L}\p{N}]/gu)
    ?.filter((word) => word.length > 2 && !stop.has(word))
    .map((word) => (word.length > 5 ? word.replace(/(ings?|ern?|en|es|ed|s)$/, '') : word)) ?? []

/** The few words of a headline that make sense in a filter, written as they are there. Names say the most. */
export function topicsOf(title: string, tags: string[] = []): string[] {
  const words = title.match(/[\p{L}\p{N}][\p{L}\p{N}.+-]*[\p{L}\p{N}]/gu) ?? []
  const good = words.filter((word) => {
    const plain = word.toLowerCase()
    // Short words help only as names, such as AI, EU or Go.
    const isLong = word.length > 3 || /^\p{Lu}/u.test(word)
    return isLong && !stop.has(plain) && !vague.has(plain) && !/^[\d.+-]+$/.test(word)
  })
  // The first word has a capital letter in any case.
  const isName = (word: string) => (word === words[0] ? /.\p{Lu}/u : /^\p{Lu}/u).test(word)
  const names = good.filter(isName)
  const seen = new Set<string>()
  return [...tags.slice(0, 4), ...names, ...good]
    .filter((word) => {
      const key = word.toLowerCase()
      if (word.length > 40 || word.includes(',') || seen.has(key)) return false
      seen.add(key)
      return true
    })
    .slice(0, 5)
}

/** The words that matter. Those of the title come first, because they say most about the story. */
export interface Terms {
  title: string[]
  all: string[]
  /** The CVE numbers in the whole article, in their order. The first one is what it is about. */
  flaws: string[]
}

/** Some websites write a CVE number with another kind of hyphen. */
const flaw = /\bCVE[-\u2010-\u2013 ](\d{4})[-\u2010-\u2013](\d{4,7})\b/gi

/** The updates of a month can have some hundred. */
const flawsOf = (...texts: string[]) =>
  [
    ...new Set(
      texts.flatMap((text) => [...text.matchAll(flaw)].map(([, year, id]) => `${year}-${id}`)),
    ),
  ].slice(0, 300)

export function termsOf(title: string, excerpt: string, text: string): Terms {
  const first = [...new Set(wordsOf(title))]
  return {
    title: first,
    all: [...new Set([...first, ...wordsOf(excerpt).slice(0, 24)])].slice(0, 32),
    flaws: flawsOf(title, excerpt, text),
  }
}

export const writeTerms = ({ title, all, flaws }: Terms) =>
  [title, all.slice(title.length), ...(flaws.length > 0 ? [flaws] : [])]
    .map((part) => part.join(' '))
    .join('|')

export function readTerms(text: string): Terms {
  const [title = [], rest = [], flaws] = text
    .split('|')
    .map((part) => part.split(' ').filter(Boolean))
  // Articles from before 25 December 2026 only have the numbers of their title and teaser.
  return { title, all: [...title, ...rest], flaws: flaws ?? flawsOf(text) }
}

export interface StoryItem {
  id: string
  feedId: string
  storyId: string
  url?: string
  terms: Terms
  publishedAt: number
  /** When the first article of its story appeared. */
  began: number
}

const window = 60 * 3600_000
/** A story is over after a while. Otherwise what comes every day, such as the weather, would be one story for ever. */
const isGoingOn = ({ began }: StoryItem, { publishedAt }: StoryItem, time = window) =>
  publishedAt - began <= time
/** Found by comparing headlines of twenty real outlets. Lower values join stories that only share a topic. */
const threshold = 0.44

/** How much two items share: in their titles, of each title in the other item, and overall. */
function compare(a: Terms, b: Terms, weigh: (terms: string[]) => number): number {
  const titles = a.title.filter((term) => b.title.includes(term))
  if (titles.length < 2) return 0
  const both = a.all.filter((term) => b.all.includes(term))
  if (both.length < 3) return 0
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

/**
 * One article in two feeds of the same outlet, also when its title has too few words to compare. The address alone does
 * not do, because some feeds have the same one for everything.
 */
const articleOf = ({ url, terms }: StoryItem) =>
  url && terms.title.length > 0 ? `${url} ${terms.title.join(' ')}` : undefined

/** Recent items by the words of their titles. It grows with every feed, so that nothing is sorted in twice. */
export class Stories {
  private readonly frequency = new Map<string, number>()
  private readonly byTerm = new Map<string, StoryItem[]>()
  private readonly byArticle = new Map<string, StoryItem>()
  /** What the articles of a story are about, and every number that they mention. */
  private readonly flaws = new Map<string, { main: Set<string>; all: Set<string> }>()
  private total = 0

  static async of(recent: Iterable<StoryItem>): Promise<Stories> {
    const stories = new Stories()
    for (const item of recent) {
      stories.count(item)
      stories.remember(item)
      await breathe()
    }
    return stories
  }

  /** Gives each new item the story of the same article or its closest match from another feed, or a story of its own. */
  async assign(fresh: StoryItem[]): Promise<void> {
    for (const item of fresh) this.count(item)
    for (const item of fresh.toSorted((a, b) => a.publishedAt - b.publishedAt)) {
      const match = this.sameArticle(item) ?? this.closest(item)
      if (match) {
        item.storyId = match.storyId
        item.began = Math.min(match.began, item.began)
      }
      this.remember(item)
      await breathe()
    }
  }

  private count({ terms }: StoryItem): void {
    this.total++
    for (const term of terms.all) this.frequency.set(term, (this.frequency.get(term) ?? 0) + 1)
  }

  private remember(item: StoryItem): void {
    const article = articleOf(item)
    if (article) this.byArticle.set(article, item)
    for (const term of item.terms.title) {
      const list = this.byTerm.get(term)
      if (list) list.push(item)
      else this.byTerm.set(term, [item])
    }
    const [main] = item.terms.flaws
    if (!main) return
    const flaws = this.flaws.get(item.storyId) ?? { main: new Set(), all: new Set() }
    flaws.main.add(main)
    for (const one of item.terms.flaws) flaws.all.add(one)
    this.flaws.set(item.storyId, flaws)
  }

  /**
   * Two flaws in one product are two stories, although their headlines have the same words. An alert for the second one
   * would be missing otherwise. An article often mentions older flaws too, so its first number has to be in the story,
   * and the other way round.
   */
  private isOtherFlaw({ terms }: StoryItem, { storyId }: StoryItem): boolean {
    const known = this.flaws.get(storyId)
    const [main] = terms.flaws
    if (!known || !main) return false
    return !known.all.has(main) || !terms.flaws.some((one) => known.main.has(one))
  }

  private sameArticle(item: StoryItem): StoryItem | undefined {
    const known = this.byArticle.get(articleOf(item) ?? '')
    if (!known || known.feedId === item.feedId) return undefined
    // The other feed may bring it days later, when the story is over. It is still the same article.
    return isGoingOn(known, item, 2 * window) ? known : undefined
  }

  private closest(item: StoryItem): StoryItem | undefined {
    const weigh = (terms: string[]) =>
      terms.reduce(
        (sum, term) => sum + Math.log(1 + this.total / (this.frequency.get(term) ?? 1)),
        0,
      )
    let best: StoryItem | undefined
    let bestScore = threshold
    for (const candidate of this.candidates(item)) {
      const score = compare(item.terms, candidate.terms, weigh)
      if (score <= bestScore) continue
      best = candidate
      bestScore = score
    }
    return best
  }

  private candidates(item: StoryItem): Set<StoryItem> {
    const found = new Set<StoryItem>()
    for (const term of item.terms.title) {
      const matches = this.byTerm.get(term) ?? []
      if (matches.length > Math.max(12, this.total / 8)) continue // too common to mean anything
      for (const match of matches)
        if (
          match.feedId !== item.feedId &&
          Math.abs(match.publishedAt - item.publishedAt) <= window &&
          isGoingOn(match, item) &&
          !this.isOtherFlaw(item, match)
        )
          found.add(match)
    }
    return found
  }
}
