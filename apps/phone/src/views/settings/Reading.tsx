import { t } from '@flugpost/app/language'
import { choices, rowParts, useSettings } from '@flugpost/app/settings'
import { Choice } from '../../ui/form.tsx'
import { Group, Toggle } from '../../ui/index.tsx'

export function Reading() {
  const { settings, set } = useSettings()
  if (!settings) return null
  const { list } = settings
  return (
    <>
      <Group
        title={t('Lists')}
        about={t('What each row shows. The same menu is above every list.')}
      >
        {rowParts(list).map(({ part, label, fixed }) => (
          <Toggle
            key={part}
            title={label}
            on={list[part]}
            onChange={(on) => !fixed && void set({ list: { [part]: on } })}
          />
        ))}
        {list.summary ? (
          <Choice
            title={t('Length of the summary')}
            value={list.lines}
            options={choices.lines()}
            onChange={(lines) => void set({ list: { lines } })}
          />
        ) : null}
        <Choice
          title={t('Order')}
          value={settings.order}
          options={choices.order()}
          onChange={(order) => void set({ order })}
        />
        <Toggle
          title={t('Group the same story')}
          about={t('Several outlets on one story become one row.')}
          on={settings.mergeStories}
          onChange={(mergeStories) => void set({ mergeStories })}
        />
      </Group>
      <Group title={t('Articles')}>
        <Toggle
          title={t('Mark as read while scrolling')}
          on={settings.readOnScroll}
          onChange={(readOnScroll) => void set({ readOnScroll })}
        />
        <Toggle
          title={t('Load whole articles on demand')}
          about={t(
            'Shows only the summary at first. A button or pulling up loads the rest. Saves mobile data.',
          )}
          on={!settings.wholeArticles}
          onChange={(isOnDemand) => void set({ wholeArticles: !isOnDemand })}
        />
        <Toggle
          title={t('Look up missing pictures')}
          about={t('Asks the website of each new article once.')}
          on={settings.previews}
          onChange={(previews) => void set({ previews })}
        />
        <Toggle
          title={t('Open articles on their website')}
          about={t('Instead of the reader')}
          on={settings.openOriginal}
          onChange={(openOriginal) => void set({ openOriginal })}
        />
        <Choice
          title={t('Check feeds')}
          about={t('Rarely updated feeds are checked less often.')}
          value={settings.refreshMinutes}
          options={choices.refresh()}
          onChange={(refreshMinutes) => void set({ refreshMinutes })}
        />
        <Choice
          title={t('Keep read articles')}
          about={t('Unread articles stay for a year, bookmarks and notes always.')}
          value={settings.keepDays}
          options={choices.keep()}
          onChange={(keepDays) => void set({ keepDays })}
        />
      </Group>
    </>
  )
}
