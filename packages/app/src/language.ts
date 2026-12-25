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
export const locale = () => {
  // WebKit does not know which formats somebody has chosen on Linux, so the app says it, see computer.rs.
  const { flugpostRegion } = globalThis as { flugpostRegion?: string }
  // It also calls the plain locale C.UTF-8 "C", which is no language.
  const own = navigator.language === 'C' ? 'en' : navigator.language || 'en'
  const region = flugpostRegion ?? new Intl.Locale(own).maximize().region
  return region ? `${language}-${region}` : language
}

const formats = new Map<string, Intl.DateTimeFormat>()

/** Each format stays in the time zone in which it was made, also when the device moves on to another one. */
export const forgetTimes = () => formats.clear()

/** Writes a date the way this person is used to. */
function write(name: DateFormat, time: number): string {
  const key = `${language}:${name}`
  const format = formats.get(key) ?? new Intl.DateTimeFormat(locale(), options[name])
  formats.set(key, format)
  return format.format(time)
}

export const number = (value: number) => value.toLocaleString(locale())

const startOfDay = (time: number) => new Date(time).setHours(0, 0, 0, 0)
const daysAgo = (time: number) =>
  Math.round((startOfDay(Date.now()) - startOfDay(time)) / 86_400_000)

export const clock = (time: number) => write('clock', time)

/** A time of day the way it is stored, such as 22:00. */
export function clockAt(at: string): string {
  const [hours = 0, minutes = 0] = at.split(':').map(Number)
  return clock(new Date(2026, 0, 1, hours, minutes).getTime())
}

/** What someone types as a time of day, such as 1130p, 11:30 PM, 23.30 or 8, the way it is stored. */
export function clockFrom(text: string): string | undefined {
  const [, hours, minutes = 0, half] =
    /^(\d{1,2})[:. ]?(\d\d)?\s*(?:([ap])\.?m?\.?)?$/i.exec(text.trim()) ?? []
  const hour = half ? (Number(hours) % 12) + (half.toLowerCase() === 'p' ? 12 : 0) : Number(hours)
  if (!(hour < 24 && Number(minutes) < 60)) return undefined
  return [hour, minutes].map((part) => String(part).padStart(2, '0')).join(':')
}

const halfDay = 12 * 3_600_000

/** Short enough for a row: 14:32, Yesterday, 12 Dec, 12 Dec 2024. Last night still counts as today. */
export function shortTime(time: number): string {
  const days = daysAgo(time)
  if (days <= 0 || Date.now() - time < halfDay) return clock(time)
  if (days === 1) return t('Yesterday')
  return shortDate(time)
}

export function longTime(time: number): string {
  const days = daysAgo(time)
  if (days === 0) return clock(time)
  if (days === 1) return t('Yesterday, {time}', { time: clock(time) })
  return write('long', time)
}

/** In January, everybody knows which December is meant. */
export const needsYear = (time: number) =>
  daysAgo(time) > 60 && new Date(time).getFullYear() !== new Date().getFullYear()

/** 12 Dec, or 12 Dec 2024. */
export const shortDate = (time: number) => write(needsYear(time) ? 'year' : 'day', time)

export const fullDate = (time: number) => write('date', time)

/** The heading above a group of rows. */
export function dayName(time: number): string {
  const days = daysAgo(time)
  if (days <= 0) return t('Today')
  if (days === 1) return t('Yesterday')
  if (days < 7) return write('weekday', time)
  return shortTime(time)
}

/** How long ago the last visit was: since 21:40, since yesterday, since Monday. */
export function since(time: number): string {
  const days = daysAgo(time)
  if (days <= 0) return t('since {time}', { time: clock(time) })
  if (days === 1) return t('since yesterday')
  if (days < 7) return t('since {time}', { time: write('weekday', time) })
  return t('since {time}', { time: shortTime(time) })
}
