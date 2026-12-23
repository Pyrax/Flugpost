import { t } from '@flugpost/app/language'
import { Choice, Switch } from '../../ui/index.tsx'
import { Section, useSettings } from './parts.tsx'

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
        <Switch
          label={t('Title')}
          checked={list.title}
          disabled={list.title && !list.summary}
          onChange={(title) => void set({ list: { title } })}
        />
        <Switch
          label={t('Summary')}
          checked={list.summary}
          disabled={list.summary && !list.title}
          onChange={(summary) => void set({ list: { summary } })}
        />
        {list.summary && (
          <Choice
            label={t('Length of the summary')}
            value={list.lines}
            options={[1, 2, 3, 4, 6].map((n) => [n, n === 1 ? t('1 line') : t('{n} lines', { n })])}
            onChange={(lines) => void set({ list: { lines } })}
          />
        )}
        <Switch
          label={t('Time')}
          checked={list.date}
          onChange={(date) => void set({ list: { date } })}
        />
        <Switch
          label={t('Photo')}
          checked={list.image}
          onChange={(image) => void set({ list: { image } })}
        />
        <Choice
          label={t('Order')}
          value={settings.order}
          options={[
            ['newest', t('Newest first')],
            ['oldest', t('Oldest first')],
          ]}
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
          label={t('Open articles on their website')}
          hint={t('Instead of the reader')}
          checked={settings.openOriginal}
          onChange={(openOriginal) => void set({ openOriginal })}
        />
        <Choice
          label={t('Check feeds')}
          hint={t('Rarely updated feeds are checked less often.')}
          value={settings.refreshMinutes}
          options={[
            [15, t('Every 15 minutes')],
            [30, t('Every 30 minutes')],
            [60, t('Every hour')],
            [180, t('Every 3 hours')],
            [720, t('Every 12 hours')],
          ]}
          onChange={(refreshMinutes) => void set({ refreshMinutes })}
        />
        <Choice
          label={t('Keep read articles')}
          hint={t('Unread articles and bookmarks always stay.')}
          value={settings.keepDays}
          options={[
            [14, t('2 weeks')],
            [30, t('1 month')],
            [90, t('3 months')],
            [365, t('1 year')],
            [0, t('Forever')],
          ]}
          onChange={(keepDays) => void set({ keepDays })}
        />
      </Section>
    </>
  )
}
