import {
  type Service,
  stateOf,
  useConnections,
  useNewsTakers,
  wishes,
} from '@flugpost/app/connections'
import { messageOf, useClient, useData, useRun } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import { choices, useSettings } from '@flugpost/app/settings'
import { toast } from '@flugpost/app/toast'
import type { Settings } from '@flugpost/core'
import { useEffect, useState } from 'react'
import { askToNotify } from '../../app/notify.ts'
import { platform } from '../../app/platform.ts'
import { pathOf } from '../../app/router.ts'
import { isIphone } from '../../app/shell.ts'
import { Button, Choice, cx, Switch } from '../../ui/index.tsx'
import { Services, useConnectWindow } from './Connections.tsx'
import { Section } from './parts.tsx'
import { Rules } from './Rules.tsx'

type Channel = Settings['notifications']['channels'][number]

export function Notifications() {
  const { settings, set } = useSettings()
  const { data: me } = useData('accounts.me')
  const takers = useNewsTakers()
  if (!settings || !me) return null
  const { notifications } = settings
  const change = (patch: Partial<Settings['notifications']>) => void set({ notifications: patch })
  const channel = (name: Channel, on: boolean) =>
    change({
      channels: on
        ? [...new Set([...notifications.channels, name])]
        : notifications.channels.filter((entry) => entry !== name),
    })
  const has = (name: Channel) => notifications.channels.includes(name)
  return (
    <>
      <Rules kind="alert" />
      <Section
        title={t('New articles')}
        about={t('One message now and then about what is new. Alerts do not wait for it.')}
      >
        <Switch
          label={t('Tell me about new articles')}
          checked={notifications.enabled}
          onChange={(enabled) => {
            change({ enabled })
            if (enabled && has('app')) void askToNotify()
          }}
        />
        {takers && <p className="pb-2 text-muted text-sm">{takers}</p>}
        {(notifications.enabled || takers) && (
          <>
            <Choice
              label={t('At most')}
              value={notifications.everyMinutes}
              options={choices.often(notifications.everyMinutes)}
              onChange={(everyMinutes) => change({ everyMinutes })}
            />
            <Choice
              label={t('What it contains')}
              value={notifications.detail}
              options={choices.detail()}
              onChange={(detail) => change({ detail })}
            />
          </>
        )}
      </Section>
      <Section title={t('Where they arrive')}>
        <Switch
          label={t(
            { desktop: 'On this computer', phone: 'On this phone' }[platform().kind as 'phone'] ??
              'In this browser while Flugpost is open',
          )}
          hint={
            isIphone &&
            t('Your iPhone decides when Flugpost may look for news. It can take some hours.')
          }
          checked={has('app')}
          onChange={(on) => {
            channel('app', on)
            if (on) void askToNotify()
          }}
        />
        {has('app') && <Permission />}
        <FromServer />
        {me.can.push && <Push on={has('push')} onChange={(on) => channel('push', on)} />}
      </Section>
      <Background />
      <Section
        title={t('Quiet hours')}
        about={t('Chats, phones and browsers get nothing then. What waited arrives afterwards.')}
      >
        <Switch
          label={t('Hold messages during quiet hours')}
          checked={notifications.quiet}
          onChange={(quiet) => change({ quiet })}
        />
        {notifications.quiet && (
          <div className="setting">
            <span className="font-semibold text-[0.9375rem]">{t('From and to')}</span>
            <span className="flex flex-wrap items-center gap-2">
              {(['quietFrom', 'quietTo'] as const).map((name) => (
                <input
                  key={name}
                  type="time"
                  aria-label={t(name === 'quietFrom' ? 'From' : 'To')}
                  className="input !w-auto"
                  value={notifications[name]}
                  onChange={(event) => event.target.value && change({ [name]: event.target.value })}
                />
              ))}
            </span>
          </div>
        )}
        {notifications.quiet && (
          <Switch
            label={t('Let alerts through')}
            checked={notifications.alertsAnytime}
            onChange={(alertsAnytime) => change({ alertsAnytime })}
          />
        )}
      </Section>
      <Recent />
      <Messengers />
    </>
  )
}

