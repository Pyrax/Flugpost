import { setWriter } from '@flugpost/app/language'
import { setKeep } from '@flugpost/app/store'
import { keep, surroundings } from './phone.ts'
import { writeDate, writeNumber } from './web/dates.ts'

// Imported before every other part of the app, because those read kept values as soon as they load.
setKeep(keep)
setWriter({
  date(format, time) {
    const { dates } = surroundings()
    if (format === 'weekday') return writeDate('EEEE', time, dates)
    const text = writeDate(dates[format], time, dates)
    return format === 'long' ? `${text}, ${writeDate(dates.clock, time, dates)}` : text
  },
  number: (value) => writeNumber(value, surroundings().group),
})
