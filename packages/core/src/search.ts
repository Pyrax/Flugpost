import type { Value } from './db.ts'

/** Shown to people and to AIs, so both know what a search can do. */
export const searchHelp =
  'Every word must appear. "a phrase", -without, one OR other, title:word, site:heise, author:, tag:, lang:de, is:unread, is:bookmarked, has:note, after:2026-12-01, before:.'

interface Term {
  not: boolean
  field?: string
  text: string
}

const fields = new Set(['title', 'site', 'author', 'tag', 'lang', 'is', 'has', 'after', 'before'])

/** Splits a search into terms that must all match. Terms in the same inner list are alternatives. */
export function readSearch(input: string): Term[][] {
  const groups: Term[][] = []
  let isAlternative = false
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
    if (!/[\p{L}\p{N}]/u.test(text)) continue
    const term: Term = { not: Boolean(minus), text, ...(isField ? { field } : {}) }
    const last = groups.at(-1)
    if (isAlternative && last) last.push(term)
    else groups.push([term])
    isAlternative = false
  }
  return groups
}

const like = (text: string) => text.replace(/[\\%_]/g, '\\$&')

/** SQL for one search. `a` and `m` are the aliases of the article and its marks, and '$user' stands for the person. */
export function searchSql(input: string, a = 'a', m = 'm'): { sql: string; params: Value[] } {
  const params: Value[] = []
  const groups = readSearch(input)
  const lastWord = groups.at(-1)?.at(-1)

  const sqlOf = (term: Term): string => {
    const { field, text } = term
    const words = text.match(/[\p{L}\p{N}]+/gu) ?? []
    // The last word may be unfinished, because the list changes while someone types.
    const phrase = `"${words.join(' ')}"${term === lastWord ? '*' : ''}`
    const starts = [`${like(text)}%`, `% ${like(text)}%`]
    const inOutlet = `${a}.feed_id IN (SELECT f.id FROM feeds f LEFT JOIN subscriptions x ON x.feed_id = f.id AND x.user_id = ?
      WHERE coalesce(x.title, f.title) LIKE ? ESCAPE '\\' OR coalesce(x.title, f.title) LIKE ? ESCAPE '\\'
      OR f.site_url LIKE ? ESCAPE '\\')`
    const outletParams = ['$user', ...starts, `%//${text.includes('.') ? '%' : ''}${like(text)}%`]
    const inFullText = `${a}.rowid IN (SELECT rowid FROM articles_fts WHERE articles_fts MATCH ?)`
    const inAiText = (what: string) =>
      `${a}.id IN (SELECT article_id FROM ai_texts WHERE user_id = ? AND hidden = 0 AND ${what} LIKE ? ESCAPE '\\')`
    switch (field) {
      case 'title':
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
        const time = Date.parse(text)
        if (Number.isNaN(time)) return '1 = 1'
        params.push(time)
        return `${a}.published_at ${field === 'after' ? '>=' : '<'} ?`
      }
      default:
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
