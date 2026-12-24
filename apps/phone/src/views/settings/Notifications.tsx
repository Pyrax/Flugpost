import { type Service, useNewsTakers } from '@flugpost/app/connections'
import { useData } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import type { Settings } from '@flugpost/core'
import { askToNotify } from '../../allow.ts'
import { navigate } from '../../router.ts'
import { Choice, TimeChoice } from '../../ui/form.tsx'
import { Group, Line, Toggle } from '../../ui/index.tsx'
import { Connected, Services } from './Connections.tsx'
import { Rules } from './Rules.tsx'

const isMessenger = ({ group }: Service) => group === 'chat' || group === 'push'

type Channel = Settings['notifications']['channels'][number]

export function Notifications() {
  const { settings, set } = useSettings()
  const takers = useNewsTakers()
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
        about={t('One message now and then about what is new. Alerts do not wait for it.')}
      >
        <Toggle
          title={t('Tell me about new articles')}
          on={notifications.enabled}
          onChange={(enabled) => {
            change({ enabled })
            if (enabled && has('app')) void askToNotify()
          }}
        />
        {takers ? <text className="text-muted text-sm leading-snug">{takers}</text> : null}
        {notifications.enabled || takers ? (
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
          onChange={async (on) => channel('app', on && (await askToNotify()))}
        />
      </Group>
      <Connected only={isMessenger} />
      <Services only={isMessenger} />
      <Group
        title={t('Quiet hours')}
        about={t('Chats, phones and browsers get nothing then. What waited arrives afterwards.')}
      >
        <Toggle
          title={t('Hold messages during quiet hours')}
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
            <Toggle
              title={t('Let alerts through')}
              on={notifications.alertsAnytime}
              onChange={(alertsAnytime) => change({ alertsAnytime })}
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