/** Without the permission of the browser or the phone, nothing would ever show up. */
export function Permission() {
  const [state, setState] = useState(platform().noticeState())
  const { kind, openNoticeSettings } = platform()
  const isPhone = kind === 'phone'
  useEffect(() => {
    const look = () =>
      void platform()
        .renewNoticeState?.()
        .then(() => setState(platform().noticeState()))
    look()
    document.addEventListener('visibilitychange', look)
    return () => document.removeEventListener('visibilitychange', look)
  }, [])
  const ask = async () => {
    await askToNotify()
    setState(platform().noticeState())
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-3 text-[0.9375rem]">
      {state === 'yes' ? (
        <Button
          small
          onClick={() =>
            platform().notify({ title: 'Flugpost', body: t('This is what a message looks like.') })
          }
        >
          {t('Send a test')}
        </Button>
      ) : (
        <>
          <span className="flex-1 basis-56 text-alert">
            {t(
              {
                ask: isPhone
                  ? 'Your phone has not allowed notifications yet.'
                  : 'The browser has not allowed notifications yet.',
                no: isPhone
                  ? 'Your phone blocks notifications of this app.'
                  : 'The browser blocks notifications for this page. Allow them in its settings, next to the address.',
                never: isSecureContext
                  ? 'This browser has no notifications. On an iPhone, add Flugpost to the Home Screen first.'
                  : 'Browsers only allow notifications for addresses that start with https://. Until then, connect a messenger such as ntfy or Telegram below.',
              }[state],
            )}
          </span>
          {state === 'ask' && (
            <Button small onClick={() => void ask()}>
              {t('Allow')}
            </Button>
          )}
          {state === 'no' && openNoticeSettings && (
            <Button small onClick={openNoticeSettings}>
              {t('Open the settings')}
            </Button>
          )}
        </>
      )}
    </div>
  )
}

const isMessenger = ({ group }: Service) => group === 'chat' || group === 'push'

/** Chats and push services that get messages, and the ones that could. */
function Messengers() {
  const { list, serviceOf } = useConnections()
  const [connectWindow, connect] = useConnectWindow()
  const connected = list?.flatMap((connection) => {
    const service = serviceOf(connection.connector)
    return service && isMessenger(service) ? [{ connection, service }] : []
  })
  return (
    <>
      {connected && connected.length > 0 && (
        <Section title={t('Connected')}>
          {connected.map(({ connection, service }) => {
            const { text, isBroken } = stateOf(connection)
            const gets = wishes.filter(([id]) => connection.sends[id]).map(([, name]) => t(name))
            return (
              <button
                key={connection.id}
                type="button"
                className="feed-row w-full text-start"
                onClick={() => connect({ service, connection })}
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{connection.name}</span>
                  <span className={cx('block text-sm', isBroken ? 'text-alert' : 'text-muted')}>
                    {isBroken ? text : gets.join(', ') || t('Gets nothing on its own')}
                  </span>
                </span>
              </button>
            )
          })}
        </Section>
      )}
      <Services only={isMessenger} onOpen={(service) => connect({ service })} />
      {connectWindow}
    </>
  )
}

/** The desktop app only finds news while it runs. */
function Background() {
  const { computer } = platform()
  const [state, setState] = useState<{ background: boolean; autostart: boolean }>()
  useEffect(() => {
    void computer?.read().then(setState)
  }, [computer])
  if (!computer || !state) return null
  const change = async (next: Partial<typeof state>) => {
    try {
      if (next.background !== undefined) await computer.setBackground(next.background)
      if (next.autostart !== undefined) await computer.setAutostart(next.autostart)
      setState({ ...state, ...next })
    } catch (error) {
      toast(messageOf(error), { tone: 'error' })
    }
  }
  return (
    <Section title={t('In the background')}>
      <Switch
        label={t('Keep looking for news when the window is closed')}
        hint={t('Flugpost stays in the tray. Quit it there or with Ctrl+Q.')}
        checked={state.background}
        onChange={(background) =>
          void change(background ? { background } : { background, autostart: false })
        }
      />
      {state.background && (
        <Switch
          label={t('Start with the computer')}
          checked={state.autostart}
          onChange={(autostart) => void change({ autostart })}
        />
      )}
    </Section>
  )
}

