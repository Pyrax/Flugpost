import { breathe } from './breathe.ts'
import { dense, hasDense } from './content/dense.ts'
import { htmlToText } from './content/text.ts'
import type { Context } from './context.ts'
import { chunk, runAll } from './db.ts'
import { mayLeave } from './mail/privacy.ts'
import { formsOf, matches, type RuleSpec, type RuleTarget, readSpec } from './rules.ts'
import { readValue, saveValue } from './settings.ts'
import { inTurn } from './turns.ts'

const day = 86_400_000
/** For ever, as far as articles are concerned. */
const always = 36_500
/** Without a filter, every article has to be read. A phone takes much longer for each. */
const reachOf = ({ host }: Context) => (host.kind === 'phone' ? 4000 : 20_000)

interface Candidate {
  id: string
  title: string
  excerpt: string
  /** What an AI wrote instead. People see this one, so rules count for both. */
  newTitle: string | null
  newExcerpt: string | null
  content: string
  author: string | null
  tags: string
  feedId: string
  folderId: string | null
  muted: number
  /** Bookmarked or with a note. What someone keeps on purpose is never hidden. */
  isKept: number
}

interface Filter {
  sql: string
  params: (string | number)[]
}

/** Takes the longest text and then the person three times. */
const candidates = `SELECT a.id, a.title, a.excerpt, t.title AS newTitle, t.excerpt AS newExcerpt, substr(a.content, 1, ?) AS content, a.author, a.tags, a.feed_id AS feedId,
  s.folder_id AS folderId, ifnull(m.muted, 0) AS muted,
  (m.bookmarked_at IS NOT NULL OR m.note IS NOT NULL) AS isKept, a.published_at AS time FROM articles a
  CROSS JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
  LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id
  LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0`
const ofFeeds = 'a.feed_id IN (SELECT value FROM json_each(?))'

async function* inPortions(
  { db, userId }: Context,
  all: { id: string }[],
  longest = 30_000,
): AsyncGenerator<Candidate> {
  for (const some of chunk(all, 250)) {
    const rows = await db.all<Candidate>(
      `${candidates} WHERE a.id IN (SELECT value FROM json_each(?)) ORDER BY a.published_at DESC, a.id`,
      [longest, userId, userId, userId, JSON.stringify(some.map(({ id }) => id))],
    )
    for (const row of rows) {
      yield row
      // Reading a whole article takes a while, and it can be thousands.
      await breathe()
    }
  }
}

/** Goes through recent articles of one person, or only through those of some feeds. */
async function* recent(
  context: Context,
  days: number,
  filter: Filter | undefined,
  feeds?: string[],
): AsyncGenerator<Candidate> {
  const { db, userId, now, isForOthers } = context
  // The filter takes a moment, so it is asked once and not for each portion.
  const all = await db.all<{ id: string }>(
    `SELECT a.id FROM articles a CROSS JOIN subscriptions s ON s.user_id = ? AND s.feed_id = a.feed_id AND s.deleted = 0
      WHERE ${feeds ? `${ofFeeds} AND ` : ''}${filter ? `(${filter.sql}) AND ` : ''}${isForOthers ? `${mayLeave('a', 's.user_id')} AND ` : ''}a.published_at > ? ORDER BY a.published_at DESC, a.id LIMIT ?`,
    [
      userId,
      ...(feeds ? [JSON.stringify(feeds)] : []),
      ...(filter?.params ?? []),
      now() - days * day,
      filter ? -1 : reachOf(context),
    ],
  )
  yield* inPortions(context, all)
}

/** All that is hidden, however old, or what a filter finds of it. */
async function* hiddenOnes(
  context: Context,
  filter: Filter | undefined,
  feeds?: string[],
): AsyncGenerator<Candidate> {
  yield* inPortions(
    context,
    await context.db.all<{ id: string }>(
      `SELECT a.id FROM marks m JOIN articles a ON a.id = m.article_id
        WHERE m.user_id = ? AND m.muted = 1 ${feeds ? `AND ${ofFeeds}` : ''} ${filter ? `AND (${filter.sql})` : ''}`,
      [context.userId, ...(feeds ? [JSON.stringify(feeds)] : []), ...(filter?.params ?? [])],
    ),
  )
}

/** What LIKE does not find in both cases, what has a meaning there, and the signs that outlets write in several ways. */
const unsure = new RegExp(`['\`-]|[^ -~${dense}]`, 'gu')

/** A plural also finds the singular, and what follows the word is left open. */
const wordOf = (term: string) =>
  term.replace(/(?:(?<=\p{L})ies|(?<=\p{L}[^aeiou])y|(?<=\p{L}{3}[^su])s)$/iu, '')
