import { type Recipe, type SoundName, sounds } from './sounds.ts'

export { type Palette, paletteOf, palettes } from './palettes.ts'
export { type Recipe, type SoundName, sounds, type Tone } from './sounds.ts'

export type ThemeId = 'altitude' | 'night-market' | 'airship' | 'station' | 'archive'
export type Mode = 'light' | 'dark'

/** The colors every screen is built from. Web and phone read the same list. */
export interface Colors {
  /** The page behind everything. */
  bg: string
  /** Lists, readers and cards. */
  panel: string
  /** Things on a panel: fields, menus, selected rows. */
  raised: string
  ink: string
  muted: string
  line: string
  accent: string
  onAccent: string
  /** Everything written or changed by AI. */
  ai: string
  alert: string
  alertFill: string
  onAlertFill: string
  /** Text that lies directly on the picture of the theme. */
  onScene: string
  onSceneMuted: string
  onSceneAccent: string
  /** Laid over the picture where text needs calm. */
  scrim: string
}

export interface Theme {
  id: ThemeId
  name: string
  about: string
  fonts: { head: string; body: string }
  light: Colors
  dark: Colors
  sounds: Record<SoundName, Recipe>
}

export const themes: Theme[] = [
  {
    id: 'altitude',
    name: 'Altitude',
    about: 'The view from a window seat: clouds by day, the Milky Way by night.',
    fonts: { head: 'Figtree', body: 'Figtree' },
    light: {
      bg: '#FFFFFF',
      panel: '#FFFFFF',
      raised: '#F1F5F9',
      ink: '#10233A',
      muted: '#56667A',
      line: '#E1E7ED',
      accent: '#1C62B8',
      onAccent: '#FFFFFF',
      ai: '#0B6B77',
      alert: '#C0392B',
      alertFill: '#FCE9E6',
      onAlertFill: '#8E241A',
      onScene: '#FFFFFF',
      onSceneMuted: '#DCEAF5',
      onSceneAccent: '#FFFFFF',
      scrim: '#0B3E70',
    },
    dark: {
      bg: '#0D131C',
      panel: '#0D131C',
      raised: '#17202D',
      ink: '#E7ECF3',
      muted: '#96A3B4',
      line: '#212B38',
      accent: '#8DB8F2',
      onAccent: '#0A1626',
      ai: '#7FD0DB',
      alert: '#F08A7E',
      alertFill: '#3A1D1B',
      onAlertFill: '#FFC9C2',
      onScene: '#F5F8FC',
      onSceneMuted: '#C2CEDD',
      onSceneAccent: '#FFFFFF',
      scrim: '#0A1018',
    },
    sounds: sounds.altitude,
  },
  {
    id: 'night-market',
    name: 'Night market',
    about: 'Neon signs over wet cobblestones. Pink is the city, cyan is the machine.',
    fonts: { head: 'Chakra Petch', body: 'Chakra Petch' },
    light: {
      bg: '#E6E4EC',
      panel: '#FAF9FC',
      raised: '#ECE9F2',
      ink: '#160F22',
      muted: '#5C5370',
      line: '#D3CEDD',
      accent: '#C90A48',
      onAccent: '#FFFFFF',
      ai: '#006C94',
      alert: '#A8073C',
      alertFill: '#F6E11E',
      onAlertFill: '#160F22',
      onScene: '#160F22',
      onSceneMuted: '#4F4663',
      onSceneAccent: '#940030',
      scrim: '#E6E4EC',
    },
    dark: {
      bg: '#07060C',
      panel: '#0E0B17',
      raised: '#1B1628',
      ink: '#F5F1FA',
      muted: '#A9A0BC',
      line: '#2C2540',
      accent: '#FF2D63',
      onAccent: '#14000A',
      ai: '#4FE3FA',
      alert: '#F6E11E',
      alertFill: '#F6E11E',
      onAlertFill: '#160F22',
      onScene: '#F5F1FA',
      onSceneMuted: '#BDB4CF',
      onSceneAccent: '#FF5C86',
      scrim: '#07060C',
    },
    sounds: sounds['night-market'],
  },
  {
    id: 'airship',
    name: 'Airship',
    about: 'A slow airship carries the top story over a giant city.',
    fonts: { head: 'Barlow Condensed', body: 'Barlow' },
    light: {
      bg: '#F6E7CF',
      panel: '#F6E7CF',
      raised: '#FFF6E6',
      ink: '#1B0C03',
      muted: '#5F4226',
      line: '#D9BD93',
      accent: '#96300A',
      onAccent: '#FFF6E6',
      ai: '#1E5B66',
      alert: '#A1200A',
      alertFill: '#8C2606',
      onAlertFill: '#FFF1DC',
      onScene: '#1B0C03',
      onSceneMuted: '#3D230E',
      onSceneAccent: '#4A1202',
      scrim: '#C98438',
    },
    dark: {
      bg: '#0B151B',
      panel: '#101F27',
      raised: '#1A2D37',
      ink: '#EEF3F4',
      muted: '#9FB2B9',
      line: '#2B414B',
      accent: '#FFA25C',
      onAccent: '#1B0C03',
      ai: '#86D6E2',
      alert: '#FF9477',
      alertFill: '#5A2412',
      onAlertFill: '#FFD9C4',
      onScene: '#F6F3EC',
      onSceneMuted: '#C3D0D4',
      onSceneAccent: '#FFB57E',
      scrim: '#0B151B',
    },
    sounds: sounds.airship,
  },
  {
    id: 'station',
    name: 'Station',
    about: 'A round window and a ring that shows the last 24 hours.',
    fonts: { head: 'Jura', body: 'Jura' },
    light: {
      bg: '#E6EAEC',
      panel: '#F2F5F6',
      raised: '#FFFFFF',
      ink: '#12191D',
      muted: '#4B5960',
      line: '#CBD3D7',
      accent: '#B03405',
      onAccent: '#FFFFFF',
      ai: '#0B5F73',
      alert: '#A62B12',
      alertFill: '#12191D',
      onAlertFill: '#FFD9C6',
      onScene: '#12191D',
      onSceneMuted: '#46545B',
      onSceneAccent: '#A83205',
      scrim: '#E6EAEC',
    },
    dark: {
      bg: '#0A0D10',
      panel: '#10151A',
      raised: '#1A2127',
      ink: '#E9EFF2',
      muted: '#9DABB3',
      line: '#263038',
      accent: '#FF7A3D',
      onAccent: '#1A0A02',
      ai: '#7CD3E4',
      alert: '#FF9268',
      alertFill: '#3B1A0B',
      onAlertFill: '#FFD2BC',
      onScene: '#E9EFF2',
      onSceneMuted: '#A9B6BD',
      onSceneAccent: '#FF8E59',
      scrim: '#0A0D10',
    },
    sounds: sounds.station,
  },
  {
    id: 'archive',
    name: 'Archive',
    about: 'An endless hall of lit photos. The further back, the older the news.',
    fonts: { head: 'Encode Sans Expanded', body: 'Hanken Grotesk' },
    light: {
      bg: '#E9EDEE',
      panel: '#F6F8F8',
      raised: '#FFFFFF',
      ink: '#0F1719',
      muted: '#4C5A5F',
      line: '#D0D8DA',
      accent: '#AE3806',
      onAccent: '#FFFFFF',
      ai: '#0A6172',
      alert: '#A62C08',
      alertFill: '#FFE3D2',
      onAlertFill: '#7C2203',
      onScene: '#0F1719',
      onSceneMuted: '#46545A',
      onSceneAccent: '#A33405',
      scrim: '#E9EDEE',
    },
    dark: {
      bg: '#05090B',
      panel: '#0B1215',
      raised: '#162024',
      ink: '#EFF5F6',
      muted: '#9FB0B6',
      line: '#1F2B30',
      accent: '#FF8A3D',
      onAccent: '#1A0B02',
      ai: '#7FDDEB',
      alert: '#FFA069',
      alertFill: '#3A1D0B',
      onAlertFill: '#FFD8BD',
      onScene: '#EFF5F6',
      onSceneMuted: '#B3C2C7',
      onSceneAccent: '#FF9C5C',
      scrim: '#05090B',
    },
    sounds: sounds.archive,
  },
]

export const themeOf = (id: string): Theme =>
  themes.find((theme) => theme.id === id) ?? (themes[0] as Theme)

const channel = (hex: string, at: number) => {
  const value = Number.parseInt(hex.slice(at, at + 2), 16) / 255
  return value <= 0.04045 ? value / 12.92 : ((value + 0.055) / 1.055) ** 2.4
}
const luminance = (hex: string) =>
  0.2126 * channel(hex, 1) + 0.7152 * channel(hex, 3) + 0.0722 * channel(hex, 5)

/** WCAG contrast between two colors such as #1C62B8. */
export function contrast(a: string, b: string): number {
  const [light = 0, dark = 0] = [luminance(a), luminance(b)].sort((x, y) => y - x)
  return (light + 0.05) / (dark + 0.05)
}
