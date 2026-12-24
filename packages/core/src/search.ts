import type { Statement, Value } from './db.ts'

/** Shown to people and to AIs, so both know what a search can do. */
export const searchHelp =
  'Every word must appear. "a phrase", -without, one OR other, title:word, site:heise, author:, tag:, lang:de, folder:, is:unread, is:bookmarked, has:note, after:2026-12-01, before:, also after:yesterday or after:week.'

interface Term {
  not: boolean
  field?: string
  text: string
  /** In quotation marks, so nothing may follow the last word. */
  isPhrase?: boolean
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
export function readSearch(input: string): Term[][] {
  const groups: Term[][] = []
  let isAlternative = false
  let isExcluded = false
  for (const [, minus, name, phrase, word] of input.matchAll(
    /(-)?(?:([a-z]+):)?(?:"([^"]*)"|([^\s"]+))/giu,
  )) {
    const field = name?.toLowerCase()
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
      text,
      ...(isField ? { field } : {}),
      ...(phrase ? { isPhrase: true } : {}),
    }
    const last = groups.at(-1)
    if (isAlternative && last) last.push(term)
    else groups.push([term])
    isAlternative = false
    isExcluded = false
  }
  return groups
}

const days: Record<string, number> = { today: 0, yesterday: 1, week: 7, month: 30, year: 365 }

/** A date such as 2026-12-01, or a word such as yesterday. */
function dayOf(text: string): number {
  const back = days[text.toLowerCase()]
  if (back === undefined) return Date.parse(text)
  const day = new Date()
  day.setHours(0, 0, 0, 0)
  return day.getTime() - back * 86_400_000
}

const like = (text: string) => text.replace(/[\\%_]/g, '\\$&')

/** Whether a search can only find what the person kept. That stays, also after its feed is gone. */
export const findsOnlyKept = (input: string) =>
  readSearch(input).some((group) =>
    group.every(
      ({ field, not, text }) =>
        !not &&
        ((field === 'is' && !/^(?:un)?read$/i.test(text)) ||
          (field === 'has' && !/^image|photo/i.test(text))),
    ),
  )

/** SQL for one search. `a` and `m` are the aliases of the article and its marks, and '$user' stands for the person. */
export function searchSql(input: string, a = 'a', m = 'm'): { sql: string; params: Value[] } {
  const params: Value[] = []
  const groups = readSearch(input)
  const lastWord = groups.at(-1)?.at(-1)

  const sqlOf = (term: Term): string => {
    const { field, text } = term
    const words = text.match(/[\p{L}\p{N}]+/gu) ?? []
    // The last word may be unfinished, because the list changes while someone types.
    const phrase = `"${words.join(' ')}"${term === lastWord && !term.isPhrase ? '*' : ''}`
    const starts = [`${like(text)}%`, `% ${like(text)}%`]
    const inOutlet = `${a}.feed_id IN (SELECT f.id FROM feeds f LEFT JOIN subscriptions x ON x.feed_id = f.id AND x.user_id = ?
      WHERE coalesce(x.title, f.title) LIKE ? ESCAPE '\\' OR coalesce(x.title, f.title) LIKE ? ESCAPE '\\'
      OR f.site_url LIKE ? ESCAPE '\\')`
    const outletParams = ['$user', ...starts, `%//${text.includes('.') ? '%' : ''}${like(text)}%`]
    const inFullText = `${a}.rowid IN (SELECT rowid FROM articles_fts WHERE articles_fts MATCH ?)`
    // The index knows only letters and digits, so C++, C# and emoji are looked up in the text itself.
    const hasSigns = words.length === 0 || /[\p{L}\p{N}][+#]/u.test(text)
    const inText = (columns: string) => `${columns} LIKE ? ESCAPE '\\'`
    const inAiText = (what: string) =>
      `${a}.id IN (SELECT article_id FROM ai_texts WHERE user_id = ? AND hidden = 0 AND ${what} LIKE ? ESCAPE '\\')`
    switch (field) {
      case 'folder':
        params.push('$user', `%${like(text)}%`)
        return `${a}.feed_id IN (SELECT y.feed_id FROM subscriptions y JOIN folders g ON g.id = y.folder_id
          WHERE y.user_id = ? AND y.deleted = 0 AND g.name LIKE ? ESCAPE '\\')`
      case 'title':
        if (hasSigns) {
          params.push(`%${like(text)}%`)
          return inText(`${a}.title`)
        }
        params.push(`title : ${phrase}`, '$user', `%${like(text)}%`)
        return `(${inFullText} OR ${inAiText('title')})`
      case 'site':
        params.push(...outletParams)
        return inOutlet
      case 'author':
        params.push(`%${like(text)}%`)
        return `ifnull(${a}.author, '') LIKE ? ESCAPE '\\'`
      case 'tag':
        params.push(`%"${like(text)}%`)
        return `${a}.tags LIKE ? ESCAPE '\\'`
      case 'lang':
        params.push(`${like(text)}%`)
        return `ifnull(${a}.lang, '') LIKE ? ESCAPE '\\'`
      case 'is':
        return /^unread$/i.test(text)
          ? `ifnull(${m}.read, 0) = 0`
          : /^read$/i.test(text)
            ? `${m}.read = 1`
            : `${m}.bookmarked_at IS NOT NULL`
      case 'has':
        return /^image|photo/i.test(text) ? `${a}.image_url IS NOT NULL` : `${m}.note IS NOT NULL`
      case 'after':
      case 'before': {
        const time = dayOf(text)
        // A date nobody understands finds nothing, instead of pretending that it was looked at.
        if (Number.isNaN(time)) return '1 = 0'
        params.push(time)
        return `${a}.published_at ${field === 'after' ? '>=' : '<'} ?`
      }
      default:
        if (hasSigns) {
          if (words.length > 0) params.push(`"${words.join(' ')}"`)
          params.push(`%${like(text)}%`)
          return `(${words.length > 0 ? `${inFullText} AND ` : ''}${inText(`(${a}.title || ' ' || ${a}.excerpt || ' ' || ${a}.content)`)})`
        }
        params.push(phrase, ...outletParams, '$user', `%${like(text)}%`)
        return `(${inFullText} OR ${inOutlet} OR ${inAiText("ifnull(title, '') || ' ' || ifnull(excerpt, '')")})`
    }
  }

  const sql = groups
    .map(
      (group) =>
        `(${group.map((term) => (term.not ? `NOT ifnull(${sqlOf(term)}, 0)` : sqlOf(term))).join(' OR ')})`,
    )
    .join(' AND ')
  return { sql, params }
}

/** Whoever stores an article also has to tell the index, or a search never finds it. */
export const indexStatement = (
  id: string,
  title: string,
  excerpt: string,
  text: string,
): Statement => ({
  sql: `INSERT INTO articles_fts (rowid, title, excerpt, content)
    SELECT rowid, ?, ?, ? FROM articles WHERE id = ? AND rowid NOT IN (SELECT rowid FROM articles_fts WHERE rowid = articles.rowid)`,
  params: [title, excerpt, text.slice(0, 50_000), id],
})
