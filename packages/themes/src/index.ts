export { paletteBase, paletteOf, palettes } from './palettes.ts'

export type ThemeId =
  | 'airship'
  | 'night-market'
  | 'station'
  | 'archive'
  | 'globe'
  | 'altitude'
  | 'circuit'
  | 'data-center'
export type Mode = 'light' | 'dark'

/** The colors every screen is built from. */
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

interface Theme {
  id: ThemeId
  name: string
  about: string
  /** The apps leave its pictures out and download them once someone chooses it, see docs/development.md. */
  onDemand?: true
  light: Colors
  dark: Colors
}

/** The first one is what everybody begins with, also `theme` in the settings of the engine. */
export const themes: Theme[] = [
  {
    id: 'airship',
    name: 'Airship',
    about: 'A slow airship carries the top story over a giant city.',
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
  },
  {
    id: 'night-market',
    name: 'Night market',
    about: 'Neon signs over wet cobblestones. Pink is the city, cyan is the machine.',
    light: {
      bg: '#E6E4EC',
      panel: '#FAF9FC',
      raised: '#ECE9F2',
      ink: '#160F22',
      muted: '#5C5370',
      line: '#D3CEDD',
      accent: '#C90A48',
      onAccent: '#FFFFFF',
      ai: '#006287',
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
  },
  {
    id: 'station',
    name: 'Station',
    about: 'A round window and a ring that shows the last 24 hours.',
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
  },
  {
    id: 'archive',
    name: 'Archive',
    about: 'An endless hall of lit photos. The further back, the older the news.',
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
  },
  {
    id: 'globe',
    name: 'Globe',
    about: 'The earth as it is lit right now. It turns to where the news comes from.',
    onDemand: true,
    light: {
      bg: '#E6EDF1',
      panel: '#F8FBFC',
      raised: '#FFFFFF',
      ink: '#0F1E29',
      muted: '#4A5A66',
      line: '#CDD8DF',
      accent: '#9A2460',
      onAccent: '#FFFFFF',
      ai: '#0A5F70',
      alert: '#A93012',
      alertFill: '#FFE1D6',
      onAlertFill: '#7A1E08',
      onScene: '#0F1E29',
      onSceneMuted: '#43535F',
      onSceneAccent: '#8E1F58',
      scrim: '#DCE6ED',
    },
    dark: {
      bg: '#04070E',
      panel: '#0A101B',
      raised: '#151E2D',
      ink: '#EEF3F9',
      muted: '#9DACBF',
      line: '#1F2A3C',
      accent: '#F28CCB',
      onAccent: '#2A0418',
      ai: '#7FD9E6',
      alert: '#FFA07F',
      alertFill: '#3B1710',
      onAlertFill: '#FFD6C7',
      onScene: '#F1F5FB',
      onSceneMuted: '#B4C1D3',
      onSceneAccent: '#F79BD3',
      scrim: '#04070E',
    },
  },
  {
    id: 'altitude',
    name: 'Altitude',
    about: 'The view from a window seat: clouds by day, the Milky Way by night.',
    onDemand: true,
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
      alert: '#B43628',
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
  },
  {
    id: 'circuit',
    name: 'Circuit',
    about: 'A circuit board. Light runs from the chip with the top story to the others.',
    onDemand: true,
    light: {
      bg: '#EDF2ED',
      panel: '#FAFCF9',
      raised: '#EDF2ED',
      ink: '#0F1F18',
      muted: '#4A5E54',
      line: '#D3DDD5',
      accent: '#0A6647',
      onAccent: '#FFFFFF',
      ai: '#0A5C78',
      alert: '#AE3517',
      alertFill: '#FCE4DA',
      onAlertFill: '#85270D',
      onScene: '#FFFFFF',
      onSceneMuted: '#D2E9DD',
      onSceneAccent: '#FFE2A0',
      scrim: '#122D24',
    },
    dark: {
      bg: '#08110E',
      panel: '#0E1A16',
      raised: '#182821',
      ink: '#ECF3ED',
      muted: '#9FB3A8',
      line: '#22362D',
      accent: '#E6B85E',
      onAccent: '#1B1303',
      ai: '#7FD6E2',
      alert: '#FF957F',
      alertFill: '#43190F',
      onAlertFill: '#FFD4C8',
      onScene: '#F1F6F1',
      onSceneMuted: '#B8C8BE',
      onSceneAccent: '#F3C973',
      scrim: '#060E0B',
    },
  },
  {
    id: 'data-center',
    name: 'Data center',
    about: 'Alone between dark racks, at night. Routers blink, and one of the lights is failing.',
    onDemand: true,
    light: {
      bg: '#DCE2E0',
      panel: '#EBEFED',
      raised: '#F8FAF9',
      ink: '#10191B',
      muted: '#47555A',
      line: '#C3CDCA',
      accent: '#A21C10',
      onAccent: '#FFFFFF',
      ai: '#0A596B',
      alert: '#8A4400',
      alertFill: '#FFE2B3',
      onAlertFill: '#663600',
      onScene: '#0F1719',
      onSceneMuted: '#2C383B',
      onSceneAccent: '#8E150A',
      scrim: '#D2D9D6',
    },
    dark: {
      bg: '#070B0D',
      panel: '#0D1215',
      raised: '#182024',
      ink: '#E8EFF1',
      muted: '#9BA9AF',
      line: '#212C32',
      accent: '#FF7A66',
      onAccent: '#1E0602',
      ai: '#7FD3E4',
      alert: '#FFBE55',
      alertFill: '#38260A',
      onAlertFill: '#FFDFA3',
      onScene: '#EDF3F4',
      onSceneMuted: '#C6D1D5',
      onSceneAccent: '#FF8F7D',
      scrim: '#070B0D',
    },
  },
]

export const themeOf = (id: string): Theme =>
  themes.find((theme) => theme.id === id) ?? (themes[0] as Theme)
