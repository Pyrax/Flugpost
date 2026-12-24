import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import type { Plugin } from '@flugpost/core'
import { palettes, themeOf, themes } from '@flugpost/themes'
import { thumbs } from '@flugpost/themes/thumbs-phone'
import { Check, Volume2 } from 'lucide'
import { lookOf, preview, useMode } from '../../look.ts'
import { Choice } from '../../ui/form.tsx'
import { cx, Group, Icon, IconButton, Segments, Tap, Toggle } from '../../ui/index.tsx'

/** Small pictures of the themes. Used here and when someone starts. */
export function ThemePicker() {
  const { settings, set } = useSettings()
  const { data: plugins } = useData('plugins.list')
  const mode = useMode()
  if (!settings) return null
  const { theme, palette } = lookOf(settings, (plugins ?? []) as Plugin[])
  const now = palette ?? theme
  return (
    <view className="flex flex-col gap-4">
      {themes.map(({ id, name, about }) => {
        const isOn = id === now
        return (
          <Tap
            key={id}
            chosen={isOn}
            label={`${name}. ${about}`}
            onTap={() => void set({ theme: id })}
            className={cx(
              'flex flex-col overflow-hidden rounded-ui border-2 bg-raised',
              isOn ? 'border-accent' : 'border-transparent',
            )}
          >
            <image
              src={thumbs[id][mode]}
              mode="aspectFill"
              className="w-full bg-soft"
              style={{ height: '230px' }}
            />
            <view className="flex flex-row items-center py-2 pr-1 pl-4">
              <view className="flex min-w-0 flex-1 flex-col gap-0.5">
                <view className="flex flex-row items-center gap-2">
                  <text className="font-strong text-base text-ink">{name}</text>
                  {isOn ? <Icon icon={Check} color="accent" size={17} /> : null}
                </view>
                <text className="text-muted text-sm leading-snug">{about}</text>
              </view>
              <IconButton
                icon={Volume2}
                color="muted"
                size={19}
                label={t('Hear {name}', { name })}
                onTap={() => preview(id, 'news', settings.volume)}
              />
            </view>
          </Tap>
        )
      })}
      <view className="flex flex-col gap-2">
        {palettes.map((entry) => {
          const isOn = entry.id === now
          const colors = { ...themeOf('altitude')[mode], ...entry[mode] }
          return (
            <Tap
              key={entry.id}
              chosen={isOn}
              label={`${entry.name}. ${entry.about}`}
              onTap={() => void set({ theme: entry.id })}
              className={cx(
                'flex flex-row items-center gap-3 rounded-ui border-2 bg-raised p-1.5 pr-4',
                isOn ? 'border-accent' : 'border-transparent',
              )}
            >
              <view
                className="flex flex-row overflow-hidden rounded-ui"
                style={{ width: '64px', height: '44px', backgroundColor: colors.panel }}
              >
                <view style={{ width: '16px', height: '44px', backgroundColor: colors.scrim }} />
                <view className="flex flex-1 items-center justify-center">
                  <text className="font-strong text-base" style={{ color: colors.accent }}>
                    Aa
                  </text>
                </view>
              </view>
              <text className="flex-1 font-strong text-base text-ink">{entry.name}</text>
              {isOn ? <Icon icon={Check} color="accent" size={17} /> : null}
            </Tap>
          )
        })}
      </view>
    </view>
  )
}

export function Appearance() {
  const { settings, set } = useSettings()
  if (!settings) return null
  return (
    <>
      <Group title={t('Theme')}>
        <view className="pt-1.5">
          <ThemePicker />
        </view>
        <view className="h-3" />
        <Choice
          title={t('Brightness')}
          value={settings.mode}
          options={choices.mode()}
          onChange={(mode) => void set({ mode })}
        />
        <Choice
          title={t('Text size')}
          value={settings.textSize}
          options={choices.textSize()}
          onChange={(textSize) => void set({ textSize })}
        />
      </Group>
      <Group title={t('Sounds')}>
        <Toggle
          title={t('Play the sounds of the theme')}
          on={settings.sounds}
          onChange={(sounds) => void set({ sounds })}
        />
        {settings.sounds ? (
          <view className="flex flex-col gap-2.5 py-4">
            <text className="text-base text-ink">{t('Volume')}</text>
            <Segments
              value={[0.25, 0.5, 0.75, 1].find((step) => settings.volume <= step) ?? 1}
              options={[
                [0.25, t('Quiet')],
                [0.5, t('Medium')],
                [0.75, t('Loud')],
                [1, t('Full')],
              ]}
              onChange={(volume) => {
                void set({ volume })
                preview(lookOf(settings, []).theme, 'news', volume)
              }}
            />
          </view>
        ) : null}
      </Group>
    </>
  )
}
