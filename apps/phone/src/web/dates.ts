/**
 * Lynx has no Intl. Android tells how dates look in this region, and this file writes them.
 * It works with the clock of the phone, so every time zone other than that one is ignored.
 */
export interface DateHabits {
  clock: string
  day: string
  year: string
  date: string
  long: string
  months: string[]
  shortMonths: string[]
  weekdays: string[]
  shortWeekdays: string[]
}

export const british: DateHabits = {
  clock: 'HH:mm',
  day: 'd MMM',
  year: 'd MMM yyyy',
  date: 'EEEE, d MMMM',
  long: 'd MMMM yyyy',
  months:
    'January,February,March,April,May,June,July,August,September,October,November,December'.split(
      ',',
    ),
  shortMonths: 'Jan,Feb,Mar,Apr,May,Jun,Jul,Aug,Sep,Oct,Nov,Dec'.split(','),
  weekdays: 'Sunday,Monday,Tuesday,Wednesday,Thursday,Friday,Saturday'.split(','),
  shortWeekdays: 'Sun,Mon,Tue,Wed,Thu,Fri,Sat'.split(','),
}

const two = (value: number) => String(value).padStart(2, '0')

/** Fills a pattern of Android, such as "EEEE, d MMMM". Text between single quotes stays as it is. */
export function writeDate(pattern: string, time: number, habits: DateHabits = british): string {
  const date = new Date(time)
  const hours = date.getHours()
  return pattern.replace(/'([^']*)'|([a-zA-Z])\2*/g, (match, quoted?: string) => {
    if (quoted !== undefined) return quoted || "'"
    const long = match.length
    switch (match[0]) {
      case 'y':
        return long === 2 ? two(date.getFullYear() % 100) : String(date.getFullYear())
      case 'M':
      case 'L': {
        const month = date.getMonth()
        return (
          (long > 3 ? habits.months[month] : long === 3 ? habits.shortMonths[month] : undefined) ??
          (long === 2 ? two(month + 1) : String(month + 1))
        )
      }
      case 'd':
        return long === 2 ? two(date.getDate()) : String(date.getDate())
      case 'E':
      case 'c':
        return (long > 3 ? habits.weekdays : habits.shortWeekdays)[date.getDay()] ?? ''
      case 'H':
        return long === 2 ? two(hours) : String(hours)
      case 'h':
        return long === 2 ? two(hours % 12 || 12) : String(hours % 12 || 12)
      case 'm':
        return two(date.getMinutes())
      case 'a':
        return hours < 12 ? 'am' : 'pm'
      default:
        return match
    }
  })
}

/** Groups of three digits, with the sign that Android names. */
export const writeNumber = (value: number, group = ','): string =>
  String(value).replace(/\B(?=(\d{3})+(?!\d)(?<!\.\d*))/g, group)

interface Options {
  weekday?: 'long' | 'short'
  day?: string
  month?: 'long' | 'short' | 'numeric' | '2-digit'
  year?: string
  hour?: string
  minute?: string
  dateStyle?: string
  timeZone?: string
}

/** The few ways in which the engine writes dates: always in English and with a 24 hour clock. */
export class EnglishDates {
  private readonly options: Options
  private readonly zone: string
  constructor(_: string, options: Options, zone: string) {
    this.options = options
    this.zone = zone
  }
  resolvedOptions() {
    return { timeZone: this.zone, locale: 'en-GB' }
  }
  format(time: number | Date = Date.now()): string {
    const { weekday, day, month, year, hour, dateStyle } = this.options
    if (dateStyle) return writeDate('yyyy-MM-dd', Number(time))
    const parts = [
      weekday && (weekday === 'long' ? 'EEEE' : 'EEE'),
      day && (month === '2-digit' ? 'dd' : 'd'),
      month && { long: 'MMMM', short: 'MMM', numeric: 'M', '2-digit': 'MM' }[month],
      year && 'yyyy',
      hour && 'HH:mm',
    ]
    return writeDate(parts.filter(Boolean).join(' '), Number(time))
  }
  formatToParts(time: number | Date = Date.now()): { type: string; value: string }[] {
    const write = (pattern: string) => writeDate(pattern, Number(time))
    return [
      { type: 'weekday', value: write('EEE') },
      { type: 'day', value: write('dd') },
      { type: 'month', value: write('MM') },
      { type: 'year', value: write('yyyy') },
      { type: 'hour', value: write('HH') },
      { type: 'minute', value: write('mm') },
    ]
  }
}
