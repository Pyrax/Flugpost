import { messageOf, useClient, useData, useRun } from '@flugpost/app/data'
import { shortTime, t } from '@flugpost/app/language'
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
  useDraft,
} from '../../ui/index.tsx'
import { Section, useSettings } from './parts.tsx'

type Channel = Settings['notifications']['channels'][number]

export function Notifications() {
  const { settings, set } = useSettings()
  const { data: me } = useData('accounts.me')
  const email = useDraft(
    settings?.notifications.email ?? '',
    (next) => void set({ notifications: { email: next } }),
  )
  const ntfy = useDraft(
    settings?.notifications.ntfy ?? '',
    (next) => void set({ notifications: { ntfy: next } }),
  )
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
          onChange={(enabled) => change({ enabled })}
        />
        {notifications.enabled && (
          <>
            <Choice
              label={t('At most')}
              value={notifications.everyMinutes}
              options={[
                [60, t('Every hour')],
                [240, t('Every 4 hours')],
                [720, t('Twice a day')],
                [1440, t('Once a day')],
                [10_080, t('Once a week')],
              ]}
              onChange={(everyMinutes) => change({ everyMinutes })}
            />
            <Choice
              label={t('What it contains')}
              value={notifications.detail}
              options={[
                ['count', t('Only the number')],
                ['titles', t('Titles')],
                ['summaries', t('Titles and summaries')],
              ]}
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
          onChange={async (on) => {
            if (on && !(await platform().mayNotify()))
              toast(
                t('The browser blocks notifications for this page. Allow them in its settings.'),
                { tone: 'error' },
              )
            channel('app', on)
          }}
        />
        {me.can.push && <Push on={has('push')} onChange={(on) => channel('push', on)} />}
        {me.can.mail && (
          <>
            <Switch
              label={t('By email')}
              checked={has('email')}
              onChange={(on) => channel('email', on)}
            />
            {has('email') && (
              <Field className="pb-3" type="email" label={t('Email address')} {...email} />
            )}
          </>
        )}
        <Switch
          label="ntfy"
          hint={t('A free app for phones that receives messages from any program')}
          checked={has('ntfy')}
          onChange={(on) => channel('ntfy', on)}
        />
        {has('ntfy') && (
          <Field
            className="pb-3"
            type="url"
            label={t('Address of your topic')}
            placeholder="https://ntfy.sh/…"
            {...ntfy}
          />
        )}
      </Section>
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

const kinds: Record<Rule['kind'], { title: string; about: string; add: string; example: string }> =
  {
    alert: {
      title: 'Alerts',
      about: 'You are told at once when an article matches, up to a limit for each day.',
      add: 'New alert',
      example: 'CVE, Linux kernel',
    },
    mute: {
      title: 'Muted',
      about: 'Matching articles never show up.',
      add: 'Mute something',
      example: 'horoscope, transfer rumours',
    },
    save: {
      title: 'Bookmarked automatically',
      about: 'Matching articles become bookmarks, and Markdown files if you save those.',
      add: 'New rule',
      example: 'SQLite',
    },
  }

export function Rules({ kind }: { kind: Rule['kind'] }) {
  const { data: rules } = useData('rules.list')
  const { data: feeds } = useData('feeds.list')
  const run = useRun()
  const [editing, setEditing] = useState<Rule | 'new'>()
  const [dialog, confirm] = useConfirm()
  const names = new Map([
    ...(feeds?.feeds.map(({ id, title }): [string, string] => [id, title]) ?? []),
    ...(feeds?.folders.map(({ id, name }): [string, string] => [id, name]) ?? []),
  ])
  const text = kinds[kind]
  const describe = ({ spec }: Rule) =>
    [
      spec.terms.join(spec.match === 'all' ? ` ${t('and')} ` : ', '),
      [...spec.feeds, ...spec.folders]
        .map((id) => names.get(id))
        .filter(Boolean)
        .join(', '),
      spec.question,
      kind === 'alert' && t('at most {n} a day', { n: spec.maxPerDay }),
    ]
      .filter(Boolean)
      .join('. ')
  return (
    <Section title={t(text.title)} about={t(text.about)}>
      {rules
        ?.filter((rule) => rule.kind === kind)
        .map((rule) => (
          <div key={rule.id} className={cx('feed-row', !rule.enabled && 'opacity-60')}>
            <button
              type="button"
              className="min-w-0 flex-1 text-start"
              onClick={() => setEditing(rule)}
            >
              <span className="block font-medium">{rule.name}</span>
              <span className="block text-muted text-sm">{describe(rule)}</span>
            </button>
            <Menu
              label={t('Options for {name}', { name: rule.name })}
              trigger={<Ellipsis className="size-5" />}
              items={[
                { label: t('Edit'), run: () => setEditing(rule) },
                {
                  label: t(rule.enabled ? 'Pause' : 'Switch on'),
                  run: () => void run('rules.save', { ...rule, enabled: !rule.enabled }),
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
                      await run('rules.remove', { id: rule.id })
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

const splitTerms = (text: string) =>
  (text.match(/\/[^/]+\/i?|[^,\n]+/g) ?? []).map((term) => term.trim()).filter(Boolean)

function EditRule({
  kind,
  rule,
  onClose,
}: {
  kind: Rule['kind']
  rule?: Rule
  onClose: () => void
}) {
  const run = useRun()
  const { data: feeds } = useData('feeds.list')
  const { data: ai } = useData('ai.state')
  const [name, setName] = useState(rule?.name ?? '')
  const [terms, setTerms] = useState(rule?.spec.terms.join(', ') ?? '')
  const [match, setMatch] = useState(rule?.spec.match ?? 'any')
  const [where, setWhere] = useState([...(rule?.spec.folders ?? []), ...(rule?.spec.feeds ?? [])])
  const [perDay, setPerDay] = useState(rule?.spec.maxPerDay ?? 3)
  const [question, setQuestion] = useState(rule?.spec.question ?? '')
  const [busy, setBusy] = useState(false)
  const words = splitTerms(terms)
  const folderIds = new Set(feeds?.folders.map(({ id }) => id))
  const canAsk = Boolean(ai?.ready.decisions || ai?.ready.texts)
  return (
    <Dialog title={rule ? rule.name : t(kinds[kind].add)} open onClose={onClose}>
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          setBusy(true)
          const result = await run('rules.save', {
            id: rule?.id,
            kind,
            name: name.trim() || words.slice(0, 3).join(', ') || question.slice(0, 60) || t('Rule'),
            enabled: rule?.enabled ?? true,
            spec: {
              terms: words,
              match,
              fields: rule?.spec.fields,
              feeds: where.filter((id) => !folderIds.has(id)),
              folders: where.filter((id) => folderIds.has(id)),
              maxPerDay: perDay,
              question: kind === 'alert' && question.trim() ? question.trim() : undefined,
            },
          })
          setBusy(false)
          if (result) onClose()
        }}
      >
        <Field
          label={t('Words')}
          placeholder={t('For example {words}', { words: t(kinds[kind].example) })}
          hint={t('Separate several with commas. /CVE-\\d+/ is a regular expression.')}
          value={terms}
          onChange={(event) => setTerms(event.target.value)}
        />
        {words.length > 1 && (
          <Segments
            label={t('Match')}
            value={match}
            options={[
              ['any', t('One of them')],
              ['all', t('All of them')],
            ]}
            onChange={setMatch}
            className="justify-self-start"
          />
        )}
        {kind === 'alert' && canAsk && (
          <TextArea
            label={t('Question for the AI')}
            hint={t(
              'The alert is sent only when the AI answers yes. It only reads articles with one of the words above.',
            )}
            placeholder={t('For example: Does this affect servers that run Debian?')}
            value={question}
            onChange={(event) => setQuestion(event.target.value)}
          />
        )}
        <details open={where.length > 0}>
          <summary className="cursor-pointer font-semibold text-[0.9375rem]">
            {where.length === 0 ? t('In every feed') : t('Only in chosen feeds')}
          </summary>
          <div className="mt-2 grid max-h-56 gap-1 overflow-y-auto rounded-ui border border-line p-3">
            {[...(feeds?.folders ?? []), ...(feeds?.feeds ?? [])].map((entry) => (
              <label key={entry.id} className="flex items-center gap-2.5 py-0.5 text-[0.9375rem]">
                <input
                  type="checkbox"
                  className="size-4 accent-accent"
                  checked={where.includes(entry.id)}
                  onChange={(event) =>
                    setWhere((list) =>
                      event.target.checked
                        ? [...list, entry.id]
                        : list.filter((id) => id !== entry.id),
                    )
                  }
                />
                <span className={cx('name' in entry && 'font-semibold')}>
                  {'name' in entry ? entry.name : entry.title}
                </span>
              </label>
            ))}
          </div>
        </details>
        {kind === 'alert' && (
          <Choice
            label={t('At most each day')}
            hint={t('More matches wait under Alerts.')}
            value={perDay}
            options={[1, 2, 3, 5, 10, 25, 100].map((n) => [n, String(n)])}
            onChange={setPerDay}
          />
        )}
        <Field
          label={t('Name')}
          placeholder={words.slice(0, 3).join(', ')}
          value={name}
          maxLength={80}
          onChange={(event) => setName(event.target.value)}
        />
        <Button look="solid" type="submit" busy={busy} className="justify-self-end">
          {t('Save')}
        </Button>
      </form>
    </Dialog>
  )
}
