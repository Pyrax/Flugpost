import type { Input, Settings } from '@flugpost/core'
import type { SoundName } from '@flugpost/themes/sounds'
import { changeSettings, useData, useRun } from './data.ts'
import { number, plural, t } from './language.ts'

/** The settings and a way to change some of them. A change is visible at once and undone if it fails. */
export function useSettings() {
  const { data } = useData('settings.get')
  const run = useRun()
  const set = (patch: Input<'settings.update'>) =>
    changeSettings(patch, () => run('settings.update', patch))
  return { settings: data, set }
}

type Choices<Value> = [value: Value, label: string][]

const tokens = (n: number): [number, string] => [
  n * 1_000_000,
  t('{n} million tokens', { n: number(n) }),
]

/**
 * The assistant and scripts can set a number that is not among the usual ones. It is offered as well, because otherwise
 * the first one would seem to be chosen.
 */
export const numbers = (
  usual: Choices<number>,
  now: number | undefined,
  name: (now: number) => string,
): Choices<number> =>
  now === undefined || usual.some(([value]) => value === now)
    ? usual
    : // Zero stands for no end, so it comes last.
      usual
        .concat([[now, name(now)]])
        .sort(([a], [b]) => (a || Number.POSITIVE_INFINITY) - (b || Number.POSITIVE_INFINITY))
const minutes = (n: number) => t('Every {n} minutes', { n })

/** What can be chosen in the settings. Numbers want to know what is set `now`. */
export const choices = {
  mode: (): Choices<Settings['mode']> => [
    ['system', t('Like the system')],
    ['light', t('Light')],
    ['dark', t('Dark')],
  ],
  textSize: (): Choices<Settings['textSize']> => [
    ['small', t('Small')],
    ['medium', t('Medium')],
    ['large', t('Large')],
    ['huge', t('Very large')],
  ],
  /** To hear them. The two that arrive by themselves come first. */
  sound: (): Choices<SoundName> => [
    ['news', t('Notification')],
    ['alert', t('Alert')],
    ['error', t('Error')],
    ['save', t('Saved')],
    ['done', t('Done')],
    ['open', t('Open article')],
    ['move', t('Change page')],
  ],
  lines: (): Choices<number> =>
    [1, 2, 3, 4, 5, 6].map((n) => [n, n === 1 ? t('1 line') : t('{n} lines', { n })]),
  order: (): Choices<Settings['order']> => [
    ['newest', t('Newest first')],
    ['oldest', t('Oldest first')],
  ],
  pictures: (): Choices<Settings['pictures']> => [
    ['always', t('Always')],
    ['wifi', t('Only on Wi-Fi')],
    ['never', t('Never, only text')],
  ],
  refresh: (now?: number): Choices<number> => [
    [0, t('Automatically')],
    ...numbers(
      [
        [15, t('Every 15 minutes')],
        [30, t('Every 30 minutes')],
        [60, t('Every hour')],
        [180, t('Every 3 hours')],
        [720, t('Every 12 hours')],
      ],
      now || undefined,
      minutes,
    ),
  ],
  keep: (now?: number) =>
    numbers(
      [
        [14, t('2 weeks')],
        [30, t('1 month')],
        [90, t('3 months')],
        [365, t('1 year')],
        [0, t('Forever')],
      ],
      now,
      (n) => plural(n, '{n} day', '{n} days'),
    ),
  often: (now?: number) =>
    numbers(
      [
        [60, t('Every hour')],
        [240, t('Every 4 hours')],
        [720, t('Twice a day')],
        [1440, t('Once a day')],
        [10_080, t('Once a week')],
      ],
      now,
      minutes,
    ),
  detail: (): Choices<Settings['notifications']['detail']> => [
    ['count', t('Only the number')],
    ['titles', t('Titles')],
    ['summaries', t('Titles and summaries')],
  ],
  titles: (): Choices<Settings['ai']['titles']> => [
    ['never', t('Never')],
    ['clickbait', t('Only clickbait')],
    ['always', t('Always')],
  ],
  tokens: (now?: number) =>
    numbers([...[0.5, 1, 3, 10, 50].map(tokens), [0, t('No limit')]], now, (n) =>
      t('{n} tokens', { n }),
    ),
}

/** What a row shows until the settings are there. */
export const plainRow: Settings['list'] = {
  title: true,
  summary: true,
  date: true,
  image: false,
  minutes: true,
  lines: 2,
}

/** What the lists show, as switches. A row needs a title or a summary. */
export const rowParts = (list: Settings['list']) =>
  [
    { part: 'title', label: t('Title'), fixed: list.title && !list.summary },
    { part: 'summary', label: t('Summary'), fixed: list.summary && !list.title },
    { part: 'date', label: t('Time'), fixed: false },
    { part: 'minutes', label: t('Reading time'), fixed: false },
    { part: 'image', label: t('Photo'), fixed: false },
  ] as const

const photos: [string, string, string, string][] = [
  ['Altitude, day', 'Kaushik Panchal', 'CC0', 'https://creativecommons.org/publicdomain/zero/1.0/'],
  [
    'Altitude, night',
    'Tomas Sobek, “Milky Way before the dawn”',
    'CC BY-SA 2.0',
    'https://creativecommons.org/licenses/by-sa/2.0/',
  ],
  ['Night market', 'Brain Fox', 'CC BY-SA 4.0', 'https://creativecommons.org/licenses/by-sa/4.0/'],
]

export const about = {
  version: '0.1.0',
  source: 'https://github.com/Pyrax/Flugpost',
  photos: photos.map(([where, who, license, link]) => ({ where, who, license, link })),
}
