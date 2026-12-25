import { isTranslation } from './ai/rewrite.ts'
import { htmlToText } from './content/text.ts'
import { type Context, forUser, type System } from './context.ts'
import { chunk, type Db } from './db.ts'
import { hasMutes, muteAgain } from './muting.ts'
import {
  type Fresh,
  type Judged,
  judgeRewritten,
  type NewText,
  type Rule,
  rulesFor,
  type Written,
} from './rulings.ts'

const day = 86_400_000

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
 * An alert rings on every device, also for a word that only the AI of another one wrote. This looks at what sync brought
 * as soon as both the title and its article are here, whichever came first. What was written days ago is no news any
 * more, such as after a long time without sync, and neither is a title that someone does not want to see.
 */
export async function alertAboutTitles(context: Context): Promise<void> {
  const { db, userId, now } = context
  const texts = await db.all<NewText>(
    // A bookmark from another device has no terms until the feed brings the article itself, see storing.ts.
    `SELECT t.article_id AS id, t.title, t.excerpt AS summary, t.created_at AS writtenAt
      FROM ai_texts t CROSS JOIN articles a ON a.id = t.article_id
      WHERE t.user_id = ? AND t.unheard = 1 AND t.created_at > ? AND t.hidden = 0 AND a.terms <> ''`,
    [userId, now() - 2 * day],
  )
  for (const some of chunk(texts)) {
    const ids = some.map(({ id }) => id)
    // Another sync may be about to do this, or the app was closed before it did.
    if (await hasMutes(context)) await muteAgain(context, ids)
    const found = await judgeRewritten(context, some)
    // Last, because the app may be closed in between. An alert that is there already does not ring again.
    await db.run(
      'UPDATE ai_texts SET unheard = 0 WHERE user_id = ? AND article_id IN (SELECT value FROM json_each(?))',
      [userId, JSON.stringify(ids)],
    )
    await announceRulings(context, found, userId)
  }
}

/**
 * What an AI wrote on another device can be here before the feed brings the article. People then see that title from the
 * start, so filters count for it as well, but not for what someone has opened and translated there.
 */
export async function withTitles(db: Db, rules: Rule[], news: Fresh[]): Promise<Judged[]> {
  const people = new Set(rules.filter(({ kind }) => kind === 'mute').map(({ user_id }) => user_id))
  if (people.size === 0 || news.length === 0) return news
  const texts = await db.all<Written & { id: string; prompt: string }>(
    `SELECT user_id AS userId, article_id AS id, title, excerpt, prompt FROM ai_texts
      WHERE hidden = 0 AND user_id IN (SELECT value FROM json_each(?)) AND article_id IN (SELECT value FROM json_each(?))`,
    [JSON.stringify([...people]), JSON.stringify(news.map(({ id }) => id))],
  )
  const written = Map.groupBy(
    texts.filter(({ prompt }) => !isTranslation(prompt)),
    ({ id }) => id,
  )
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