/** Only the beginning, because D1 takes no pattern of more than 50 bytes. */
const patternOf = (term: string) => {
  const signs = [...wordOf(term.replaceAll('%', '_')).replace(/\s+/g, '%').replace(unsure, '_')]
  return `%${signs.slice(0, 15).join('')}%`
}
const queryOf = (term: string) =>
  `(${formsOf(term)
    .map((form) => `"${form.replaceAll('"', ' ')}"`)
    .join(' OR ')})`

const isLike = (text: string) => `EXISTS (SELECT 1 FROM json_each(?) w WHERE ${text} LIKE w.value)`
const inFullText = '+a.n IN (SELECT rowid FROM articles_fts WHERE articles_fts MATCH ?)'
const allText = "a.title || ' ' || a.excerpt || ' ' || a.content"

/** Which words of a rule are enough to look for. A pattern says nothing, and a single letter is nearly everywhere. */
function wordsOf({ terms, match }: RuleSpec): string[] | undefined {
  const isWord = new RegExp(`[${dense}]|[\\p{L}\\p{N}][^\\s]`, 'u')
  const known = terms.filter((term) => !term.startsWith('/') && isWord.test(term))
  // With "all of them", one is enough.
  if (match === 'all') return known.toSorted((a, b) => b.length - a.length).slice(0, 1)
  return known.length < terms.length ? undefined : known
}

/**
 * Finds at least every article with a word of these rules, or in the feeds of one without words, so that only few have to
 * be read. Returns nothing without a rule, and when one has no word to look for, only a pattern.
 */
function roughly(specs: RuleSpec[], userId: string): Filter | undefined {
  const feeds: string[] = []
  const folders: string[] = []
  /** What the full-text index is asked for. It takes a moment where reading all texts takes seconds. */
  const queries: string[] = []
  const plain: string[] = []
  /** The index knows no signs, so C++ and C# would find every C there. */
  const signed: { query: string; pattern: string }[] = []
  const inNames: string[] = []
  const inAll: string[] = []
  for (const spec of specs) {
    if (spec.terms.length === 0 && spec.feeds.length + spec.folders.length > 0) {
      feeds.push(...spec.feeds)
      folders.push(...spec.folders)
      continue
    }
    const words = wordsOf(spec)
    if (!words?.length) return
    const field = spec.fields.includes('text') ? '' : 'title : '
    const hasNames = spec.fields.includes('author') || spec.fields.includes('tags')
    for (const term of words) {
      const pattern = patternOf(term)
      const query = field + queryOf(term)
      if (hasNames) inNames.push(pattern)
      // The index has whole words, and these stand in the middle of others.
      if (hasDense(term)) inAll.push(pattern)
      else plain.push(pattern)
      if (/[\p{L}\p{N}][+#]/u.test(term)) signed.push({ query, pattern })
      else if (!hasDense(term)) queries.push(query)
    }
  }
  const everywhere = [...plain, ...inAll]
  const parts: [list: unknown[], sql: string, params: string[]][] = [
    [queries, inFullText, [queries.join(' OR ')]],
    [
      signed,
      `(${inFullText} AND ${isLike(allText)})`,
      [
        signed.map(({ query }) => query).join(' OR '),
        JSON.stringify(signed.map(({ pattern }) => pattern)),
      ],
    ],
    [
      everywhere,
      `+a.id IN (SELECT article_id FROM ai_texts WHERE user_id = ? AND hidden = 0
        AND ${isLike("ifnull(title, '') || ' ' || ifnull(excerpt, '')")})`,
      [userId, JSON.stringify(everywhere)],
    ],
    [
      [...feeds, ...folders],
      `+a.n IN (SELECT n FROM articles WHERE feed_id IN (SELECT value FROM json_each(?) UNION
        SELECT feed_id FROM subscriptions WHERE user_id = ? AND folder_id IN (SELECT value FROM json_each(?))))`,
      [JSON.stringify(feeds), userId, JSON.stringify(folders)],
    ],
    [inNames, isLike("ifnull(a.author, '') || ' ' || a.tags"), [JSON.stringify(inNames)]],
    [inAll, isLike(allText), [JSON.stringify(inAll)]],
    // The index takes "最新iPhoneを発表" for one word, and it knows only the whole text where that was loaded later.
    [
      plain,
      `((a.full_content IS NOT NULL OR +a.feed_id IN (SELECT id FROM feeds f WHERE EXISTS (SELECT 1 FROM
        (SELECT title, excerpt FROM articles WHERE feed_id = f.id ORDER BY published_at DESC LIMIT 20)
        WHERE title || excerpt GLOB ?))) AND ${isLike(allText)})`,
      [`*[${dense}]*`, JSON.stringify(plain)],
    ],
  ]
  const used = parts.filter(([list]) => list.length > 0)
  if (used.length === 0) return
  return {
    sql: used.map(([, sql]) => sql).join(' OR '),
    params: used.flatMap(([, , params]) => params),
  }
}

/** An article as rules see it. Reading all of it waits for the first rule that looks at the text, and happens once. */
function targetOf({ content, tags, newTitle, excerpt, newExcerpt, ...row }: Candidate): RuleTarget {
  let text: string | undefined
  return {
    ...row,
    title: [row.title, newTitle].filter(Boolean).join('\n'),
    get text() {
      text ??= `${newExcerpt ?? ''}\n${excerpt}\n${htmlToText(content)}`
      return text
    },
    tags: JSON.parse(tags),
  }
}

/**
 * The mute rules that count for all that is here, and for each feed its folder and when it came or last changed. It is
 * kept at the end, so that a phone does the rest again when Android closed the app in the middle.
 */
interface Applied {
  specs: string[]
  feeds: Record<string, string>
}
const appliedKey = 'device:mutes'

const rulesOf = async ({ db, userId }: Context) =>
  (
    await db.all<{ spec: string }>(
      "SELECT spec FROM rules WHERE user_id = ? AND kind = 'mute' AND enabled = 1 AND deleted = 0 ORDER BY id",
      [userId],
    )
  ).map(({ spec }) => spec)

export const hasMutes = async (context: Context) => (await rulesOf(context)).length > 0

const readAll = (specs: string[]) => specs.flatMap((spec) => readSpec(spec) ?? [])

/** Everything that these rules may hide. One with only a pattern cannot be looked for, so it reads the latest articles. */
async function* mayMatch(context: Context, specs: RuleSpec[], feeds?: string[]) {
  const [named, patterns] = [true, false].map((isNamed) =>
    specs.filter((spec) => isNamed === (roughly([spec], context.userId) !== undefined)),
  ) as [RuleSpec[], RuleSpec[]]
  const filter = roughly(named, context.userId)
  if (filter) yield* recent(context, always, filter, feeds)
  if (patterns.length > 0) yield* recent(context, always, undefined, feeds)
}

/**
 * Makes the mute rules count for articles that are already here: a new one for all, and all of them for the feeds that
 * have moved or come back since the last time. Returns how many more or fewer are hidden now.
 */
export const applyMutes = (context: Context): Promise<{ hidden: number; back: number }> =>
  // A second one would find nothing to do, and the first one would then hide what a rule that is gone had found.
  inTurn(context, 'mutes', () => applyInTurn(context))

async function applyInTurn(context: Context): Promise<{ hidden: number; back: number }> {
  const { db, userId, changed } = context
  const [specs, followed, before] = await Promise.all([
    rulesOf(context),
    db.all<{ id: string; state: string }>(
      "SELECT feed_id AS id, ifnull(folder_id, '') || ' ' || updated_at AS state FROM subscriptions WHERE user_id = ? AND deleted = 0",
      [userId],
    ),
    readValue<Partial<Applied>>(db, userId, appliedKey),
  ])
  const now: Applied = {
    specs,
    feeds: Object.fromEntries(followed.map(({ id, state }) => [id, state])),
  }
  const { specs: known, feeds = {} } = before ?? {}
  const news = known ? specs.filter((spec) => !known.includes(spec)) : specs
  const gone = known?.filter((spec) => !specs.includes(spec))
  const moved = followed.flatMap(({ id, state }) => (feeds[id] === state ? [] : [id]))
  if (gone && news.length + gone.length + moved.length === 0) return { hidden: 0, back: 0 }
  const changes = await changesOf(context, readAll(specs), {
    news: readAll(news),
    gone: gone && readAll(gone),
    // Without the last time, all rules are new for all feeds.
    moved: known ? moved : [],
  })
  await store(context, changes)
  await saveValue(context, appliedKey, now)
  if (changes.size > 0) changed('articles', 'feeds', 'lists')
  const hidden = [...changes.values()].filter(Boolean).length
  const back = changes.size - hidden
  // On Android, the window may have changed a rule while the background was at work here.
  if (`${await rulesOf(context)}` === `${specs}`) return { hidden, back }
  const more = await applyInTurn(context)
  return { hidden: hidden + more.hidden, back: back + more.back }
}

/**
 * The same for some articles that were being stored when someone changed a rule. The change has looked through all that
 * was here, and that was without them.
 */
export async function muteAgain(context: Context, ids: string[]): Promise<void> {
  const before = await rulesOf(context)
  const specs = readAll(before)
  const changes = new Map<string, boolean>()
  const articles = inPortions(
    context,
    ids.map((id) => ({ id })),
  )
  for await (const article of articles) {
    const muted = isHidden(article, specs)
    if (muted !== (article.muted === 1)) changes.set(article.id, muted)
  }
  await store(context, changes)
  if (changes.size > 0) context.changed('articles', 'feeds', 'lists')
  // Someone can also take it back at once.
  if (`${await rulesOf(context)}` !== `${before}`) await muteAgain(context, ids)
}

const store = ({ db, userId }: Context, changes: Map<string, boolean>) =>
  runAll(
    db,
    [...changes].map(([id, muted]) => ({
      // The time stays, because hiding is not something other devices need to hear about. Someone may have kept the
      // article since it was read.
      sql: `INSERT INTO marks (user_id, article_id, muted, updated_at) VALUES (?, ?, ?, 0)
        ON CONFLICT (user_id, article_id) DO UPDATE SET muted = excluded.muted
        WHERE excluded.muted = 0 OR (marks.bookmarked_at IS NULL AND marks.note IS NULL)`,
      params: [userId, id, Number(muted)],
    })),
  )

function isHidden(article: Candidate, specs: RuleSpec[]): boolean {
  const target = targetOf(article)
  return !article.isKept && specs.some((spec) => matches(spec, target))
}

/** Which articles are hidden from now on, and which come back. `gone` is missing when nobody knows what is over. */
async function changesOf(
  context: Context,
  specs: RuleSpec[],
  { news, gone, moved }: { news: RuleSpec[]; gone?: RuleSpec[]; moved: string[] },
): Promise<Map<string, boolean>> {
  const { userId } = context
  // Whoever changed the rule, it counts for private emails too. Nobody gets to see any of them here.
  const everything = { ...context, isForOthers: false }
  const changes = new Map<string, boolean>()
  const check = (article: Candidate, against = specs) => {
    const muted = isHidden(article, against)
    if (muted !== (article.muted === 1)) changes.set(article.id, muted)
  }
  for await (const article of mayMatch(everything, news)) if (!article.muted) check(article, news)
  if (moved.length > 0) {
    for await (const article of mayMatch(everything, specs, moved)) check(article)
    for await (const article of hiddenOnes(context, undefined, moved)) check(article)
  }
  if (gone?.length === 0) return changes
  // Without its rule, even something that was hidden long ago comes back. So does what an edit has changed since, when no
  // other rule may mean it.
  const over = gone && roughly(gone, userId)
  const left = roughly(
    specs.filter((spec) => roughly([spec], userId)),
    userId,
  )
  const filter = over &&
    left && { sql: `${over.sql} OR NOT (${left.sql})`, params: [...over.params, ...left.params] }
  for await (const article of hiddenOnes(context, filter)) check(article)
  return changes
}

/** Which of these articles, and of all that feeds have brought since a moment, a rule finds as people see them. */
export async function findSince(
  context: Context,
  spec: RuleSpec,
  ids: string[],
  since: number,
): Promise<Set<string>> {
  // An alert counts for private emails too, whoever starts the sync. Nobody gets to see any of them here.
  const everything = { ...context, isForOthers: false }
  const rough = roughly([spec], context.userId)
  // Bookmarks from another device have no words for stories.
  const filter = {
    sql: `a.n IN (SELECT n FROM articles WHERE fetched_at >= ? AND terms <> '') ${rough ? `AND (${rough.sql})` : ''}`,
    params: [since, ...(rough?.params ?? [])],
  }
  const found = new Set<string>()
  const known = ids.map((id) => ({ id }))
  // They were judged by all of their text when they came, however long it is. Of the others, very old ones are no news.
  for (const articles of [inPortions(everything, known, 1e9), recent(everything, 90, filter)])
    for await (const article of articles)
      if (matches(spec, targetOf(article))) found.add(article.id)
  return found
}

/** Shows what a rule would have found in the last week, so that nobody has to guess whether it works. */
export async function tryRule(
  context: Context,
  spec: RuleSpec,
  kind?: string,
): Promise<{ count: number; titles: string[] }> {
  const titles: string[] = []
  let count = 0
  for await (const article of recent(context, 7, roughly([spec], context.userId))) {
    if ((kind === 'mute' && article.isKept) || !matches(spec, targetOf(article))) continue
    count++
    if (titles.length < 3) titles.push(article.newTitle ?? article.title)
  }
  return { count, titles }
}
