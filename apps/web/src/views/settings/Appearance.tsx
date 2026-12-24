import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import { type Mode, palettes, themeOf, themes } from '@flugpost/themes'
import { thumbs } from '@flugpost/themes/thumbs'
import { Check, Volume2 } from 'lucide-react'
import { preview } from '../../app/sound.ts'
import { colorsOf, look, mode } from '../../app/theme.ts'
import { Choice, cx, IconButton, Segments, Switch, soft } from '../../ui/index.tsx'
import { Section } from './parts.tsx'

/** Small pictures of the themes. Used here and when someone starts. */
export function ThemePicker() {
  const { settings, set } = useSettings()
  const { data: plugins } = useData('plugins.list')
  const now: Mode = mode.use()
  if (!settings) return null
  const own = plugins?.filter(({ enabled, theme }) => enabled && theme) ?? []
  const options = [
    ...themes.map((theme) => ({
      id: theme.id as string,
      name: theme.name,
      about: theme.about,
      theme,
      colors: {},
    })),
    ...own.flatMap((plugin) => {
      const theme = themes.find(({ id }) => id === plugin.theme?.base)
      return theme
        ? [
            {
              id: plugin.id,
              name: plugin.name,
              about: plugin.description,
              theme,
              colors: plugin.theme?.[now] ?? {},
            },
          ]
        : []
    }),
  ]
  return (
    <fieldset className="grid grid-cols-1 gap-4 py-3 sm:grid-cols-2 lg:grid-cols-3">
      <legend className="sr-only">{t('Theme')}</legend>
      {options.map(({ id, name, about, theme, colors }) => {
        const chosen = settings.theme === id
        return (
          <div key={id} className="relative">
            <label className={cx('theme-card', chosen && 'theme-card-chosen')}>
              <input
                type="radio"
                name="theme"
                className="sr-only"
                checked={chosen}
                onChange={() => void set({ theme: id })}
              />
              <span className="theme-thumb" style={colorsOf({ ...theme[now], ...colors })}>
                <img {...soft(thumbs[theme.id][now])} alt="" />
              </span>
              <span className="flex items-center gap-2 px-4 pt-3 font-semibold">
                {name} {chosen && <Check aria-hidden className="size-4 text-accent" />}
              </span>
              <span className="block px-4 pt-0.5 pb-3.5 pe-12 text-muted text-sm leading-snug">
                {about}
              </span>
            </label>
            <IconButton
              label={t('Hear {name}', { name })}
              className="!absolute end-1.5 bottom-1.5 text-muted"
              onClick={() => preview(theme.id)}
            >
              <Volume2 className="size-[1.15rem]" />
            </IconButton>
          </div>
        )
      })}
      <h3 className="col-span-full mt-2 font-semibold">{t('Without pictures, only colors')}</h3>
      <div className="palettes col-span-full">
        {palettes.map((palette) => {
          const chosen = settings.theme === palette.id
          return (
            <label
              key={palette.id}
              className={cx('palette', chosen && 'palette-chosen')}
              title={palette.about}
            >
              <input
                type="radio"
                name="theme"
                className="sr-only"
                checked={chosen}
                onChange={() => void set({ theme: palette.id })}
              />
              <span
                aria-hidden
                className="palette-colors"
                style={colorsOf({ ...themeOf('altitude')[now], ...palette[now] })}
              >
                <i />
                <b>Aa</b>
              </span>
              {palette.name}
              {chosen && <Check aria-hidden className="size-4 text-accent" />}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

export function Appearance() {
  const { settings, set } = useSettings()
  if (!settings) return null
  return (
    <>
      <Section title={t('Text and brightness')}>
        <div className="setting">
          <span className="font-semibold text-[0.9375rem]">{t('Brightness')}</span>
          <Segments
            label={t('Brightness')}
            value={settings.mode}
            options={choices.mode()}
            onChange={(mode) => void set({ mode })}
            className="segments-tabs"
          />
        </div>
        <Choice
          label={t('Text size')}
          value={settings.textSize}
          options={choices.textSize()}
          onChange={(textSize) => void set({ textSize })}
        />
        <Switch
          label={t('Justified text')}
          hint={t('Lines of equal length for titles and texts')}
          checked={settings.justify}
          onChange={(justify) => void set({ justify })}
        />
      </Section>
      <Section title={t('Theme')}>
        <ThemePicker />
      </Section>
      <Section title={t('Sounds')}>
        <Switch
          label={t('Play the sounds of the theme')}
          checked={settings.sounds}
          onChange={(sounds) => void set({ sounds })}
        />
        {settings.sounds && (
          <div className="setting">
            <label htmlFor="volume">{t('Volume')}</label>
            <input
              id="volume"
              type="range"
              min={0.05}
              max={1}
              step={0.05}
              defaultValue={settings.volume}
              className="w-52 max-w-full accent-accent"
              // With `onChange` every step on the way would be saved and heard, all sounds at once.
              ref={(slider) => {
                if (!slider) return
                slider.onchange = () =>
                  void set({ volume: Number(slider.value) }).then(() => preview(look.get().theme))
              }}
            />
          </div>
        )}
      </Section>
    </>
  )
}
