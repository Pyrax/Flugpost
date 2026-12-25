import { htmlToText } from './content/text.ts'
import { forUser, type System } from './context.ts'
import { muteAgain } from './muting.ts'
import { type Rule, rulesFor } from './rulings.ts'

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

/** News show up in a list only when someone loads it again. But what an edit hides has to leave the open one. */
export async function announceEdits({ db, emit }: System, edited: string[]) {
  if (edited.length === 0) return
  emit({ type: 'changed', topics: ['articles', 'notices'] })
  const readers = await db.all<{ userId: string }>(
    'SELECT DISTINCT user_id AS userId FROM marks WHERE muted = 1 AND article_id IN (SELECT value FROM json_each(?))',
    [JSON.stringify(edited)],
  )
  // On a server, the lists of everyone else stay as they are.
  for (const { userId } of readers) emit({ type: 'changed', topics: ['lists'], userId })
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
