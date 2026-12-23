type Words = Record<string, string>

let words: Words = {}
export let language = 'en'

/** Texts are written in English in the code. A translation is a file that maps them to another language. */
export function t(text: string, values?: Record<string, string | number>): string {
  const found = words[text] ?? text
  return values ? found.replace(/\{(\w+)\}/g, (match, key) => String(values[key] ?? match)) : found
}

/** Picks the singular or plural form: plural(3, '{n} feed', '{n} feeds'). */
export const plural = (count: number, one: string, many: string): string =>
  t(count === 1 ? one : many, { n: number(count) })

export function setWords(code: string, translation: Words): void {
  language = code
  words = translation
  document.documentElement.lang = code
}

/** Times look the way this person is used to, in the language of the app: en-DE writes 14:32 and 23 December. */
const locale = () => {
  const region = new Intl.Locale(navigator.language || 'en').maximize().region
  return region ? `${language}-${region}` : language
}

const formats = new Map<string, Intl.DateTimeFormat>()
const format = (name: string, options: Intl.DateTimeFormatOptions) => {
  const key = `${language}:${name}`
  const known = formats.get(key) ?? new Intl.DateTimeFormat(locale(), options)
  formats.set(key, known)
  return known
}

export const number = (value: number) => value.toLocaleString(locale())

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)
const daysAgo = (time: number, now: number) =>
  Math.round((startOfDay(now) - startOfDay(time)) / 86_400_000)

export const clock = (time: number) =>
  format('clock', { hour: '2-digit', minute: '2-digit' }).format(time)

/** Short enough for a row: 14:32, Yesterday, 12 Dec, 12 Dec 2024. */
export function shortTime(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0) return clock(time)
  if (days === 1) return t('Yesterday')
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear()
  return sameYear
    ? format('day', { day: 'numeric', month: 'short' }).format(time)
    : format('year', { day: 'numeric', month: 'short', year: 'numeric' }).format(time)
}

export function longTime(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days === 0) return clock(time)
  if (days === 1) return t('Yesterday, {time}', { time: clock(time) })
  return format('long', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(time)
}

export const fullDate = (time: number) =>
  format('date', { weekday: 'long', day: 'numeric', month: 'long' }).format(time)

/** The heading above a group of rows. */
export function dayName(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0) return t('Today')
  if (days === 1) return t('Yesterday')
  if (days < 7) return format('weekday', { weekday: 'long' }).format(time)
  return shortTime(time, now)
}

/** How long ago the last visit was: since 21:40, since yesterday, since Monday. */
export function since(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0) return t('since {time}', { time: clock(time) })
  if (days === 1) return t('since yesterday')
  if (days < 7)
    return t('since {time}', { time: format('weekday', { weekday: 'long' }).format(time) })
  return t('since {time}', { time: shortTime(time, now) })
}

export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (minutes < 1) return t('under 1 min')
  return minutes < 60
    ? t('{n} min', { n: minutes })
    : t('{h} h {m} min', { h: Math.floor(minutes / 60), m: minutes % 60 })
}

export function size(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