/** A phone looks for news about every 30 minutes. Its server knows them earlier, and a push service passes that on. */
function FromServer() {
  const run = useRun()
  const { data: push } = useData('push.state')
  const [busy, setBusy] = useState(false)
  if (!push?.server) return null
  const { server, service, isOn } = push
  const change = async (on: boolean) => {
    if (on && !(await askToNotify())) return
    setBusy(true)
    await run(on ? 'push.join' : 'push.leave', {})
    setBusy(false)
  }
  return (
    <Switch
      label={t('At once from {server}', { server })}
      hint={
        isOn
          ? t('Comes through {service}, which sees when something arrives, but not what.', {
              service: service ?? '',
            })
          : t(
              'Without this, the phone looks for news about every 30 minutes. With it, a push service such as that of Google passes messages on. They are encrypted.',
            )
      }
      checked={isOn}
      disabled={busy}
      onChange={(on) => void change(on)}
    />
  )
}

/** Push works while the browser is closed, but every browser has to be signed up on its own. */
function Push({ on, onChange }: { on: boolean; onChange: (on: boolean) => void }) {
  const client = useClient()
  const [busy, setBusy] = useState(false)
  const [here, setHere] = useState<boolean>()
  const supported = 'serviceWorker' in navigator && 'PushManager' in window
  useEffect(() => {
    if (!supported) return
    void navigator.serviceWorker.getRegistration().then(async (worker) => {
      setHere(Boolean(await worker?.pushManager.getSubscription()))
    })
  }, [supported])
  if (!supported) return null

  const change = async (next: boolean) => {
    setBusy(true)
    try {
      const worker = await navigator.serviceWorker.ready
      if (next) {
        if (!(await platform().mayNotify()))
          throw new Error(t('The browser blocks notifications for this page.'))
        const { key } = (await (await fetch('./api/push-key')).json()) as { key: string }
        const subscription = await worker.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: key,
        })
        const { endpoint, keys } = subscription.toJSON()
        await client.call('push.add', {
          endpoint: endpoint ?? '',
          keys: { p256dh: keys?.p256dh ?? '', auth: keys?.auth ?? '' },
        })
        if (!on) onChange(true)
      } else {
        const subscription = await worker.pushManager.getSubscription()
        if (subscription) {
          await client.call('push.remove', { endpoint: subscription.endpoint })
          await subscription.unsubscribe()
        }
      }
      setHere(next)
    } catch (error) {
      toast(messageOf(error), { tone: 'error' })
    }
    setBusy(false)
  }
  return (
    <Switch
      label={t('In this browser even when Flugpost is closed')}
      checked={Boolean(here) && on}
      disabled={busy || here === undefined}
      onChange={(next) => void change(next)}
    />
  )
}

function Recent() {
  const { data } = useData('notices.list', { limit: 15 })
  if (!data?.length) return null
  return (
    <Section title={t('Recent notifications')}>
      {data.map((notice) => (
        <a
          key={notice.id}
          href={
            notice.articleId
              ? pathOf({ view: 'alerts', article: notice.articleId })
              : notice.summaryId
                ? pathOf({ view: 'summaries', id: notice.summaryId })
                : pathOf({ view: 'home' })
          }
          className="feed-row hover:underline"
        >
          <span className="min-w-0 flex-1">
            <span className="block truncate font-medium">{notice.title}</span>
            {notice.body && (
              <span className="block truncate text-muted text-sm">{notice.body}</span>
            )}
          </span>
          <span className="text-end text-muted text-sm">
            {shortTime(notice.createdAt)}
            {notice.status === 'held' && <span className="block">{t('Over the daily limit')}</span>}
            {notice.status === 'unsure' && (
              <span className="block">{t('The AI was not sure')}</span>
            )}
          </span>
        </a>
      ))}
    </Section>
  )
}
