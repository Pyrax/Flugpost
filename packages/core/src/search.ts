import { hasDense } from './content/dense.ts'
import { hasSigns, type Sought } from './content/note.ts'
import { beginning, readable } from './content/text.ts'
import { type Context, UserError } from './context.ts'
import { first, type Put, type Statement } from './db.ts'

/** Shown to people and to AIs, so both know what a search can do. */
export const searchHelp =
  'Every word must appear. "a phrase", -without, one OR other, title:word, site:heise, author:, tag:, lang:de, folder:, is:unread, is:bookmarked, has:note, after:2026-12-01, before:, also after:yesterday or after:week.'

interface Term {
  not: boolean
  field?: string
  text: string
  /** In quotation marks, so nothing may follow the last word. */
  isPhrase: boolean
}

const fields = new Set([
  'title',
  'site',
  'folder',
  'author',
  'tag',
  'lang',
  'is',
  'has',
  'after',
  'before',
])

/** Splits a search into terms that must all match. Terms in the same inner list are alternatives. */
function readSearch(input: string): Term[][] {
  const groups: Term[][] = []
  let isAlternative = false
  let isExcluded = false
  for (const [, minus, name, phrase, word] of readable(input).matchAll(
    /(-)?(?:([a-z]+):)?(?:"([^"]*)"|([^\s"]+))/giu,
  )) {
    const typed = name?.toLowerCase()
    const field = typed && (otherNames[typed] ?? typed)
    const isField = field !== undefined && fields.has(field)
    // An address or a time has a colon too, but no field.
    const text = phrase ?? (field && !isField ? `${name}:${word}` : (word ?? ''))
    if (!phrase && !name && word === 'OR') {
      isAlternative = groups.length > 0
      continue
    }
    if (!phrase && !name && word === 'NOT') {
      isExcluded = true
      continue
    }
    if (!/[\p{L}\p{N}\p{Extended_Pictographic}]/u.test(text)) continue
    const term: Term = {
      not: Boolean(minus) || isExcluded,
      field: isField ? field : undefined,
      text,
      isPhrase: Boolean(phrase),
    }
    const last = groups.at(-1)
    if (isAlternative && last) last.push(term)
    else groups.push([term])
    isAlternative = false
    isExcluded = false
  }
  return groups
}

/** What other readers call them. */
const otherNames: Record<string, string> = { feed: 'site', intitle: 'title' }

const days: Record<string, number> = { today: 0, yesterday: 1, week: 7, month: 30, year: 365 }

/**
 * When the day begins that a date such as 2026-12-01 or 1.12.2026 means, a month such as 2026-12, or a word such as
 * yesterday. JavaScript would take 1.12.2026 for the 12th of January, and 2026-12-01 for a day in London.
 */
export function dayOf(text: string): number {
  const back = days[text.toLowerCase()]
  if (back !== undefined) {
    const now = new Date()
    return new Date(now.getFullYear(), now.getMonth(), now.getDate() - back).getTime()
  }
  // Programs and assistants write the time as well.
  if (/^\d{4}-\d\d-\d\dT/.test(text)) return Date.parse(text)
  const date = text.replace(/^(\d\d?)\.(\d\d?)\.(\d{4})$/, '$3-$2-$1')
  if (!/^\d{4}(?:-\d\d?){0,2}$/.test(date)) return Number.NaN
  const [year = 0, month = 1, day = 1] = date.split('-').map(Number)
  const start = new Date(year, month - 1, day)
  // The 31st of November would be in December.
  return start.getMonth() === month - 1 ? start.getTime() : Number.NaN
}

const plain = (text: string) => text.toLowerCase().replace(/[^\p{L}\p{N}]/gu, ' ')

/**
 * What does not exist finds nothing, and an AI would tell the person that there are no such articles. People see the
 * reason below their empty list.
 */
