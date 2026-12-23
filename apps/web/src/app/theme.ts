import { store } from '@flugpost/app/store'
import type { Plugin, Settings } from '@flugpost/core'
import { type Mode, type Theme, type ThemeId, themeOf } from '@flugpost/themes'

export interface Look {
  theme: ThemeId
  mode: Settings['mode']
  textSize: Settings['textSize']
  /** Colors of a theme from a plugin, which borrows the layout of a built-in one. */
  colors?: { light: Record<string, string>; dark: Record<string, string> }
}

/** Remembered in the browser, so the right theme is there before the settings have arrived. */
export const look = store<Look>({ theme: 'altitude', mode: 'system', textSize: 'medium' }, 'look')

const prefersDark = matchMedia('(prefers-color-scheme: dark)')
export const mode = store<Mode>('light')

export function lookOf(settings: Settings, plugins: Plugin[]): Look {
  const plugin = plugins.find(({ id, enabled, theme }) => id === settings.theme && enabled && theme)
  return {
    theme: plugin?.theme?.base ?? themeOf(settings.theme).id,
    mode: settings.mode,
    textSize: settings.textSize,
    colors: plugin?.theme && { light: plugin.theme.light, dark: plugin.theme.dark },
  }
}

const cssName = (name: string) =>
  `--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`

export function colorsOf(theme: Theme, mode: Mode): React.CSSProperties {
  return Object.fromEntries(
    Object.entries(theme[mode]).map(([name, value]) => [cssName(name), value]),
  )
}

export function applyLook(next: Look): void {
  const theme = themeOf(next.theme)
  const now: Mode = next.mode === 'system' ? (prefersDark.matches ? 'dark' : 'light') : next.mode
  const root = document.documentElement
  root.dataset.theme = theme.id
  root.dataset.mode = now
  root.dataset.text = next.textSize
  root.style.colorScheme = now
  for (const [name, value] of Object.entries({ ...theme[now], ...next.colors?.[now] }))
    root.style.setProperty(cssName(name), value)
  document
    .querySelector('meta[name="theme-color"]')
    ?.setAttribute('content', theme.id === 'altitude' ? theme.light.scrim : theme[now].scrim)
  mode.set(now)
}

prefersDark.addEventListener('change', () => applyLook(look.get()))
