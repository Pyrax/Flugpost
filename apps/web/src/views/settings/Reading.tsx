import { t } from '@flugpost/app/language'
import { choices, rowParts, useSettings } from '@flugpost/app/settings'
import { Fragment } from 'react'
import { Choice, Switch } from '../../ui/index.tsx'
import { Section } from './parts.tsx'

export function Reading() {
  const { settings, set } = useSettings()
  if (!settings) return null
  const { list } = settings
  return (
    <>
      <Section
        title={t('Lists')}
        about={t('What each row shows. The same menu is above every list.')}
      >
        {rowParts(list).map(({ part, label, fixed }) => (
          <Fragment key={part}>
            <Switch
              label={label}
              checked={list[part]}
              disabled={fixed}
              onChange={(on) => void set({ list: { [part]: on } })}
            />
            {part === 'summary' && list.summary && (
              <Choice
                label={t('Length of the summary')}
                value={list.lines}
                options={choices.lines()}
                onChange={(lines) => void set({ list: { lines } })}
              />
            )}
          </Fragment>
        ))}
        <Choice
          label={t('Order')}
          value={settings.order}
          options={choices.order()}
          onChange={(order) => void set({ order })}
        />
        <Switch
          label={t('Group the same story')}
          hint={t('Several outlets on one story become one row.')}
          checked={settings.mergeStories}
          onChange={(mergeStories) => void set({ mergeStories })}
        />
      </Section>
      <Section title={t('Articles')}>
        <Switch
          label={t('Mark as read while scrolling')}
          checked={settings.readOnScroll}
          onChange={(readOnScroll) => void set({ readOnScroll })}
        />
        <Switch
          label={t('Load whole articles on demand')}
          hint={t('Shows only the summary at first. A button loads the rest. Saves mobile data.')}
          checked={!settings.wholeArticles}
          onChange={(isOnDemand) => void set({ wholeArticles: !isOnDemand })}
        />
        <Switch
          label={t('Look up missing pictures')}
          hint={t('Asks the website of each new article once.')}
          checked={settings.previews}
          onChange={(previews) => void set({ previews })}
        />
        <Switch
          label={t('Open articles on their website')}
          hint={t('Instead of the reader')}
          checked={settings.openOriginal}
          onChange={(openOriginal) => void set({ openOriginal })}
        />
        <Choice
          label={t('Check feeds')}
          hint={t('Rarely updated feeds are checked less often.')}
          value={settings.refreshMinutes}
          options={choices.refresh()}
          onChange={(refreshMinutes) => void set({ refreshMinutes })}
        />
        <Choice
          label={t('Keep read articles')}
          hint={t('Unread articles stay for a year, bookmarks and notes always.')}
          value={settings.keepDays}
          options={choices.keep()}
          onChange={(keepDays) => void set({ keepDays })}
        />
      </Section>
    </>
  )
}
