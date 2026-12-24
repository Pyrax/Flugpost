const languages = ['en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl', 'ja', 'zh']

/** Chinese, Japanese and Thai have no spaces, so there a number is a word of its own. */
const dense =
  '(?=\\p{L})[\\p{Script=Han}\\p{Script=Hiragana}\\p{Script=Katakana}\\p{Script=Thai}ー]'
const word = new RegExp(`(?:${dense})+|(?:(?!${dense})[\\p{L}\\p{N}])+`, 'gu')
export const wordsOf = (text: string): string[] =>
  text.normalize('NFKC').toLowerCase().match(word) ?? []

export const hasNumber = (text: string): boolean => /\p{N}/u.test(text)

/** "3 hours" and "5 hours" have the same shape. */
const shapeOf = (word: string) => word.replace(/\p{N}+/gu, '#')

/** What websites write in other words than the browser would. "5 min" and the like also stand alone. */
const more = `just now|moments ago|a minute ago|an hour ago|a day ago|5m ago|5 m ago|5 mins ago|5h ago|5 h ago|5 hrs ago|5d ago
  |5 d ago|5 min|5min|5 mins|5 h|5h|5 hr|5 hrs|5 std|gerade eben|soeben|vor einer minute|vor einer stunde|vor einem tag
  |à l'instant|il y a une minute|il y a une heure|ahora mismo|hace una hora|proprio ora|un'ora fa|agora mesmo|há uma hora
  |zojuist|een uur geleden|przed chwilą|godzinę temu|たった今|刚刚`

/** What stands within a date or around it. */
const around = new Set(
  wordsOf('at um à a de del of om o alle às den le am on pm uhr h st nd rd th'),
)

interface Times {
  /** "# hours ago", "yesterday" and the like as words, by the first of them, the longest first. */
  spans: Map<string, string[][]>
  /** Months and days of the week. */
  names: Set<string>
}

/** How the browser says it for a few numbers, which gives all the forms that a language has for them. */
function* spansIn(language: string): Generator<string> {
  for (const style of ['long', 'short', 'narrow'] as const) {
    const said = new Intl.RelativeTimeFormat(language, { style, numeric: 'auto' })
    const counted = new Intl.RelativeTimeFormat(language, { style })
    for (const unit of ['second', 'minute', 'hour', 'day', 'week', 'month', 'year'] as const) {
      for (const value of [0, -1, -2]) yield said.format(value, unit)
      for (const value of [-1, -2, -5]) yield counted.format(value, unit)
    }
  }
}

/** The names of all months and days of the week, and what a language puts between them and the numbers. */
function* namesIn(language: string): Generator<string> {
  for (const width of ['long', 'short'] as const) {
    const date = new Intl.DateTimeFormat(language, {
      weekday: width,
      year: 'numeric',
      month: width,
      day: 'numeric',
      timeZone: 'UTC',
    })
    // These twelve days have every month and every day of the week.
    for (let month = 0; month < 12; month++) yield date.format(Date.UTC(2024, month, month + 1))
  }
}

let known: Times | undefined

function times(): Times {
  if (known) return known
  const phrases = [...more.split('|'), ...languages.flatMap((language) => [...spansIn(language)])]
  const spans = new Set(phrases.map((phrase) => wordsOf(phrase).map(shapeOf).join(' ')))
  const names = languages.flatMap((language) => [...namesIn(language)]).flatMap(wordsOf)
  const lists = [...spans].map((span) => span.split(' ')).sort((a, b) => b.length - a.length)
  known = {
    spans: Map.groupBy(lists, ([first = '']) => first),
    names: new Set(names.filter((name) => !hasNumber(name) && !around.has(name))),
  }
  return known
}

/**
 * Which of these words only say when something was: a date, or how long ago. A month or a day of the week needs a number
 * beside it, because many short ones are also other words, unless `isStamp` says that the line is about nothing else.
 */
export function timesIn(words: string[], isStamp = false): boolean[] {
  const { spans, names } = times()
  const shapes = words.map(shapeOf)
  const found = words.map(() => false)
  const mark = (start: number, end: number) => found.fill(true, start, end)
  for (let at = 0; at < words.length; at++) {
    const span = spans
      .get(shapes[at] as string)
      ?.find((span) => span.every((word, index) => word === shapes[at + index]))
    if (!span) continue
    mark(at, at + span.length)
    at += span.length - 1
  }
  for (let start = 0; start < words.length; start++) {
    let [end, hasName, hasDigits] = [start, false, isStamp]
    for (; end < words.length; end++) {
      const word = words[end] as string
      const isName = names.has(word)
      if (!isName && !around.has(word) && !hasNumber(word)) break
      hasName ||= isName
      hasDigits ||= hasNumber(word)
    }
    if (hasName && hasDigits) mark(start, end)
    start = end
  }
  return found
}
