import { breathe } from '../breathe.ts'
import type { SharedFile } from '../clouds/types.ts'
import { inFolder } from '../connecting.ts'
import type { Context } from '../context.ts'
import { runAll, type Statement } from '../db.ts'
import type { FilePlace } from '../exchange.ts'
import { datedStatements, replaceWhole } from '../loading.ts'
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
  await inTurn(context, 'texts', async () => {
    await readIndexes(context, place, bundles)
    await noteEdits(context)
  })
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
  const text = await inFolder(context, place, (folder) => folder.read(file))
  // The other device has just put its small files together, and the next look finds the new one.
  if (text === undefined) return 0
  const rows = lacking.filter((row) => row.file === key)
  return store(context, rows, new Map(await unpack('texts', text)))
}

/**
 * The news tell since when these articles are as they are here, see take.ts. So a text that came before them may well be
 * from after the last edit, and so may word that the website has no more. Then nobody has to ask it for that.
 */
async function noteEdits({ db, userId }: Context): Promise<void> {
  const rows = await db.all<{ id: string; html: string; at: number }>(
    `SELECT id, full_content AS html, full_at AS at FROM articles INDEXED BY articles_whole
      WHERE full_at >= outdated_at AND full_outdated = 1 AND full_content IS NOT NULL`,
  )
  await runAll(db, [
    ...rows.map(({ id, html, at }) => datedStatements(id, html, at)),
    {
      sql: `UPDATE articles SET is_whole = 1 FROM shared_texts t WHERE t.user_id = ? AND t.print = ''
        AND articles.id = t.article_id AND is_whole = 0 AND full_content IS NULL AND t.at >= ifnull(outdated_at, 0)`,
      params: [userId],
    },
  ])
}

/** The latest text of each article, where the one here is older and another one. */
async function findLacking({ db, userId }: Context): Promise<Row[]> {
  const rows = await db.all<Row>(
    // An article may still be on its way, because it comes with the news.
    `SELECT t.file, t.article_id AS id, t.at, t.print, a.full_content AS html,
        iif(a.outdated_at > t.at, a.content, NULL) AS edited
      FROM shared_texts t CROSS JOIN articles a ON a.id = t.article_id
      WHERE t.user_id = ? AND t.print <> '' AND (a.full_content IS NULL OR t.at > ifnull(a.full_at, 0))
      ORDER BY ${bestFirst}`,
    [userId],
  )
  const lacking: Row[] = []
  const seen = new Set<string>()
  const same: Statement[][] = []
  for (const row of rows) {
    const { id, at, print, html, edited } = row
    if (seen.has(id)) continue
    seen.add(id)
    await breathe()
    if (html === null || print !== printOf(html)) lacking.push(row)
    // The one here is as new.
    else same.push(datedStatements(id, html, at, edited))
  }
  await runAll(db, same)
  return lacking
}

async function store(context: Context, rows: Row[], texts: Map<string, string>): Promise<number> {
  const { db, userId, changed } = context
  const statements: Statement[][] = []
  let taken = 0
  for (const { id, file, at, html, edited } of rows) {
    const text = texts.get(id)
    if (text !== undefined && html === null) {
      statements.push(datedStatements(id, text, at, edited))
      taken++
    } else if (text !== undefined && (await replaceWhole(context, id, text, at))) taken++
    // The index was wrong, or the text here is better. Another device may have a better one than that.
    else {
      const sql = 'DELETE FROM shared_texts WHERE user_id = ? AND article_id = ? AND file = ?'
      statements.push([{ sql, params: [userId, id, file] }])
    }
  }
  await runAll(db, statements)
  if (taken > 0) changed('articles')
  return taken
}
