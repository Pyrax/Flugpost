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

export function setWords(code: string, translation: Words): void {
  language = code
  words = translation
}

type DateFormat = 'clock' | 'day' | 'year' | 'long' | 'date' | 'weekday'

/** Writes dates and numbers the way this person is used to. */
export interface Writer {
  date(format: DateFormat, time: number): string
  number(value: number): string
}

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

let writer: Writer = {
  date(name, time) {
    const key = `${language}:${name}`
    const format = formats.get(key) ?? new Intl.DateTimeFormat(locale(), options[name])
    formats.set(key, format)
    return format.format(time)
  },
  number: (value) => value.toLocaleString(locale()),
}

/** For devices without Intl. */
export const setWriter = (next: Writer) => {
  writer = next
}

export const number = (value: number) => writer.number(value)

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)
const daysAgo = (time: number, now: number) =>
  Math.round((startOfDay(now) - startOfDay(time)) / 86_400_000)

export const clock = (time: number) => writer.date('clock', time)

const halfDay = 12 * 3_600_000

/** Short enough for a row: 14:32, Yesterday, 12 Dec, 12 Dec 2024. Last night still counts as today. */
export function shortTime(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0 || now - time < halfDay) return clock(time)
  if (days === 1) return t('Yesterday')
  const sameYear = new Date(time).getFullYear() === new Date(now).getFullYear()
  return sameYear ? writer.date('day', time) : writer.date('year', time)
}

export function longTime(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days === 0) return clock(time)
  if (days === 1) return t('Yesterday, {time}', { time: clock(time) })
  return writer.date('long', time)
}

/** 12 Dec */
export const shortDate = (time: number) => writer.date('day', time)

export const fullDate = (time: number) => writer.date('date', time)

/** The heading above a group of rows. */
export function dayName(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0) return t('Today')
  if (days === 1) return t('Yesterday')
  if (days < 7) return writer.date('weekday', time)
  return shortTime(time, now)
}

/** How long ago the last visit was: since 21:40, since yesterday, since Monday. */
export function since(time: number, now = Date.now()): string {
  const days = daysAgo(time, now)
  if (days <= 0) return t('since {time}', { time: clock(time) })
  if (days === 1) return t('since yesterday')
  if (days < 7) return t('since {time}', { time: writer.date('weekday', time) })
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

export function size(bytes: number): string {
  return bytes < 1024 * 1024
    ? `${Math.max(1, Math.round(bytes / 1024))} KB`
    : `${(bytes / 1024 / 1024).toFixed(1)} MB`
}
