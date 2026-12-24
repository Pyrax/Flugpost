type Words = Record<string, string>

let words: Words = {}
export let language = 'en'

/** Texts are written in English in the code. A translation is a file that maps them to another language. */
export function t(text: string, values?: Record<string, string | number>): string {
  const found = words[text] ?? text
  if (!values) return found
  return found.replace(/\{(\w+)\}/g, (match, key) => {
    const value = values[key] ?? match
    return typeof value === 'number' ? number(value) : value
  })
}

/** Picks the singular or plural form: plural(3, '{n} feed', '{n} feeds'). */
export const plural = (count: number, one: string, many: string): string =>
  t(count === 1 ? one : many, { n: number(count) })

/** Nothing calls this yet: the first translation will. @public */
export function setWords(code: string, translation: Words): void {
  language = code
  words = translation
}

type DateFormat = 'clock' | 'day' | 'year' | 'long' | 'date' | 'weekday'

const options: Record<DateFormat, Intl.DateTimeFormatOptions> = {
  clock: { hour: '2-digit', minute: '2-digit' },
  day: { day: 'numeric', month: 'short' },
  year: { day: 'numeric', month: 'short', year: 'numeric' },
  long: { day: 'numeric', month: 'long', year: 'numeric', hour: '2-digit', minute: '2-digit' },
  date: { weekday: 'long', day: 'numeric', month: 'long' },
  weekday: { weekday: 'long' },
}

/** The language of the app with the habits of the region: en-DE writes 14:32 and 23 December. */
const locale = () => {
  const region = new Intl.Locale(navigator.language || 'en').maximize().region
  return region ? `${language}-${region}` : language
}

const formats = new Map<string, Intl.DateTimeFormat>()

/** Writes a date the way this person is used to. */
function write(name: DateFormat, time: number): string {
  const key = `${language}:${name}`
  const format = formats.get(key) ?? new Intl.DateTimeFormat(locale(), options[name])
  formats.set(key, format)
  return format.format(time)
}

export const number = (value: number) => value.toLocaleString(locale())

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)
const daysAgo = (time: number, now: number) =>
  Math.round((startOfDay(now) - startOfDay(time)) / 86_400_000)

export const clock = (time: number) => write('clock', time)

const halfDay = 12 * 3_600_000

/** Short enough for a row: 14:32, Yesterday, 12 Dec, 12 Dec 2024. Last night still counts as today. */
export function shortTime(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0 || now - time < halfDay) return clock(time)
  if (days === 1) return t('Yesterday')
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear()
  return sameYear ? write('day', time) : write('year', time)
}

export function longTime(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days === 0) return clock(time)
  if (days === 1) return t('Yesterday, {time}', { time: clock(time) })
  return write('long', time)
}

/** 12 Dec */
export const shortDate = (time: number) => write('day', time)

export const fullDate = (time: number) => write('date', time)

/** The heading above a group of rows. */
export function dayName(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0) return t('Today')
  if (days === 1) return t('Yesterday')
  if (days < 7) return write('weekday', time)
  return shortTime(time, now)
}

/** How long ago the last visit was: since 21:40, since yesterday, since Monday. */
export function since(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0) return t('since {time}', { time: clock(time) })
  if (days === 1) return t('since yesterday')
  if (days < 7) return t('since {time}', { time: write('weekday', time) })
  return t('since {time}', { time: shortTime(time, now) })
}

export function duration(seconds: number): string {
  const minutes = Math.round(seconds / 60)
  if (seconds < 1) return t('{n} min', { n: 0 })
  if (minutes < 1) return t('under 1 min')
  return minutes < 60
    ? t('{n} min', { n: minutes })
    : t('{h} h {m} min', { h: Math.floor(minutes / 60), m: minutes % 60 })
}
