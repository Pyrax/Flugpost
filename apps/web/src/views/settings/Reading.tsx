import { useData } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { tellsNetwork } from '@flugpost/app/pictures'
import { choices, rowParts, useSettings } from '@flugpost/app/settings'
import { swipeChoices, swipes } from '@flugpost/app/swipes'
import { Fragment } from 'react'
import { isTouch } from '../../app/platform.ts'
import { Choice, Switch } from '../../ui/index.tsx'
import { Section } from './parts.tsx'

const cannotTell = () => !tellsNetwork()

const hintFor = (minutes: number, isOnServer: boolean) =>
  minutes > 0
    ? t('Rarely updated feeds are checked less often.')
    : t('When they usually have news, up to every {n} minutes.', { n: isOnServer ? 5 : 30 })

export function Reading() {
  const { settings, set } = useSettings()
  const { data: me } = useData('accounts.me')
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
          label={t('Load whole articles by themselves')}
          hint={t('Off saves mobile data. A button in the article then loads the rest.')}
          checked={settings.wholeArticles}
          onChange={(wholeArticles) => void set({ wholeArticles })}
        />
        <Choice
          label={t('Load pictures in articles')}
          hint={
            settings.pictures === 'wifi' && cannotTell()
              ? t(
                  'This device does not tell whether it is on Wi-Fi, so pictures always load. To save data, choose Never.',
                )
              : t('The title picture always loads, and any other as soon as you choose it.')
          }
          value={settings.pictures}
          options={choices.pictures()}
          onChange={(pictures) => void set({ pictures })}
        />
        <Switch
          label={t('Look up missing pictures')}
          hint={t('Asks the website of each new article once.')}
          checked={settings.previews}
          onChange={(previews) => void set({ previews })}
        />
        <Switch
          label={t('Open articles on their website')}
          hint={t(
            isTouch()
              ? 'Hold an article to open it here instead.'
              : 'The three dots on an article still open it here.',
          )}
          checked={settings.openOriginal}
          onChange={(openOriginal) => void set({ openOriginal })}
        />
        <Choice
          label={t('Check feeds')}
          hint={hintFor(settings.refreshMinutes, me?.host === 'server')}
          value={settings.refreshMinutes}
          options={choices.refresh(settings.refreshMinutes)}
          onChange={(refreshMinutes) => void set({ refreshMinutes })}
        />
        {me?.host === 'phone' && (settings.wifiOnly || !cannotTell()) && (
          <Switch
            label={t('Load news only on Wi-Fi')}
            hint={t('On mobile data, pulling the page down still loads them. Syncing goes on.')}
            checked={settings.wifiOnly}
            onChange={(wifiOnly) => void set({ wifiOnly })}
          />
        )}
        <Choice
          label={t('Keep read articles')}
          hint={t('Bookmarks and notes always stay.')}
          value={settings.keepDays}
          options={choices.keep(settings.keepDays)}
          onChange={(keepDays) => void set({ keepDays })}
        />
        <Choice
          label={t('Keep unread articles')}
          hint={t('At least as long as read ones. A shorter time saves space.')}
          value={settings.keepUnreadDays}
          options={choices.keep(settings.keepUnreadDays)}
          onChange={(keepUnreadDays) => void set({ keepUnreadDays })}
        />
      </Section>
      {matchMedia('(any-pointer: coarse)').matches && <Gestures />}
    </>
  )
}

function Gestures() {
  const choice = swipes.use()
  return (
    <Section
      title={t('With a finger')}
      about={t(
        'On Home and in every list. Holding an article shows everything you can do with it, and pulling the page down checks for news.',
      )}
    >
      <Choice
        label={t('Swipe to the right')}
        value={choice.right}
        options={swipeChoices()}
        onChange={(right) => swipes.set((now) => ({ ...now, right }))}
      />
      <Choice
        label={t('Swipe to the left')}
        value={choice.left}
        options={swipeChoices()}
        onChange={(left) => swipes.set((now) => ({ ...now, left }))}
      />
    </Section>
  )
}
