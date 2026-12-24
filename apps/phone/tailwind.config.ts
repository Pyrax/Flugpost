import { type Mode, palettes, type ThemeId, themeOf, themes } from '@flugpost/themes'
import lynx from '@lynx-js/tailwind-preset'
import type { Config } from 'tailwindcss'
import plugin from 'tailwindcss/plugin'
import { fade } from './src/fade.ts'

const cssName = (name: string) =>
  `--${name.replace(/[A-Z]/g, (letter) => `-${letter.toLowerCase()}`)}`

/** How each theme sets its texts. The fonts are files in android/app/src/main/assets/fonts. */
const letters: Record<ThemeId, Record<string, string>> = {
  altitude: {
    body: 'altitude',
    head: 'altitude-head',
    tracking: '-0.02em',
    leading: '1.16',
    radius: '3px',
  },
  'night-market': {
    body: 'night-market',
    head: 'night-market-strong',
    tracking: '-0.015em',
    leading: '1.12',
    radius: '2px',
  },
  airship: {
    body: 'airship',
    head: 'airship-head',
    tracking: '-0.01em',
    leading: '1.04',
    radius: '2px',
  },
  station: {
    body: 'station',
    head: 'station-head',
    tracking: '0em',
    leading: '1.2',
    radius: '4px',
  },
  archive: {
    body: 'archive',
    head: 'archive-head',
    tracking: '-0.03em',
    leading: '1.16',
    radius: '2px',
  },
}

const altitude = themeOf('altitude')
const looks = [
  ...themes.map((theme) => ({ ...theme, base: theme.id })),
  ...palettes.map(({ id, light, dark }) => ({
    id,
    base: altitude.id,
    light: { ...altitude.light, ...light },
    dark: { ...altitude.dark, ...dark },
  })),
]

const variables = Object.fromEntries(
  looks.flatMap(({ id, base, ...theme }) =>
    (['light', 'dark'] as Mode[]).map((mode) => {
      const colors = theme[mode]
      const { ink, muted, bg, accent, scrim, onScene } = colors
      return [
        `.${id}-${mode}`,
        {
          ...Object.fromEntries(
            Object.entries(letters[base]).map(([name, value]) => [cssName(name), value]),
          ),
          '--strong': `${letters[base].body}-strong`,
          ...Object.fromEntries(
            Object.entries(colors).map(([name, value]) => [cssName(name), value]),
          ),
          '--soft': fade(ink, 0.08),
          '--softer': fade(ink, 0.05),
          '--edge': fade(muted, 0.5),
          '--veil': fade(scrim, 0.82),
          '--mist': fade(bg, 0),
          '--chip': fade(colors.panel, 0.88),
          '--accent-soft': fade(accent, 0.12),
          '--ai-soft': fade(colors.ai, 0.12),
          '--scrim-0': fade(scrim, 0),
          '--scrim-2': fade(scrim, 0.3),
          '--scrim-5': fade(scrim, 0.58),
          '--scrim-8': fade(scrim, 0.86),
          '--scene-soft': fade(onScene, 0.14),
          '--scene-edge': fade(onScene, 0.34),
          '--cite': muted,
          '--hall': mode === 'dark' ? '#05090B' : '#E3E8E9',
          '--hall-0': fade(mode === 'dark' ? '#05090B' : '#E3E8E9', 0),
          '--hall-9': fade(mode === 'dark' ? '#05090B' : '#E3E8E9', 0.9),
        },
      ]
    }),
  ),
)

const color = (name: string) => `var(--${name})`

export default {
  content: ['./src/**/*.{ts,tsx}'],
  presets: [lynx],
  safelist: Object.keys(variables).map((name) => name.slice(1)),
  theme: {
    colors: {
      transparent: 'transparent',
      white: '#FFFFFF',
      shade: 'rgba(0, 0, 0, 0.5)',
      ...Object.fromEntries(
        [
          'bg',
          'panel',
          'raised',
          'ink',
          'muted',
          'line',
          'accent',
          'on-accent',
          'ai',
          'alert',
          'alert-fill',
          'on-alert-fill',
          'scrim',
          'soft',
          'softer',
          'edge',
          'veil',
          'chip',
          'accent-soft',
          'ai-soft',
          'cite',
          'hall',
        ].map((name) => [name, color(name)]),
      ),
      scene: color('on-scene'),
      'scene-muted': color('on-scene-muted'),
      'scene-accent': color('on-scene-accent'),
      'scene-soft': color('scene-soft'),
      'scene-edge': color('scene-edge'),
    },
    fontFamily: {
      body: color('body'),
      strong: color('strong'),
      head: color('head'),
    },
    fontSize: {
      xs: ['0.8125rem', '1.2rem'],
      sm: ['0.875rem', '1.3rem'],
      base: ['1rem', '1.5rem'],
      lg: ['1.125rem', '1.5rem'],
      xl: ['1.3rem', '1.65rem'],
      '2xl': ['1.55rem', '1.9rem'],
      '3xl': ['1.9rem', '2.2rem'],
      '4xl': ['2.6rem', '2.8rem'],
    },
    letterSpacing: { head: 'var(--tracking)', none: '0em', wide: '0.04em' },
    lineHeight: {
      head: 'var(--leading)',
      tight: '1.25',
      snug: '1.36',
      normal: '1.5',
      relaxed: '1.62',
    },
    borderRadius: {
      none: '0px',
      ui: 'var(--radius)',
      sm: '2px',
      lg: '8px',
      full: '999px',
    },
  },
  plugins: [
    plugin(({ addComponents }) => {
      addComponents(variables as Parameters<typeof addComponents>[0])
    }),
  ],
} satisfies Config
