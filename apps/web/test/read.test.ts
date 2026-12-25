import { type Colors, palettes, themeOf, themes } from '@flugpost/themes'
import { expect, test } from 'vitest'
import css from '../src/read.css?raw'
import touch from '../src/touch.css?raw'

type Three = [number, number, number]
type Matrix = [Three, Three, Three]

const times = (matrix: Matrix, [a, b, c]: Three) =>
  matrix.map(([x, y, z]) => x * a + y * b + z * c) as Three
const toCones: Matrix = [
  [0.4122, 0.5363, 0.0515],
  [0.2119, 0.6807, 0.1074],
  [0.0883, 0.2817, 0.63],
]
const fromCones: Matrix = [
  [4.0767, -3.3077, 0.231],
  [-1.2684, 2.6098, -0.3413],
  [-0.0042, -0.7034, 1.7076],
]

/** Red, green and blue of a color such as #1C62B8, as amounts of light. A part of another color may lie on it. */
const lightOf = (hex: string, above = hex, part = 0) =>
  [1, 3, 5].map((at) => {
    const [below = 0, top = 0] = [hex, above].map((color) =>
      Number.parseInt(color.slice(at, at + 2), 16),
    )
    const value = (below * (1 - part) + top * part) / 255
    return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
  }) as Three

/** What `color-mix(in oklab, one part, other)` gives. Oklab only turns the axes that are mixed here. */
function mix(one: string, other: string, part: number): Three {
  const [a, b] = [one, other].map((hex) => times(toCones, lightOf(hex)).map(Math.cbrt))
  const cones = [0, 1, 2].map((at) => ((a?.[at] ?? 0) * part + (b?.[at] ?? 0) * (1 - part)) ** 3)
  return times(fromCones, cones as Three)
}

function contrast(...colors: [Three, Three]): number {
  const [light = 0, dark = 0] = colors
    .map(([red, green, blue]) => 0.2126 * red + 0.7152 * green + 0.0722 * blue)
    .sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}

/** How much of the muted color is left in a read article, as it stands in the style sheet. */
function partOf(selector: string): number {
  const [, part] = css.slice(css.indexOf(`${selector} {`)).match(/var\(--muted\) (\d+)%/) ?? []
  return Number(part) / 100
}

const base = themeOf('altitude')
const looks: { id: string; light: Colors; dark: Colors }[] = [
  ...themes,
  ...palettes.map(({ id, light, dark }) => ({
    id,
    light: { ...base.light, ...light },
    dark: { ...base.dark, ...dark },
  })),
]

test('read articles stay readable in all colors, and differ from unread ones', () => {
  const airship = '[data-theme="airship"][data-mode="light"][data-picture="true"]'
  const weak = looks.flatMap(({ id, light, dark }) =>
    [
      { mode: 'light', colors: light, part: partOf(id === 'airship' ? airship : ':root') },
      { mode: 'dark', colors: dark, part: partOf('[data-mode="dark"]') },
    ].flatMap(({ mode, colors: { ink, muted, panel, bg, accent }, part }) => {
      const read = mix(muted, panel, part)
      const [onPanel = 0, onPage = 0, toUnread = 0] = [panel, bg, ink].map((color) =>
        contrast(read, lightOf(color)),
      )
      const whenOpen = contrast(lightOf(muted), mix(accent, bg, 0.1))
      const isFine = Math.min(onPanel, onPage, whenOpen) >= 4.5 && toUnread >= 1.8
      return isFine ? [] : [{ id, mode, onPanel, onPage, whenOpen, toUnread }]
    }),
  )
  expect(weak).toEqual([])
})

test('the word beside an article that a finger moves stays readable in all colors', () => {
  const [rule = ''] = touch.match(/^\.swipe \{[^}]*/m) ?? []
  // Its ground comes first, and then the word.
  const [tint = 0, word = 1] = [...rule.matchAll(/var\(--accent\) (\d+)%/g)].map(
    ([, part]) => Number(part) / 100,
  )
  const weak = looks.flatMap(({ id, light, dark }) =>
    [light, dark].flatMap(({ accent, ink, panel }) => {
      const has = contrast(mix(accent, ink, word), lightOf(panel, accent, tint))
      return has >= 4.5 ? [] : [{ id, has }]
    }),
  )
  expect(weak).toEqual([])
})
