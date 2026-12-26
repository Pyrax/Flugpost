import { globSync } from 'node:fs'
import { expect, test } from 'vitest'
import { type Colors, palettes, themeOf, themes } from '../src/index.ts'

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
  ['alert', 'raised', 4.5],
  ['onAccent', 'accent', 4.5],
  ['onAlertFill', 'alertFill', 4.5],
  ['onScene', 'scrim', 4.5],
  ['onSceneMuted', 'scrim', 4.5],
  ['onSceneAccent', 'scrim', 4.5],
]

/** The same on a ground with a share of another color: the open article of a list, and buttons below the mouse. */
const tinted: [text: keyof Colors, tint: keyof Colors, share: number, ground: keyof Colors][] = [
  ['muted', 'accent', 0.1, 'panel'],
  ['accent', 'accent', 0.1, 'panel'],
  ['ai', 'accent', 0.1, 'panel'],
  ['alert', 'accent', 0.1, 'panel'],
  ['ink', 'accent', 0.12, 'panel'],
  ['ink', 'accent', 0.12, 'raised'],
]
const mix = (tint: string, share: number, ground: string) =>
  `#${[1, 3, 5]
    .map((at) => {
      const [top = 0, below = 0] = [tint, ground].map((hex) =>
        Number.parseInt(hex.slice(at, at + 2), 16),
      )
      return Math.round(top * share + below * (1 - share))
        .toString(16)
        .padStart(2, '0')
    })
    .join('')}`

const channel = (hex: string, at: number) => {
  const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}
const luminance = (hex: string) =>
  0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)

/** WCAG contrast between two colors such as #1C62B8. */
function contrast(a: string, b: string): number {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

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
  const colors = theme[mode]
  const weak = [
    ...pairs.map(([text, back, need]) => ({
      text,
      back,
      need,
      has: contrast(colors[text], colors[back]),
    })),
    ...tinted.map(([text, tint, share, ground]) => ({
      text,
      back: `${ground} with ${tint}`,
      need: 4.5,
      has: contrast(colors[text], mix(colors[tint], share, colors[ground])),
    })),
  ]
    .filter(({ has, need }) => has < need)
    .map(({ text, back, has }) => `${text} on ${back}: ${has.toFixed(2)}`)
  expect({ theme: theme.id, mode, weak }).toEqual({ theme: theme.id, mode, weak: [] })
})

test.each(themes)('an entry of a menu that removes something stays readable in $id', (theme) => {
  // The ground below the mouse and for the keys, see .menu-item.
  const weak = [theme.light, theme.dark].filter(
    ({ alert, ink, raised }) => contrast(alert, mix(ink, 0.09, raised)) < 4.5,
  )
  expect(weak).toEqual([])
})

test('every background is there twice, because the app for Linux cannot show AVIF', () => {
  const files = globSync('{airship,altitude,globe,night-market}/*.{avif,webp}', {
    cwd: new URL('../pictures', import.meta.url),
  })
  const namesOf = (end: string) =>
    files.filter((file) => file.endsWith(end)).map((file) => file.slice(0, -end.length))
  // The grain is so fine that only WebP without any loss keeps it.
  const pictures = namesOf('.webp').filter((name) => name !== 'airship/grain')
  expect(pictures.length).toBeGreaterThan(20)
  expect(namesOf('.avif').sort()).toEqual(pictures.sort())
})
