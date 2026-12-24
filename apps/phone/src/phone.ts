import type { Keep } from '@flugpost/app/store'
import { british, type DateHabits } from './web/dates.ts'

/** What Android tells about itself, on both threads and before anything else runs. See Page.kt. */
export interface Surroundings {
  dark: boolean
  fontScale: number
  /** Animations are turned off in the settings of Android. */
  still: boolean
  language: string
  region: string
  timeZone: string
  dates: DateHabits
  /** The sign between groups of three digits. */
  group: string
  insets: { top: number; bottom: number }
  /** Where to go first: a notification or a shared website. */
  path: string
  /** The page runs without being shown, only to look for news. */
  background: boolean
  /** Values from earlier, such as the theme. */
  kept: Record<string, string>
}

/** Every date on the screen asks for these, so each text is read only once. */
const read = new Map<string, unknown>()

const parse = <Value>(text: unknown, other: Value): Value => {
  if (typeof text !== 'string') return other
  try {
    if (!read.has(text)) read.set(text, JSON.parse(text))
    return read.get(text) as Value
  } catch {
    return other
  }
}

export function surroundings(): Surroundings {
  const props = (lynx.__globalProps ?? {}) as Partial<Record<keyof Surroundings, unknown>>
  return {
    dark: props.dark === true,
    fontScale: Number(props.fontScale ?? 1),
    still: props.still === true,
    language: String(props.language ?? 'en'),
    region: String(props.region ?? 'GB'),
    timeZone: String(props.timeZone ?? 'Europe/London'),
    dates: parse(props.dates, british),
    group: String(props.group ?? ','),
    insets: (props.insets as Surroundings['insets']) ?? { top: 0, bottom: 0 },
    path: String(props.path ?? ''),
    background: props.background === true,
    kept: parse(props.kept, {}),
  }
}

/** Reading works on both threads. Only the background thread can write. */
export const keep: Keep = {
  read: (key) => surroundings().kept[key],
  write(key, value) {
    if (__BACKGROUND__) NativeModules.Flugpost.remember(key, value)
  },
}
