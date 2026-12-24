import { store } from '@flugpost/app/store'
import type { Plugin, Settings } from '@flugpost/core'
import { type Mode, paletteOf, type ThemeId, themeOf } from '@flugpost/themes'

export interface Look {
  theme: ThemeId
  mode: Settings['mode']
  textSize: Settings['textSize']
  justify: boolean
  /** Other colors in the layout of this theme, from the list of palettes or from a plugin. */
  colors?: { picture: boolean; light: object; dark: object }
}

/** Remembered in the browser, so the right theme is there before the settings have arrived. */
export const look = store<Look>(
  { theme: 'altitude', mode: 'system', textSize: 'medium', justify: false },
  'look',
)

const prefersDark = matchMedia('(prefers-color-scheme: dark)')
export const mode = store<Mode>('light')

export function lookOf(settings: Settings, plugins: Plugin[]): Look {
  const plugin = plugins.find(({ id, enabled }) => id === settings.theme && enabled)?.theme
  const palette = paletteOf(settings.theme)
  return {
    theme: plugin?.base ?? themeOf(settings.theme).id,
    mode: settings.mode,
    textSize: settings.textSize,
    justify: settings.justify,
    colors: palette ? { ...palette, picture: false } : plugin,
  }
}

const cssName = (name: string) =>
  `--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`

export const colorsOf = (colors: object): React.CSSProperties =>
  Object.fromEntries(Object.entries(colors).map(([name, value]) => [cssName(name), value]))

/** Another size makes the text above longer or shorter. The line that someone is reading stays at the top. */
function resizeText(textSize: Look['textSize']): void {
  const box = document.querySelector('.reader')
  const top = box?.getBoundingClientRect().top ?? 0
  const lines = box?.scrollTop ? [...box.querySelectorAll('.prose > *')] : []
  const line = lines.find((it) => it.getBoundingClientRect().bottom > top)
  const before = line?.getBoundingClientRect()
  document.documentElement.dataset.text = textSize
  const after = line?.getBoundingClientRect()
  if (!box || !before || !after) return
  const passed = (top - before.top) / (before.height || 1)
  box.scrollTop += after.top + passed * after.height - top
}

export function applyLook(next: Look): void {
  const theme = themeOf(next.theme)
  const now: Mode = next.mode === 'system' ? (prefersDark.matches ? 'dark' : 'light') : next.mode
  const root = document.documentElement
  root.dataset.theme = theme.id
  root.dataset.mode = now
  if (root.dataset.text !== next.textSize) resizeText(next.textSize)
  root.dataset.justify = String(next.justify)
  root.dataset.picture = String(next.colors?.picture ?? true)
  root.style.colorScheme = now
  for (const [name, value] of Object.entries({ ...theme[now], ...next.colors?.[now] }))
    root.style.setProperty(cssName(name), value)
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme.id === 'altitude' ? theme.light.scrim : theme[now].scrim)
  mode.set(now)
}

prefersDark.addEventListener('change', () => applyLook(look.get()))
