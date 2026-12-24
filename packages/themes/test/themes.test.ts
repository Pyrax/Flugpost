import { expect, test } from 'vitest'
import { type Colors, contrast, palettes, themeOf, themes } from '../src/index.ts'

/** Text color, background and the contrast it needs (WCAG AA). */
const pairs: [keyof Colors, keyof Colors, number][] = [
  ['ink', 'bg', 7],
  ['ink', 'panel', 7],
  ['ink', 'raised', 7],
  ['muted', 'bg', 4.5],
  ['muted', 'panel', 4.5],
  ['muted', 'raised', 4.5],
  ['accent', 'bg', 4.5],
  ['accent', 'panel', 4.5],
  ['accent', 'raised', 4.5],
  ['ai', 'bg', 4.5],
  ['ai', 'panel', 4.5],
  ['ai', 'raised', 4.5],
  ['alert', 'panel', 4.5],
  ['onAccent', 'accent', 4.5],
  ['onAlertFill', 'alertFill', 4.5],
  ['onScene', 'scrim', 4.5],
  ['onSceneMuted', 'scrim', 4.5],
  ['onSceneAccent', 'scrim', 4.5],
]

const base = themeOf('altitude')
const all = [
  ...themes,
  ...palettes.map(({ id, light, dark }) => ({
    id,
    light: { ...base.light, ...light },
    dark: { ...base.dark, ...dark },
  })),
]

test.each(
  all.flatMap((theme) => (['light', 'dark'] as const).map((mode) => [theme, mode] as const)),
)('text in %s stays readable', (theme, mode) => {
  const weak = pairs
    .map(([text, back, need]) => ({
      text,
      back,
      need,
      has: contrast(theme[mode][text], theme[mode][back]),
    }))
    .filter(({ has, need }) => has < need)
    .map(({ text, back, has }) => `${text} on ${back}: ${has.toFixed(2)}`)
  expect({ theme: theme.id, mode, weak }).toEqual({ theme: theme.id, mode, weak: [] })
})
