import {
  type Connection,
  type Service,
  stateOf,
  useConnections,
  wishes,
} from '@flugpost/app/connections'
import { messageOf, useClient, useData } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
import {
  perDayChoices,
  type RuleKind,
  ruleKinds,
  useRuleActions,
  useRuleForm,
  useRules,
} from '@flugpost/app/rules'
import { choices } from '@flugpost/app/settings'
import { toast } from '@flugpost/app/toast'
import type { Rule, Settings } from '@flugpost/core'
import { BellRing, Ellipsis, Plus } from 'lucide-react'
import { useEffect, useState } from 'react'
import { platform } from '../../app/platform.ts'
import { pathOf } from '../../app/router.ts'
import {
  Button,
  Choice,
  cx,
  Dialog,
  Field,
  Menu,
  Segments,
  Switch,
  TextArea,
  useConfirm,
} from '../../ui/index.tsx'
import { ConnectService, Services } from './Connections.tsx'
import { Section, useSettings } from './parts.tsx'

type Channel = Settings['notifications']['channels'][number]

export function Notifications() {
  const { settings, set } = useSettings()
  const { data: me } = useData('accounts.me')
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
        about={t('One message now and then about what is new. Alerts always come at once.')}
      >
        <Switch
          label={t('Tell me about new articles')}
          checked={notifications.enabled}
          onChange={(enabled) => {
            change({ enabled })
            if (enabled && has('app')) void askToNotify()
          }}
        />
        {notifications.enabled && (
          <>
            <Choice
              label={t('At most')}
              value={notifications.everyMinutes}
              options={choices.often()}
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
            platform().kind === 'desktop'
              ? 'On this computer'
              : 'In this browser while Flugpost is open',
          )}
          checked={has('app')}
          onChange={(on) => {
            channel('app', on)
            if (on) void askToNotify()
          }}
        />
        {has('app') && <Permission />}
        {me.can.push && <Push on={has('push')} onChange={(on) => channel('push', on)} />}
      </Section>
      <Messengers />
      <Background />
      <Section title={t('Quiet hours')}>
        <Switch
          label={t('Hold notifications during quiet hours')}
          checked={notifications.quiet}
          onChange={(quiet) => change({ quiet })}
        />
        {notifications.quiet && (
          <div className="setting">
            <span className="font-semibold text-[0.9375rem]">{t('From and to')}</span>
            <span className="flex items-center gap-2">
              <input
                type="time"
                aria-label={t('From')}
                className="input !w-auto"
                value={notifications.quietFrom}
                onChange={(event) =>
                  event.target.value && change({ quietFrom: event.target.value })
                }
              />
              <input
                type="time"
                aria-label={t('To')}
                className="input !w-auto"
                value={notifications.quietTo}
                onChange={(event) => event.target.value && change({ quietTo: event.target.value })}
              />
            </span>
          </div>
        )}
      </Section>
      <Recent />
    </>
  )
}

/** Asks the browser for permission and explains what to do when it says no. */
async function askToNotify(): Promise<boolean> {
  if (await platform().mayNotify()) return true
  toast(t('The browser blocks notifications for this page. Allow them in its settings.'), {
    tone: 'error',
  })
  return false
}

/** Without the permission of the browser, nothing would ever show up. */
function Permission() {
  const [state, setState] = useState(platform().noticeState())
  const ask = async () => {
    await askToNotify()
    setState(platform().noticeState())
  }
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2 pb-3 text-[0.9375rem]">
      {state === 'yes' ? (
        <Button
          small
          onClick={() => platform().notify('Flugpost', t('This is what a message looks like.'))}
        >
          {t('Send a test')}
        </Button>
      ) : (
        <>
          <span className="flex-1 basis-56 text-alert">
            {t(
              state === 'ask'
                ? 'The browser has not allowed notifications yet.'
                : 'The browser blocks notifications for this page. Allow them in its settings, next to the address.',
            )}
          </span>
          {state === 'ask' && (
            <Button small onClick={() => void ask()}>
              {t('Allow')}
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
  const [open, setOpen] = useState<{ service: Service; connection?: Connection }>()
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
                onClick={() => setOpen({ service, connection })}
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
      <Services only={isMessenger} onOpen={(service) => setOpen({ service })} />
      {open && (
        <ConnectService
          key={open.connection?.id ?? open.service.id}
          {...open}
          onClose={() => setOpen(undefined)}
        />
      )}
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
        hint={t('Flugpost stays in the tray. Quit it there.')}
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
      toast(error instanceof Error ? error.message : t('This did not work.'), { tone: 'error' })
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
          </span>
        </a>
      ))}
    </Section>
  )
}

