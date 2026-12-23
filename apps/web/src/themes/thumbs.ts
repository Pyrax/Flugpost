import { type Mode, type ThemeId, themes } from '@flugpost/themes'

const files = import.meta.glob<string>('./thumbs/*.webp', { eager: true, import: 'default' })
const file = (id: ThemeId, mode: Mode) => files[`./thumbs/${id}-${mode}.webp`]

/** A small picture of each theme for the settings and the welcome screen. */
export const thumbs = Object.fromEntries(
  themes.map(({ id }) => [id, { light: file(id, 'light'), dark: file(id, 'dark') }]),
) as Record<ThemeId, Record<Mode, string | undefined>>
