import { t } from '@flugpost/app/language'
import { useSettings } from '@flugpost/app/settings'
import { TimeChoice, Words } from '../../ui/form.tsx'
import { Group, Toggle } from '../../ui/index.tsx'

export function SummarySettings() {
  const { settings, set } = useSettings()
  if (!settings) return null
  const { digests } = settings
  return (
    <Group
      title={t('Written on a schedule')}
      about={t(
        'They compare what the outlets say, with links to every article. Without an AI you get the most reported stories as a list.',
      )}
    >
      <Toggle
        title={t('Every day')}
        on={digests.daily}
        onChange={(daily) => void set({ digests: { daily } })}
      />
      <Toggle
        title={t('Every week')}
        about={t('On Mondays')}
        on={digests.weekly}
        onChange={(weekly) => void set({ digests: { weekly } })}
      />
      <Toggle
        title={t('Every month')}
        about={t('On the first day')}
        on={digests.monthly}
        onChange={(monthly) => void set({ digests: { monthly } })}
      />
      <TimeChoice
        title={t('Ready at')}
        value={digests.at}
        onChange={(at) => void set({ digests: { at } })}
      />
      <Toggle
        title={t('Tell me when one is ready')}
        on={digests.notify}
        onChange={(notify) => void set({ digests: { notify } })}
      />
      <Words
        label={t('Topics')}
        hint={t('Each topic gets its own daily summary when something about it arrived.')}
        placeholder={t('Add a topic')}
        value={digests.topics}
        onChange={(topics) => void set({ digests: { topics } })}
      />
    </Group>
  )
}
