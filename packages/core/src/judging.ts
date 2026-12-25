import { modelFor } from './ai/connections.ts'
import { awaitedSince, isAwaited } from './ai/forgotten.ts'
import { isTranslation } from './ai/rewrite.ts'
import { htmlToText } from './content/text.ts'
import { type Context, forUser, type System } from './context.ts'
import { chunk, type Db } from './db.ts'
import { muteAgain } from './muting.ts'
import {
  type Fresh,
  type Judged,
  judgeRewritten,
  type Rule,
  rulesFor,
  type Written,
} from './rulings.ts'
import { inTurn } from './turns.ts'

interface Text {
  title: string
  excerpt: string
  content: string
}

interface Edit<Article> {
  article: Article
  old: Text & { storyId: string }
}

/** An edited article as rules see it. What it said before was judged when it came, so only what is new in it counts. */
export const withBefore = <Article extends Text>({ article, old }: Edit<Article>) => ({
  ...article,
  storyId: old.storyId,
  // Not the whole text from the website, because the one from before is not known.
  text: htmlToText(article.content),
  before: { ...article, ...old, text: htmlToText(old.content) },
})

/**
 * News show up in a list only when someone loads it again. But what a rule finds later in an article, after an edit or in
 * a title by an AI, has to ring at once, or leave the open list. `userId` is the only one for whom it did.
 */
export async function announceRulings(
  { db, emit }: System,
  articles: string[],
  userId: string | null = null,
) {
  if (articles.length === 0) return
  emit({ type: 'changed', topics: ['articles', 'notices'], userId: userId ?? undefined })
  const hidden = await db.all<{ userId: string; id: string }>(
    `SELECT user_id AS userId, article_id AS id FROM marks WHERE muted = 1 AND user_id = ifnull(?, user_id)
      AND article_id IN (SELECT value FROM json_each(?))`,
    [userId, JSON.stringify(articles)],
  )
  // On a server, the lists of everyone else stay as they are.
  for (const [userId, rows] of Map.groupBy(hidden, ({ userId }) => userId))
    emit({ type: 'changed', topics: ['lists'], userId, hidden: rows.map(({ id }) => id) })
}

/**
 * An alert that finds its word only in a title by an AI rings on the device whose AI wrote it. While that one had its
 * turn, see ai/lock.ts, the AI of this device waited. It would have found the same, so this one rings as well.
 */
export const judgeTaken = (
  context: Context,
  texts: { id: string; title: string | null; excerpt: string | null }[],
): Promise<void> =>
  // The title and its article may come at the same moment, and that is one alert.
  inTurn(context, 'judge', async () => {
    const { db, userId, now } = context
    if (texts.length === 0 || !(await modelFor(context, userId, 'texts'))) return
    const rows = await db.all<{ id: string }>(
      `SELECT a.id FROM articles a LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id
        WHERE a.id IN (SELECT value FROM json_each(?)) AND ${isAwaited}
        AND EXISTS (SELECT 1 FROM rules WHERE user_id = ? AND kind <> 'mute' AND enabled = 1 AND deleted = 0)`,
      [userId, JSON.stringify(texts.map(({ id }) => id)), ...awaitedSince(now()), userId],
    )
    const wanted = new Set(rows.map(({ id }) => id))
    for (const part of chunk(texts.filter(({ id }) => wanted.has(id)))) {
      const written = part.map(({ id, title, excerpt }) => ({ id, title, summary: excerpt }))
      await announceRulings(context, await judgeRewritten(context, written), userId)
    }
  })

/** The title may also be here first, and the feed brings the article later. */
export async function judgeEarlier(system: System, rules: Rule[], news: Fresh[]) {
  const texts = await textsFor(system.db, rules, (kind) => kind !== 'mute', news)
  for (const [userId, written] of Map.groupBy(texts, ({ userId }) => userId))
    await judgeTaken(forUser(system, userId), written)
}

/** What an AI wrote for those with such rules, but not what someone has opened and translated. */
async function textsFor(
  db: Db,
  rules: Rule[],
  isMeant: (kind: string) => boolean,
  news: Fresh[],
): Promise<(Written & { id: string })[]> {
  const people = new Set(rules.filter(({ kind }) => isMeant(kind)).map(({ user_id }) => user_id))
  if (people.size === 0 || news.length === 0) return []
  const texts = await db.all<Written & { id: string; prompt: string }>(
    `SELECT user_id AS userId, article_id AS id, title, excerpt, prompt FROM ai_texts
      WHERE hidden = 0 AND user_id IN (SELECT value FROM json_each(?)) AND article_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify([...people]), JSON.stringify(news.map(({ id }) => id))],
  )
  return texts.filter(({ prompt }) => !isTranslation(prompt))
}

/**
 * What an AI wrote on another device can be here before the feed brings the article. People then see that title from the
 * start, so filters count for it as well, but not for what someone has opened and translated there.
 */
export async function withTitles(db: Db, rules: Rule[], news: Fresh[]): Promise<Judged[]> {
  const texts = await textsFor(db, rules, (kind) => kind === 'mute', news)
  const written = Map.groupBy(texts, ({ id }) => id)
  return news.map((article) => ({ ...article, written: written.get(article.id) }))
}

/** Sync did not find the article that was still being stored when it brought a title for it. */
export async function followNewTitles(system: System, rules: Rule[], before: Judged[]) {
  const titled = await withTitles(system.db, rules, before)
  const late = titled.flatMap(({ id, written = [] }, index) => {
    const known = before[index]?.written ?? []
    return written
      .filter(({ userId }) => !known.some((text) => text.userId === userId))
      .map(({ userId }) => ({ id, userId }))
  })
  for (const [userId, articles] of Map.groupBy(late, ({ userId }) => userId))
    await muteAgain(
      forUser(system, userId),
      articles.map(({ id }) => id),
    )
}

/** Whoever changed a filter since the rules were read did so for all articles, also for these. */
export async function followNewMutes(
  system: System,
  feedId: string,
  before: Rule[],
  ids: string[],
) {
  const mutesIn = (rules: Rule[]) =>
    new Map(
      rules
        .filter(({ kind }) => kind === 'mute')
        .map(({ user_id, spec, folder_id }) => [`${user_id} ${folder_id} ${spec}`, user_id]),
    )
  const [old, now] = [mutesIn(before), mutesIn(await rulesFor(system.db, feedId))]
  const others = [...old, ...now].filter(([rule]) => !old.has(rule) || !now.has(rule))
  for (const userId of new Set(others.map(([, userId]) => userId)))
    await muteAgain(forUser(system, userId), ids)
}