export async function assertThere(
  { db, userId }: Context,
  { feedId, folderId, query = '' }: { feedId?: string; folderId?: string; query?: string },
): Promise<void> {
  const folders = await db.all<{ id: string; name: string }>(
    'SELECT id, name FROM folders WHERE user_id = ? AND deleted = 0',
    [userId],
  )
  if (folderId && !folders.some(({ id }) => id === folderId))
    throw new UserError(`None of the folders has the id ${folderId}. Look it up first.`)
  // What others on this server follow is nobody's business. A bookmark may be from a feed that was never followed here.
  const ofPerson = `SELECT 1 FROM subscriptions WHERE user_id = ? AND feed_id = ? UNION ALL
    SELECT 1 FROM articles a JOIN marks m ON m.article_id = a.id WHERE m.user_id = ? AND a.feed_id = ? LIMIT 1`
  if (feedId && !(await first(db, ofPerson, [userId, feedId, userId, feedId])))
    throw new UserError(`None of the feeds has the id ${feedId}. Look it up first.`)
  for (const { field, text } of readSearch(query).flat()) {
    if (field === 'folder' && !folders.some(({ name }) => plain(name).includes(plain(text))))
      throw new UserError(`There is no folder called “${text}”. Look up its name first.`)
    if ((field === 'after' || field === 'before') && Number.isNaN(dayOf(text)))
      throw new UserError('Write a date such as 2026-12-01, or yesterday, week or month.')
  }
}

/** What `has:` asks for is a picture, or else a note. */
const isForImage = (text: string) => /^image|photo/i.test(text)

/** Whether a search can only find what the person kept. That stays, also after its feed is gone. */
export const findsOnlyKept = (input: string) =>
  readSearch(input).some((group) =>
    group.every(
      ({ field, not, text }) =>
        !not &&
        ((field === 'is' && !/^(?:un)?read$/i.test(text)) ||
          (field === 'has' && !isForImage(text))),
    ),
  )

/** What a search looks for in the notes, and whether it asks for all that have one. */
export function soughtInNotes(input: string): { words: Sought[]; isForAll: boolean } {
  const terms = readSearch(input).flat()
  const last = terms.at(-1)
  return {
    words: terms
      .filter(({ not, field }) => !not && !field)
      .map((term) => ({ text: term.text, isUnfinished: term === last && !term.isPhrase })),
    isForAll: terms.some(({ not, field, text }) => !not && field === 'has' && !isForImage(text)),
  }
}

/** SQL for one search. `a` and `m` are the aliases of the article and its marks. */
export function searchSql(input: string, userId: string, put: Put, a: string, m: string): string {
  const groups = readSearch(input)
  const lastWord = groups.at(-1)?.at(-1)
  const sqlOf = (term: Term) => {
    // The last word may be unfinished, because the list changes while someone types.
    const sql = termSql(term, term === lastWord && !term.isPhrase, userId, put, a, m)
    return term.not ? `NOT ifnull(${sql}, 0)` : sql
  }
  return groups.map((group) => `(${group.map(sqlOf).join(' OR ')})`).join(' AND ')
}

/** SQLite only knows from A to Z which capital belongs to which small letter. With any other, it looks for each way. */
function waysToWrite(text: string): string[] {
  const small = text.replace(/\P{ASCII}/gu, (letter) => letter.toLowerCase())
  const inCapitals = text.replace(/\P{ASCII}/gu, (letter) => letter.toUpperCase())
  const withCapitals = small.replace(/(?<!\p{L})\P{ASCII}/gu, (letter) => letter.toUpperCase())
  return [...new Set([text, small, inCapitals, withCapitals])]
}

