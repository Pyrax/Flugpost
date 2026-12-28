import { breathe } from '../breathe.ts'
import type { SharedFile } from '../clouds/types.ts'
import { inFolder } from '../connecting.ts'
import { countWords, htmlToText } from '../content/text.ts'
import type { Context } from '../context.ts'
import { runAll, type Statement } from '../db.ts'
import type { FilePlace } from '../exchange.ts'
import { oldStatement, replaceWhole } from '../loading.ts'
import { indexAgainStatement } from '../search.ts'
import { inTurn } from '../turns.ts'
import { bestFirst, printOf, readIndexes } from './indexes.ts'
import type { Bundle } from './names.ts'
import { unpack } from './pack.ts'

interface Row {
  file: string
  id: string
  at: number
  print: string
  /** The whole text that this browser has. */
  html: string | null
  htmlAt: number | null
  /** What the feed sends since an edit that came after the text in the storage. */
  edited: string | null
}

/**
 * Takes the whole articles that this browser lacks, or of which another device has a later text. The indexes tell which
 * those are, so a file without any of them is never loaded. With an `id`, only the file with this article comes. Returns
 * how many came.
 */
export async function takeTexts(
  context: Context,
  place: FilePlace,
  bundles: Bundle[],
  id?: string,
): Promise<number> {
  if (!(await inTurn(context, 'texts', () => readIndexes(context, place, bundles)))) return 0
  const files = new Map(bundles.map((bundle) => [bundle.key, bundle.texts]))
  let taken = 0
  while (true) {
    // Each file has its own turn, so that whoever opens an article does not wait for all of them.
    const came = await inTurn(context, 'texts', () => takeFile(context, place, files, id))
    taken += came ?? 0
    if (came === undefined || id) return taken
  }
}

/** Takes the newest of these files that has something for this browser. Undefined when there is none. */
async function takeFile(
  context: Context,
  place: FilePlace,
  files: Map<string, SharedFile | undefined>,
  id?: string,
): Promise<number | undefined> {
  const lacking = await findLacking(context)
  const key = lacking.find((row) => files.get(row.file) && (!id || row.id === id))?.file ?? ''
  const file = files.get(key)
  if (!file) return undefined
  // Nobody asks for it twice, whatever becomes of it.
  files.delete(key)
  const text = await inFolder(context, place, async (folder) => ({ is: await folder.read(file) }))
  // The person has chosen another storage.
  if (!text) return undefined
  // The other device has just put its small files together, and the next look finds the new one.
  if (text.is === undefined) return 0
  const rows = lacking.filter((row) => row.file === key)
  return store(context, rows, new Map(await unpack('texts', text.is)))
}

/**
 * The news tell since when these articles are as they are here, see take.ts. So a text or word that came before them may
 * well be from after the last edit.
 */
export async function noteEdits({ db, userId }: Context, ids: string[]): Promise<void> {
  if (ids.length === 0) return
  const list = JSON.stringify(ids)
  const rows = await db.all<{ id: string; html: string; at: number }>(
    `SELECT a.id, a.full_content AS html, a.full_at AS at FROM json_each(?) j JOIN articles a ON a.id = j.value
      WHERE a.full_content IS NOT NULL AND a.full_outdated = 1 AND a.full_at >= a.outdated_at`,
    [list],
  )
  await runAll(db, [
    ...rows.map(({ id, html, at }) => currentStatement(id, html, at)),
    {
      sql: `UPDATE articles SET is_whole = 1 FROM json_each(?) j
          JOIN shared_texts t ON t.user_id = ? AND t.article_id = j.value AND t.print = ''
        WHERE articles.id = t.article_id AND is_whole = 0 AND full_content IS NULL AND t.at >= articles.outdated_at`,
      params: [list, userId],
    },
  ])
}

