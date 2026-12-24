import { setPlayer } from '@flugpost/app/feedback'
import { setVoice } from '@flugpost/app/speech'
import { store } from '@flugpost/app/store'
import type { Plugin, Settings } from '@flugpost/core'
import {
  type Colors,
  contrast,
  type Mode,
  paletteOf,
  type SoundName,
  type ThemeId,
  themeOf,
} from '@flugpost/themes'
import { ask, bridge } from './native.ts'
import { surroundings } from './phone.ts'

export { fade } from './fade.ts'

export interface Look {
  theme: ThemeId
  /** The id of other colors in the layout of Altitude. */
  palette?: string
  mode: Settings['mode']
  textSize: Settings['textSize']
  sounds: boolean
  volume: number
}

/** Kept on the phone, so the right theme is there before the database has answered. */
export const look = store<Look>(
  { theme: 'altitude', mode: 'system', textSize: 'medium', sounds: false, volume: 0.5 },
  'look',
)
/** What Android tells about itself. It changes with the settings of the phone and when a keyboard opens. */
export const around = store(surroundings())

export function lookOf(settings: Settings, plugins: Plugin[]): Look {
  const plugin = plugins.find(({ id, enabled, theme }) => id === settings.theme && enabled && theme)
  return {
    theme: plugin?.theme?.base ?? themeOf(settings.theme).id,
    palette: paletteOf(settings.theme)?.id,
    mode: settings.mode,
    textSize: settings.textSize,
    sounds: settings.sounds,
    volume: settings.volume,
  }
}

export function useMode(): Mode {
  const { mode } = look.use()
  const { dark } = around.use()
  return mode === 'system' ? (dark ? 'dark' : 'light') : mode
}

export function useColors(): Colors {
  const { theme, palette = '' } = look.use()
  const mode = useMode()
  return { ...themeOf(theme)[mode], ...paletteOf(palette)?.[mode] }
}

/** Whether a color is closer to black than to white. */
export const isDark = (color: string) => contrast(color, '#FFFFFF') > contrast(color, '#000000')

const sizes = { small: 14.5, medium: 16, large: 18, huge: 20.5 }

/** The size of the text here and in the settings of Android together. */
export const rootSize = (textSize: Settings['textSize']) =>
  Math.round(sizes[textSize] * Math.min(1.6, Math.max(0.85, surroundings().fontScale)) * 10) / 10

export const preview = (theme: ThemeId, name: SoundName, volume: number) => {
  'background only'
  bridge().play(JSON.stringify({ recipe: themeOf(theme).sounds[name], volume }))
}

setVoice({
  say: (text, lang, rate) => ask((native, done) => native.say(text, lang ?? '', rate, done)),
  stop: () => bridge().hush(),
})

setPlayer((name) => {
  'background only'
  const { theme, sounds, volume } = look.get()
  if (sounds && volume > 0) preview(theme, name, volume)
})