function termSql(
  { field, text }: Term,
  isUnfinished: boolean,
  userId: string,
  put: Put,
  a: string,
  m: string,
): string {
  // For the index, an apostrophe or a hyphen is like a space, however it is written.
  const part = text.replace(/[\\%_]/g, '\\$&').replace(/['‘’´`\u2010\u2011-]/g, '_')
  const words = text.match(/[\p{L}\p{N}]+/gu) ?? []
  const phrase = `"${words.join(' ')}"${isUnfinished ? '*' : ''}`
  // It takes a whole sentence without spaces for one word, so it does not help to find what stands inside.
  const isUnknown = words.length === 0 || hasDense(text)

  const like = (what: string, pattern: string) =>
    `(${waysToWrite(pattern)
      .map((way) => `${what} LIKE ${put(way)} ESCAPE '\\'`)
      .join(' OR ')})`
  const inFullText = (query: string) =>
    `+${a}.rowid IN (SELECT rowid FROM articles_fts WHERE articles_fts MATCH ${put(query)})`
  const inAiText = (what: string) =>
    `+${a}.id IN (SELECT article_id FROM ai_texts WHERE user_id = ${put(userId)} AND hidden = 0 AND ${like(what, `%${part}%`)})`
  const outlet = 'coalesce(x.title, f.title)'
  const inOutlet = () =>
    `+${a}.feed_id IN (SELECT f.id FROM feeds f LEFT JOIN subscriptions x ON x.feed_id = f.id AND x.user_id = ${put(userId)}
      WHERE ${like(outlet, `${isUnknown ? '%' : ''}${part}%`)} OR ${like(outlet, `% ${part}%`)}
      OR ${like('f.site_url', `%//${text.includes('.') ? '%' : ''}${part}%`)})`

  switch (field) {
    case 'folder':
      return `+${a}.feed_id IN (SELECT y.feed_id FROM subscriptions y JOIN folders g ON g.id = y.folder_id
        WHERE y.user_id = ${put(userId)} AND y.deleted = 0 AND ${like('g.name', `%${part}%`)})`
    case 'title':
      return `(${hasSigns(text) || isUnknown ? like(`${a}.title`, `%${part}%`) : inFullText(`title : ${phrase}`)} OR ${inAiText('title')})`
    case 'site':
      return inOutlet()
    case 'author':
      return like(`ifnull(${a}.author, '')`, `%${part}%`)
    case 'tag':
      return like(`${a}.tags`, `%"${part}%`)
    case 'lang':
      return like(`ifnull(${a}.lang, '')`, `${part}%`)
    case 'is':
      if (/^unread$/i.test(text)) return `ifnull(${m}.read, 0) = 0`
      return /^read$/i.test(text) ? `${m}.read = 1` : `${m}.bookmarked_at IS NOT NULL`
    case 'has':
      return isForImage(text) ? `${a}.image_url IS NOT NULL` : `${m}.note IS NOT NULL`
    case 'after':
    case 'before': {
      const time = dayOf(text)
      // A date nobody understands finds nothing, instead of pretending that it was looked at.
      if (Number.isNaN(time)) return '1 = 0'
      return `${a}.published_at ${field === 'after' ? '>=' : '<'} ${put(time)}`
    }
  }
  const inNote = (condition: string) =>
    `+${a}.id IN (SELECT article_id FROM notes_fts WHERE ${condition} AND user_id = ${put(userId)})`
  const inNoteText = () => inNote(like('note', `%${part}%`))
  const texts = `${a}.title || ' ' || ${a}.excerpt || ' ' || ${a}.content || ifnull(${a}.full_content, '')`
  const inText = () => like(`(${texts})`, `%${part}%`)
  if (hasSigns(text) && !isUnknown)
    return `(${inFullText(`"${words.join(' ')}"`)} AND ${inText()} OR ${inNoteText()})`
  const inWords = () => `${inFullText(phrase)} OR ${inNote(`notes_fts MATCH ${put(phrase)}`)}`
  return `(${isUnknown ? `${inText()} OR ${inNoteText()}` : inWords()} OR ${inOutlet()} OR ${inAiText("ifnull(title, '') || ' ' || ifnull(excerpt, '')")})`
}

/**
 * Whoever stores an article also has to tell the index, or a search never finds it. The text of one that is gone goes to
 * the number 0, which no article has. A "select" would make SQLite write the index to the disk for each article by
 * itself, which takes twice as long.
 */
export const indexStatement = (
  id: string,
  title: string,
  excerpt: string,
  text: string,
): Statement => ({
  sql: `INSERT OR REPLACE INTO articles_fts (rowid, title, excerpt, content)
    VALUES (ifnull((SELECT n FROM articles WHERE id = ?), 0), ?, ?, ?)`,
  params: [id, title, excerpt, beginning(text, 50_000)],
})

/**
 * The same for one that is here already and got its teaser or its whole text later. With `at`, only when its whole text
 * is the one from that time.
 */
export const indexAgainStatement = (
  id: string,
  text: string,
  at: number | null = null,
): Statement => ({
  sql: `INSERT OR REPLACE INTO articles_fts (rowid, title, excerpt, content)
    SELECT n, title, excerpt, ? FROM articles WHERE id = ? AND (? IS NULL OR full_at = ?)`,
  params: [beginning(text, 50_000), id, at, at],
})

/** The same for one that may not be there, or that has another text there. */
export const indexMissingStatement = (
  id: string,
  title: string,
  excerpt: string,
  text: string,
): Statement => ({
  sql: `INSERT INTO articles_fts (rowid, title, excerpt, content)
    SELECT rowid, ?, ?, ? FROM articles WHERE id = ? AND rowid NOT IN (SELECT rowid FROM articles_fts WHERE rowid = articles.rowid)`,
  params: [title, excerpt, beginning(text, 50_000), id],
})
