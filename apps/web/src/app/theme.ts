import { store } from '@flugpost/app/store'
import type { Plugin, Settings } from '@flugpost/core'
import { type Mode, paletteBase, paletteOf, type ThemeId, themeOf } from '@flugpost/themes'
import { bare } from '../themes/pictures.ts'

export interface Look {
  theme: ThemeId
  mode: Settings['mode']
  textSize: Settings['textSize']
  justify: boolean
  /** Other colors in the layout of this theme, from the list of palettes or from a plugin. */
  colors?: { picture: boolean; light: object; dark: object }
}

/** Until Airship was the first theme, a browser did not remember the look of someone who never changed it. */
function firstTheme(): ThemeId {
  try {
    // Set by the first start, by signing in to a server, and by an app that has shown Home.
    const signs = ['started', 'person', 'front']
    const isUsed = signs.some((key) => localStorage.getItem(`flugpost:${key}`))
    return isUsed ? 'altitude' : 'airship'
  } catch {
    return 'airship'
  }
}

/** Remembered in the browser, so the right theme is there before the settings have arrived. */
export const look = store<Look>(
  { theme: firstTheme(), mode: 'system', textSize: 'medium', justify: false },
  'look',
)
// Now it remembers every look from the start.
look.set((now) => ({ ...now }))

const prefersDark = matchMedia('(prefers-color-scheme: dark)')
export const mode = store<Mode>('light')

export function lookOf(settings: Settings, plugins: Plugin[]): Look {
  const plugin = plugins.find(({ id, enabled }) => id === settings.theme && enabled)?.theme
  const palette = paletteOf(settings.theme)
  return {
    theme: plugin?.base ?? (palette ? paletteBase : themeOf(settings.theme).id),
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

export function applyLook(next: Look): void {
  const theme = themeOf(next.theme)
  const now: Mode = next.mode === 'system' ? (prefersDark.matches ? 'dark' : 'light') : next.mode
  const root = document.documentElement
  root.dataset.theme = theme.id
  root.dataset.mode = now
  root.dataset.text = next.textSize
  root.dataset.justify = String(next.justify)
  root.dataset.picture = String((next.colors?.picture ?? true) && !bare.get().has(theme.id))
  root.style.colorScheme = now
  for (const [name, value] of Object.entries({ ...theme[now], ...next.colors?.[now] }))
    root.style.setProperty(cssName(name), value)
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme.id === 'altitude' ? theme.light.scrim : theme[now].scrim)
  mode.set(now)
}

prefersDark.addEventListener('change', () => applyLook(look.get()))