export function Rules({ kind }: { kind: RuleKind }) {
  const rules = useRules(kind)
  const actions = useRuleActions()
  const [editing, setEditing] = useState<Rule | 'new'>()
  const [dialog, confirm] = useConfirm()
  const text = ruleKinds[kind]
  return (
    <Section title={t(text.title)} about={t(text.about)}>
      {rules?.map(({ rule, about }) => (
        <div key={rule.id} className={cx('feed-row', !rule.enabled && 'opacity-60')}>
          <button
            type="button"
            className="min-w-0 flex-1 text-start"
            onClick={() => setEditing(rule)}
          >
            <span className="block font-medium">{rule.name}</span>
            <span className="block text-muted text-sm">{about}</span>
          </button>
          <Menu
            label={t('Options for {name}', { name: rule.name })}
            trigger={<Ellipsis className="size-5" />}
            items={[
              { label: t('Edit'), run: () => setEditing(rule) },
              {
                label: t(rule.enabled ? 'Pause' : 'Switch on'),
                run: () => void actions.pause(rule),
              },
              {
                label: t('Delete'),
                danger: true,
                run: async () => {
                  if (
                    await confirm({
                      title: t('Delete {name}?', { name: rule.name }),
                      action: t('Delete'),
                    })
                  )
                    await actions.remove(rule)
                },
              },
            ]}
          />
        </div>
      ))}
      <Button className="mt-3" onClick={() => setEditing('new')}>
        {kind === 'alert' ? <BellRing className="size-4" /> : <Plus className="size-4" />}{' '}
        {t(text.add)}
      </Button>
      {editing && (
        <EditRule
          kind={kind}
          rule={editing === 'new' ? undefined : editing}
          onClose={() => setEditing(undefined)}
        />
      )}
      {dialog}
    </Section>
  )
}

function EditRule({ kind, rule, onClose }: { kind: RuleKind; rule?: Rule; onClose: () => void }) {
  const form = useRuleForm(kind, rule)
  const { words, where, change } = form
  const { settings } = useSettings()
  const channels = settings?.notifications.channels
  return (
    <Dialog title={rule ? rule.name : t(ruleKinds[kind].add)} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (!(await form.save())) return
          onClose()
          if (kind === 'alert' && channels?.includes('app')) await askToNotify()
        }}
      >
        <Field
          label={t('Words')}
          placeholder={t('For example {words}', { words: t(ruleKinds[kind].example) })}
          hint={form.found || t('Separate several with commas.')}
          value={form.terms}
          onChange={(event) => change({ terms: event.target.value })}
        />
        {words.length > 1 && (
          <Segments
            label={t('Match')}
            value={form.match}
            options={[
              ['any', t('One of them')],
              ['all', t('All of them')],
            ]}
            onChange={(match) => change({ match })}
            className="justify-self-start"
          />
        )}
        {form.canAsk && (
          <TextArea
            label={t('Question for the AI')}
            hint={t(
              'The alert is sent only when the AI answers yes. It only reads articles with one of the words above.',
            )}
            placeholder={t('For example: Does this affect servers that run Debian?')}
            value={form.question}
            onChange={(event) => change({ question: event.target.value })}
          />
        )}
        <details open={where.length > 0}>
          <summary className="cursor-pointer font-semibold text-[0.9375rem]">
            {where.length === 0 ? t('In every feed') : t('Only in chosen feeds')}
          </summary>
          <div className="mt-2 grid max-h-56 gap-1 overflow-y-auto rounded-ui border border-line p-3">
            {form.places.map(({ id, name, isFolder }) => (
              <label key={id} className="flex items-center gap-2.5 py-0.5 text-[0.9375rem]">
                <input
                  type="checkbox"
                  className="size-4 accent-accent"
                  checked={where.includes(id)}
                  onChange={(event) =>
                    change({
                      where: event.target.checked
                        ? [...where, id]
                        : where.filter((entry) => entry !== id),
                    })
                  }
                />
                <span className={cx(isFolder && 'font-semibold')}>{name}</span>
              </label>
            ))}
          </div>
        </details>
        {kind === 'alert' && (
          <Choice
            label={t('At most each day')}
            hint={t('More matches wait under Alerts.')}
            value={form.perDay}
            options={perDayChoices}
            onChange={(perDay) => change({ perDay })}
          />
        )}
        <Field
          label={t('Name')}
          placeholder={form.usualName}
          value={form.name}
          maxLength={80}
          onChange={(event) => change({ name: event.target.value })}
        />
        <Button look="solid" type="submit" busy={form.busy} className="justify-self-end">
          {t('Save')}
        </Button>
      </form>
    </Dialog>
  )
}
