/** The languages that people may write into the settings, and feeds into their files. */
const codes =
  'en de fr es it pt nl pl da sv no nb nn cs sk sl hr sr bs mk bg ro hu fi et lv lt is ga cy eu ca gl af el tr ru uk be ka hy az kk uz he ar fa ur hi bn pa gu mr ta te kn ml si ne th lo km my vi id ms tl sw am zh ja ko sq eo mt lb fo fy gd ha so yo ig zu xh rw mg'.split(
    ' ',
  )

/** Names that people use and that browsers do not know. */
const others: Record<string, string> = {
  castellano: 'es',
  castilian: 'es',
  farsi: 'fa',
  flemish: 'nl',
  vlaams: 'nl',
  hochdeutsch: 'de',
  bokmal: 'no',
  nynorsk: 'no',
  tagalog: 'tl',
  mandarin: 'zh',
  简体中文: 'zh',
  繁體中文: 'zh',
  正體中文: 'zh',
}

/** Without accents, because many people leave them out. */
const plain = (name: string) => name.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().trim()

/** The language itself, without a country. Both ways to write Norwegian are one here. */
export const baseOf = (code: string) =>
  code
    .toLowerCase()
    .replace(/[-_].*/s, '')
    .replace(/^n[bn]$/, 'no')
    .replace(/^fil$/, 'tl')

let known: Map<string, string> | undefined

/** What languages are called in themselves and in some big ones. */
function names(): Map<string, string> {
  if (known) return known
  known = new Map()
  const add = (name: string | undefined, code: string) => {
    if (name && !known?.has(plain(name))) known?.set(plain(name), baseOf(code))
  }
  for (const shownIn of ['', 'en', 'de', 'fr', 'es', 'it', 'pt', 'nl', 'pl']) {
    const inOne = shownIn && new Intl.DisplayNames([shownIn], { type: 'language' })
    for (const code of codes)
      add((inOne || new Intl.DisplayNames([code], { type: 'language' })).of(code), code)
  }
  for (const [name, code] of Object.entries(others)) add(name, code)
  return known
}

/** The language of a name such as "Deutsch" or "German", or of a code. Nothing for "Plain English". */
export const codeOfName = (name: string): string | undefined =>
  codes.includes(plain(name)) ? baseOf(plain(name)) : names().get(plain(name))

/** The language in the words of a person, such as "Brazilian Portuguese", "de-AT" or "English (US)". */
export function codeOf(language: string): string | undefined {
  const text = plain(language)
  const [, tag = ''] = /^([a-z]{2})[-_][a-z0-9_-]+$/.exec(text) ?? []
  if (codes.includes(tag)) return baseOf(tag)
  // Two letters in between are a country or a word such as "de" in "Español de México".
  const words = text.split(/[^\p{L}]+/u).filter((word) => word.length > 2 || /[^a-z]/.test(word))
  return (
    codeOfName(language) ??
    words.map((word) => names().get(word)).find((code) => code !== undefined)
  )
}
