import { useData } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import { toast } from '@flugpost/app/toast'
import type { Settings } from '@flugpost/core'
import { ask as askPhone } from '../../native.ts'
import { navigate } from '../../router.ts'
import { Choice, SavedField, TimeChoice } from '../../ui/form.tsx'
import { Group, Line, Toggle } from '../../ui/index.tsx'
import { Rules } from './Rules.tsx'

type Channel = Settings['notifications']['channels'][number]

export function Notifications() {
  const { settings, set } = useSettings()
  if (!settings) return null
  const { notifications } = settings
  const change = (patch: Partial<Settings['notifications']>) => void set({ notifications: patch })
  const has = (name: Channel) => notifications.channels.includes(name)
  const channel = (name: Channel, on: boolean) =>
    change({
      channels: on
        ? [...new Set([...notifications.channels, name])]
        : notifications.channels.filter((entry) => entry !== name),
    })
  return (
    <>
      <Rules kind="alert" />
      <Group
        title={t('New articles')}
        about={t('One message now and then about what is new. Alerts always come at once.')}
      >
        <Toggle
          title={t('Tell me about new articles')}
          on={notifications.enabled}
          onChange={(enabled) => change({ enabled })}
        />
        {notifications.enabled ? (
          <>
            <Choice
              title={t('At most')}
              value={notifications.everyMinutes}
              options={choices.often()}
              onChange={(everyMinutes) => change({ everyMinutes })}
            />
            <Choice
              title={t('What it contains')}
              value={notifications.detail}
              options={choices.detail()}
              onChange={(detail) => change({ detail })}
            />
          </>
        ) : null}
      </Group>
      <Group title={t('Where they arrive')}>
        <Toggle
          title={t('On this phone')}
          about={t('Android looks for news about every 15 minutes while the app is closed.')}
          on={has('app')}
          onChange={async (on) => {
            const isAllowed =
              !on || (await askPhone<boolean>((native, done) => native.allowNotes(done)))
            if (!isAllowed)
              toast(t('Android blocks notifications of this app. Allow them in its settings.'), {
                tone: 'error',
              })
            channel('app', on && isAllowed)
          }}
        />
        <Toggle
          title="ntfy"
          about={t('A free app that receives messages from any program')}
          on={has('ntfy')}
          onChange={(on) => channel('ntfy', on)}
        />
        {has('ntfy') ? (
          <view className="pt-4">
            <SavedField
              label={t('Address of your topic')}
              placeholder="https://ntfy.sh/…"
              value={notifications.ntfy}
              onSave={(ntfy) => change({ ntfy })}
            />
          </view>
        ) : null}
      </Group>
      <Group title={t('Quiet hours')}>
        <Toggle
          title={t('Hold notifications during quiet hours')}
          on={notifications.quiet}
          onChange={(quiet) => change({ quiet })}
        />
        {notifications.quiet ? (
          <>
            <TimeChoice
              title={t('From')}
              value={notifications.quietFrom}
              onChange={(quietFrom) => change({ quietFrom })}
            />
            <TimeChoice
              title={t('To')}
              value={notifications.quietTo}
              onChange={(quietTo) => change({ quietTo })}
            />
          </>
        ) : null}
      </Group>
      <Recent />
    </>
  )
}

function Recent() {
  const { data } = useData('notices.list', { limit: 15 })
  if (!data?.length) return null
  return (
    <Group title={t('Recent notifications')}>
      {data.map(({ id, title, body, articleId, summaryId, createdAt, status }) => (
        <Line
          key={id}
          title={title}
          about={[body, status === 'held' && t('Over the daily limit')].filter(Boolean).join('. ')}
          value={shortTime(createdAt)}
          onTap={() =>
            navigate(
              articleId
                ? { view: 'alerts', article: articleId }
                : summaryId
                  ? { view: 'summaries', id: summaryId }
                  : { view: 'unread' },
            )
          }
        />
      ))}
    </Group>
  )
}