/** The best text of each article that is not the one here. */
async function findLacking(context: Context): Promise<Row[]> {
  const { db, userId } = context
  const rows = await db.all<Row>(
    // An article may still be on its way, because it comes with the news.
    `SELECT t.file, t.article_id AS id, t.at, t.print, a.full_content AS html, a.full_at AS htmlAt,
        iif(a.outdated_at > t.at, a.content, NULL) AS edited
      FROM shared_texts t CROSS JOIN articles a ON a.id = t.article_id
      WHERE t.user_id = ? AND t.done = 0 ORDER BY ${bestFirst}`,
    [userId],
  )
  const lacking: Row[] = []
  const seen = new Set<string>()
  const settled: Statement[][] = []
  for (const row of rows) {
    if (seen.has(row.id)) continue
    seen.add(row.id)
    await breathe()
    if (row.print === '') settled.push(noteWhole(context, row))
    else if (row.html === null) lacking.push(row)
    else if (row.at > (row.htmlAt ?? 0) && row.print !== printOf(row.html)) lacking.push(row)
    else settled.push(finish(context, row, row.html))
  }
  await runAll(db, settled)
  return lacking
}

/** From now on, this text and all older ones of the article are of no interest here. */
const doneStatement = ({ userId }: Context, { id, at }: Row) => ({
  sql: 'UPDATE shared_texts SET done = 1 WHERE user_id = ? AND article_id = ? AND at <= ?',
  params: [userId, id, at],
})

/** The website has no more than what the feed sent, unless it was edited since then. Nobody has to ask it for that. */
const noteWhole = (context: Context, row: Row): Statement[] => [
  doneStatement(context, row),
  {
    sql: 'UPDATE articles SET is_whole = 1 WHERE id = ? AND full_content IS NULL AND ifnull(outdated_at, 0) <= ?',
    params: [row.id, row.at],
  },
]

/** The text that is here counts from then on. After an edit, the words were those of the teaser. */
const currentStatement = (id: string, html: string, at: number): Statement => ({
  sql: 'UPDATE articles SET full_at = ?, full_outdated = 0, words = ? WHERE id = ?',
  params: [at, countWords(htmlToText(html)), id],
})

/** The storage has an older text, or the same one. If that was loaded later, the one here is as new. */
const finish = (context: Context, row: Row, html: string): Statement[] => [
  doneStatement(context, row),
  ...(row.at <= (row.htmlAt ?? 0)
    ? []
    : [
        row.edited === null
          ? currentStatement(row.id, html, row.at)
          : oldStatement(row.id, row.edited, row.at),
      ]),
]

async function store(context: Context, rows: Row[], texts: Map<string, string>): Promise<number> {
  let taken = 0
  const news = rows.flatMap((row) => {
    const html = texts.get(row.id)
    // Whoever wrote the index was wrong. Another device may have it as well.
    if (html === undefined)
      return [
        {
          sql: 'UPDATE shared_texts SET done = 1 WHERE user_id = ? AND article_id = ? AND file = ?',
          params: [context.userId, row.id, row.file],
        },
      ]
    if (row.html !== null) return []
    taken++
    const text = htmlToText(html)
    return [
      [
        {
          // It may be from before an edit.
          sql: `UPDATE articles SET full_content = ?, words = iif(ifnull(outdated_at, 0) > ?, words, ?),
              full_outdated = iif(ifnull(outdated_at, 0) > ?, 1, 0), full_at = ?
            WHERE id = ? AND full_content IS NULL`,
          params: [html, row.at, countWords(text), row.at, row.at, row.id],
        },
        indexAgainStatement(row.id, text),
        doneStatement(context, row),
      ],
    ]
  })
  await runAll(context.db, news)
  for (const row of rows) {
    const html = texts.get(row.id)
    if (html === undefined || row.html === null) continue
    await replaceWhole(context, row.id, html, row.at)
    await context.db.batch([doneStatement(context, row)])
    taken++
  }
  if (taken > 0) context.changed('articles')
  return taken
}
