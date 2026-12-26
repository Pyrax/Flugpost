import { useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import { store } from '@flugpost/app/store'
import { toast } from '@flugpost/app/toast'
import { type Mode, paletteBase, palettes, type ThemeId, themeOf, themes } from '@flugpost/themes'
import type { SoundName } from '@flugpost/themes/sounds'
import { thumbs } from '@flugpost/themes/thumbs'
import { Check, Volume2 } from 'lucide-react'
import { useEffect } from 'react'
import { useNarrow } from '../../app/platform.ts'
import { preview } from '../../app/sound.ts'
import { colorsOf, look, mode } from '../../app/theme.ts'
import { bare, getPictures, openPictures } from '../../themes/pictures.ts'
import { Button, Choice, cx, IconButton, Segments, Switch, soft } from '../../ui/index.tsx'
import { cameFrom, OfferButton, useLook } from './looking.tsx'
import { Section } from './parts.tsx'
import './appearance.css'

/** The theme that waits for its pictures, also while another page is open. The last choice counts. */
const wished = store<string | undefined>(undefined)

/** Chooses a theme. One whose pictures are not here yet comes together with them, or not at all. */
function useChoice() {
  const { settings, set } = useSettings()
  const missing = bare.use()
  const loading = wished.use()
  useEffect(() => {
    // Only this tells whether they are here.
    for (const { id, onDemand } of themes) if (onDemand) void openPictures(id)
  }, [])
  const choose = async (id: string, name: string, base?: ThemeId) => {
    wished.set(undefined)
    if (base && missing.has(base)) {
      wished.set(id)
      const isHere = await getPictures(base).then(
        () => true,
        () => false,
      )
      if (wished.get() !== id) return
      wished.set(undefined)
      if (!isHere)
        return toast(
          t('{name} could not be downloaded. Check your connection and try it again.', { name }),
          { tone: 'error', of: 'settings.update' },
        )
    }
    await set({ theme: id })
  }
  /** What someone should know about a theme without its pictures. */
  const noteOn = (id: string, base: ThemeId) => {
    if (!missing.has(base)) return
    if (loading === id) return t('Downloading its pictures…')
    return settings?.theme === id
      ? t('Its pictures are downloaded as soon as there is a connection.')
      : t('Its pictures are downloaded when you choose it.')
  }
  return { chosenId: loading ?? settings?.theme, settings, choose, noteOn }
}

/** Small pictures of the themes. Used here and when someone starts. */
export function ThemePicker() {
  const { chosenId, settings, choose, noteOn } = useChoice()
  const { data: plugins } = useData('plugins.list')
  const now: Mode = mode.use()
  const size = useNarrow() ? 'phone' : 'wide'
  if (!settings) return null
  const own = plugins?.filter(({ enabled, theme }) => enabled && theme) ?? []
  /** Those of plugins that have no picture stand among the ones without. */
  const hasPicture = (plugin: (typeof own)[number]) => plugin.theme?.picture !== false
  const options = [
    ...themes.map((theme) => ({
      id: theme.id as string,
      name: theme.name,
      about: theme.about,
      theme,
      colors: {},
    })),
    ...own.filter(hasPicture).flatMap((plugin) => {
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
  const plain = [
    ...palettes.map(({ id, name, about, ...palette }) => ({
      id: id as string,
      name,
      about,
      colors: { ...themeOf(paletteBase)[now], ...palette[now] },
    })),
    ...own
      .filter((plugin) => !hasPicture(plugin))
      .map(({ id, name, description, theme }) => ({
        id,
        name,
        about: description,
        colors: { ...themeOf(theme?.base ?? paletteBase)[now], ...theme?.[now] },
      })),
  ]
  return (
    <fieldset className="grid grid-cols-2 gap-3 py-3 min-[560px]:max-[820px]:grid-cols-3 min-[821px]:grid-cols-[repeat(auto-fill,minmax(min(100%,11rem),1fr))] min-[821px]:gap-4">
      <legend className="sr-only">{t('Theme')}</legend>
      {options.map(({ id, name, about, theme, colors }) => {
        const chosen = chosenId === id
        const note = noteOn(id, theme.id)
        return (
          <div key={id} className="relative">
            <label className={cx('theme-card', chosen && 'theme-card-chosen')}>
              <input
                type="radio"
                name="theme"
                className="sr-only"
                checked={chosen}
                onChange={() => void choose(id, name, theme.id)}
              />
              <span className="theme-thumb" style={colorsOf({ ...theme[now], ...colors })}>
                <img {...soft(thumbs[theme.id][now][size])} alt="" />
              </span>
              <span className="theme-name">
                {name} {chosen && <Check aria-hidden className="size-4 text-accent" />}
              </span>
              <span className="theme-about">{about}</span>
              {note && (
                <span role="status" className="theme-note">
                  {note}
                </span>
              )}
            </label>
            <IconButton
              label={t('Hear {name}', { name })}
              className="theme-sound !absolute text-muted"
              onClick={() => preview(theme.id)}
            >
              <Volume2 className="size-[1.15rem]" />
            </IconButton>
          </div>
        )
      })}
      <h3 className="col-span-full mt-2 font-semibold">{t('Without pictures, only colors')}</h3>
      <div className="palettes col-span-full">
        {plain.map(({ id, name, about, colors }) => {
          const chosen = chosenId === id
          return (
            <label key={id} className={cx('palette', chosen && 'palette-chosen')} title={about}>
              <input
                type="radio"
                name="theme"
                className="sr-only"
                checked={chosen}
                onChange={() => void choose(id, name)}
              />
              <span aria-hidden className="palette-colors" style={colorsOf(colors)}>
                <i />
                <b>Aa</b>
              </span>
              {name}
              {chosen && <Check aria-hidden className="size-4 text-accent" />}
            </label>
          )
        })}
      </div>
    </fieldset>
  )
}

/** The themes that another device has and this one lacks. */
function OtherThemes() {
  const run = useRun()
  const { data } = useData('plugins.offers')
  const { dialog, look, lookAtFiles } = useLook(async (origin) =>
    Boolean(await run('plugins.install', origin)),
  )
  const offers = data?.filter(({ base }) => base) ?? []
  return (
    <>
      {offers.length > 0 && <h3 className="mt-2 font-semibold">{t('On your other devices')}</h3>}
      {offers.map(({ id, name, source }) => (
        <div key={id} className="feed-row">
          <div className="min-w-0 flex-1">
            <div className="font-semibold">{name}</div>
            <div className="wrap-anywhere text-muted text-sm">{cameFrom(source)}</div>
          </div>
          <OfferButton
            name={name}
            source={source}
            onAdd={() => void (source ? look({ url: source }) : lookAtFiles())}
          />
        </div>
      ))}
      {dialog}
    </>
  )
}

/** All of them can be heard. The two that arrive by themselves come first. */
const soundNames = (): Record<SoundName, string> => ({
  news: t('Notification'),
  alert: t('Alert'),
  error: t('Error'),
  save: t('Saved'),
  done: t('Done'),
  open: t('Open article'),
  move: t('Change page'),
})

/** Only where the settings are also those of another device, or of another browser on a server. */
function OwnLook() {
  const { settings, set } = useSettings()
  const { data: sync } = useData('sync.state')
  if (!settings?.ownLook && !sync?.kind && sync?.host !== 'server') return null
  return (
    <Section>
      <Switch
        label={t('Use this look only on this device')}
        hint={t('Your other devices keep their own brightness, text and theme.')}
        checked={settings?.ownLook ?? false}
        onChange={(ownLook) => {
          // One that still waits was meant for this device, and would now come to all of them.
          if (!ownLook) wished.set(undefined)
          void set({ ownLook })
        }}
      />
    </Section>
  )
}

export function Appearance() {
  const { settings, set } = useSettings()
  if (!settings) return null
  return (
    <>
      <OwnLook />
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
        <OtherThemes />
      </Section>
      <Section title={t('Sounds')}>
        <Switch
          label={t('Play the sounds of the theme')}
          checked={settings.sounds}
          onChange={(sounds) => void set({ sounds })}
        />
        {settings.sounds && (
          <>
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
            <div className="setting">
              <span className="font-semibold text-[0.9375rem]">{t('Test')}</span>
              <fieldset aria-label={t('Test')} className="flex flex-wrap gap-2">
                {Object.entries(soundNames()).map(([name, label]) => (
                  <Button
                    key={name}
                    small
                    onClick={() => preview(look.get().theme, name as SoundName)}
                  >
                    {label}
                  </Button>
                ))}
              </fieldset>
            </div>
          </>
        )}
      </Section>
    </>
  )
}
