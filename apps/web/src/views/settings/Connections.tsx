import {
  type Connection,
  type Service,
  stateOf,
  useConnectionForm,
  useConnections,
  useMailHint,
  useServices,
  wishesOf,
} from '@flugpost/app/connections'
import { useData, useRun } from '@flugpost/app/data'
import { t } from '@flugpost/app/language'
import { mailWindow } from '@flugpost/app/mail'
import { useSettings } from '@flugpost/app/settings'
import { hostOf, type Sends } from '@flugpost/core'
import { Check, Ellipsis, ExternalLink, Trash2 } from 'lucide-react'
import { type ReactNode, useState } from 'react'
import { platform } from '../../app/platform.ts'
import { pathOf } from '../../app/router.ts'
import {
  Button,
  Checkbox,
  cx,
  Dialog,
  Field,
  IconButton,
  TextArea,
  useConfirm,
  WebLink,
} from '../../ui/index.tsx'
import { Menu } from '../../ui/menu.tsx'
import { once } from '../../ui/once.ts'
import { Waiting } from '../../ui/Waiting.tsx'
import { Mistake, Section } from './parts.tsx'

export function Connections() {
  const { list, serviceOf, services, ...actions } = useConnections()
  const [connectWindow, connect] = useConnectWindow()
  const [dialog, confirm] = useConfirm()
  if (!list || !services) return <Waiting for={['connections.list', 'connections.catalog']} />
  return (
    <>
      {list.length > 0 && (
        <Section title={t('Connected')}>
          {list.map((connection) => {
            const service = serviceOf(connection.connector)
            const { text, isBroken, hasLeft } = stateOf(connection)
            return (
              <div key={connection.id} className="connection">
                <div className="flex items-start gap-3">
                  <div className="min-w-0 flex-1">
                    <h3 className="font-semibold">{connection.name}</h3>
                    <p className={cx('text-sm', isBroken ? 'text-alert' : 'text-muted')}>
                      {!isBroken &&
                        !Object.values(connection.sends).includes(true) &&
                        `${t('Gets nothing on its own.')} `}
                      {text}
                    </p>
                  </div>
                  <Menu
                    label={t('Options for {name}', { name: connection.name })}
                    trigger={<Ellipsis className="size-5" />}
                    items={[
                      hasLeft && {
                        label: t('Send again'),
                        run: () => void actions.retry(connection),
                      },
                      service && {
                        label: service.sendsTest ? t('Send a test') : t('Check the key'),
                        run: () => void actions.test(connection),
                      },
                      service && {
                        label: t('Change'),
                        run: () => connect({ service, connection }),
                      },
                      {
                        label: t('Disconnect'),
                        danger: true,
                        run: async () => {
                          const title = t('Disconnect {name}?', { name: connection.name })
                          if (await confirm({ title, action: t('Disconnect') }))
                            await actions.remove(connection)
                        },
                      },
                    ]}
                  />
                </div>
                {service && (
                  <Wishes
                    service={service}
                    label={t('What {name} gets on its own', { name: connection.name })}
                    sends={connection.sends}
                    onChange={(wish, on) => void actions.toggle(connection, wish, on)}
                  />
                )}
              </div>
            )
          })}
        </Section>
      )}
      <Mailboxes />
      <Services onOpen={(service) => connect({ service })} />
      <OwnLinks />
      <Scripts />
      {connectWindow}
      {dialog}
    </>
  )
}

/** The mailboxes whose emails appear among the feeds. */
function Mailboxes() {
  const run = useRun()
  const { data } = useData('mail.list')
  const [dialog, confirm] = useConfirm()
  return (
    <Section
      title={t('Mailboxes')}
      about={t('Newsletters and other emails of your choice, among your feeds.')}
    >
      {data?.mailboxes.map(({ id, address, server }) => (
        <div key={id} className="feed-row">
          <div className="min-w-0 flex-1">
            <h3 className="truncate font-semibold">{address}</h3>
            <p className="truncate text-muted text-sm">{server}</p>
          </div>
          <Menu
            label={t('Options for {name}', { name: address })}
            trigger={<Ellipsis className="size-5" />}
            items={[
              { label: t('Follow emails'), run: () => mailWindow.set({ mailbox: id }) },
              {
                label: t('Enter a new password'),
                run: () => mailWindow.set({ mailbox: id, isConnecting: true }),
              },
              {
                label: t('Disconnect'),
                danger: true,
                run: async () => {
                  const isSure = await confirm({
                    title: t('Disconnect {name}?', { name: address }),
                    text: t(
                      'Its feeds and emails disappear from Flugpost, except for bookmarks and notes. In the mailbox, everything stays as it is.',
                    ),
                    action: t('Disconnect'),
                  })
                  if (isSure) await run('mail.disconnect', { id })
                },
              },
            ]}
          />
        </div>
      ))}
      <Button className="mt-2" onClick={() => mailWindow.set({ isConnecting: true })}>
        {t(data?.mailboxes.length ? 'Connect another mailbox' : 'Connect a mailbox')}
      </Button>
      {dialog}
    </Section>
  )
}

/** Every service that can be connected. Typing narrows the list down. */
export function Services({
  only,
  onOpen,
}: {
  only?: (service: Service) => boolean
  onOpen: (service: Service) => void
}) {
  const [query, setQuery] = useState('')
  const { data: list } = useData('connections.list')
  const connected = new Set(list?.map(({ connector }) => connector))
  const mailHint = useMailHint()
  const groups = useServices(query, only)
  return (
    <Section
      title={t(only ? 'Send messages to' : 'Connect a service')}
      about={t(
        only
          ? platform().computer
            ? 'Alerts, summaries and news also arrive in these services, as long as Flugpost runs on this computer.'
            : 'Alerts, summaries and news also arrive in these services, even when Flugpost is closed.'
          : 'Send an article there from its menu, or let your bookmarks, summaries and alerts go there on their own.',
      )}
    >
      {!only && (
        <input
          type="search"
          className="input mt-2 md:max-w-xs"
          aria-label={t('Find a service')}
          placeholder={t('Find a service')}
          value={query}
          onChange={(event) => setQuery(event.target.value)}
        />
      )}
      {groups.length === 0 && (
        <p className="py-4 text-muted">
          {t('Not here yet. A webhook, Apprise or IFTTT can pass things on to almost any service.')}{' '}
          <a className="link" href={pathOf({ view: 'settings', id: 'ai' })}>
            {t('An AI is connected on its own page.')}
          </a>
        </p>
      )}
      {mailHint && 'e-mail email'.includes(query.trim().toLowerCase()) && (
        <p className="mt-4 text-muted text-sm">{mailHint}</p>
      )}
      {groups.map(({ id, name, services }) => (
        <div key={id} className="mt-5">
          <h3 className="mb-2 text-muted text-sm">{t(name)}</h3>
          <div className="services">
            {services.map((service) => (
              <button
                key={service.id}
                type="button"
                className="service"
                onClick={() => onOpen(service)}
              >
                {connected.has(service.id) && (
                  <Check
                    className="me-1.5 inline size-4 text-accent"
                    role="img"
                    aria-label={t('Connected')}
                  />
                )}
                {service.name}
              </button>
            ))}
          </div>
        </div>
      ))}
    </Section>
  )
}

const Wishes = ({
  service,
  label,
  sends,
  onChange,
}: {
  service: Service
  label: string
  sends: Partial<Sends>
  onChange: (wish: keyof Sends, on: boolean) => void
}) => (
  <fieldset className="mt-2">
    <legend className="sr-only">{label}</legend>
    <div className="flex flex-wrap gap-x-5 gap-y-1">
      {wishesOf(service).map(([id, name]) => (
        <Checkbox
          key={id}
          className="gap-2 py-1"
          checked={Boolean(sends[id])}
          onChange={(on) => onChange(id, on)}
        >
          {t(name)}
        </Checkbox>
      ))}
    </div>
    {sends.bookmarks && !service.lateNotes && (
      <p className="text-muted text-sm">
        {t('A note goes along when it is there first. One you write later stays in Flugpost.')}
      </p>
    )}
  </fieldset>
)

/** What is being connected, or the connection that is being changed. */
interface Connecting {
  service: Service
  connection?: Connection
}

/** The window that connects a service or changes a connection, and what opens it. */
export function useConnectWindow(): [ReactNode, (what: Connecting) => void] {
  const [open, setOpen] = useState<Connecting>()
  const connectWindow = open && (
    <ConnectService
      {...open}
      // A test may end when another window is open already.
      onClose={() => setOpen((now) => (now === open ? undefined : now))}
    />
  )
  return [connectWindow, setOpen]
}

function ConnectService({ service, connection, onClose }: Connecting & { onClose: () => void }) {
  const form = useConnectionForm(service, connection)
  const { Note } = platform()
  return (
    <Dialog
      open
      onClose={onClose}
      title={
        connection
          ? t('Change {name}', { name: connection.name })
          : t('Connect {name}', { name: service.name })
      }
    >
      <form
        className="grid gap-4"
        onSubmit={async (event) => {
          event.preventDefault()
          if (await form.save()) onClose()
        }}
      >
        {Note && <Note page="connect" />}
        <p className="wrap-anywhere max-w-[60ch] leading-relaxed">{service.help}</p>
        {service.isNearby && (
          <p className="max-w-[60ch] text-muted leading-relaxed">
            {platform().kind === 'phone'
              ? t(
                  'Enter the address of your computer. The program has to listen on the network, and this phone has to be in the same one.',
                )
              : t(
                  'Your server opens this address, not your browser. So the server has to reach it, and the administrator has to allow it.',
                )}{' '}
            <WebLink href="https://github.com/Pyrax/Flugpost/blob/main/docs/connectors.md#programs-on-your-own-computer">
              {t('How that works')}
            </WebLink>
            {service.group === 'notes' && (
              <>
                {'. '}
                {t('Or let Flugpost write Markdown files into a folder:')}{' '}
                <a className="link" href={pathOf({ view: 'settings', id: 'markdown' })}>
                  {t('Markdown and Obsidian')}
                </a>
              </>
            )}
          </p>
        )}
        {service.link && (
          <WebLink
            className="wrap-anywhere inline-flex items-center gap-1.5 justify-self-start"
            href={service.link}
          >
            {t('Open {site}', { site: hostOf(service.link) })}{' '}
            <ExternalLink className="size-4 flex-none" />
          </WebLink>
        )}
        {service.fields.map(({ id, label, placeholder, secret, isPrivate, optional, isLong }) => {
          const shared = {
            label: optional ? t('{label} (optional)', { label }) : label,
            spellCheck: false,
            placeholder:
              (secret || isPrivate) && connection?.stored.includes(id)
                ? t('Saved. Type to replace it.')
                : placeholder,
            value: form.values[id] ?? '',
          }
          return isLong ? (
            <TextArea
              key={id}
              {...shared}
              rows={6}
              onChange={(event) => form.change(id, event.target.value)}
            />
          ) : (
            <Field
              key={id}
              {...shared}
              type={secret ? 'password' : 'text'}
              autoComplete="off"
              onChange={(event) => form.change(id, event.target.value)}
            />
          )
        })}
        <div>
          <h3 className="font-semibold text-[0.9375rem]">{t('Goes there on its own')}</h3>
          <Wishes
            service={service}
            label={t('Goes there on its own')}
            sends={form.sends}
            onChange={form.wish}
          />
        </div>
        <details>
          <summary className="cursor-pointer text-[0.9375rem]">{t('Name')}</summary>
          <Field
            className="mt-2"
            label={t('Name of this connection')}
            hint={t('Useful when you connect the same service twice.')}
            value={form.name}
            maxLength={60}
            onChange={(event) => form.setName(event.target.value)}
          />
        </details>
        {form.problem && <Mistake>{form.problem}</Mistake>}
        <Button
          look="solid"
          type="submit"
          busy={form.busy}
          disabled={!form.isComplete}
          className="justify-self-end"
        >
          {t(service.sendsTest ? 'Save and send a test' : 'Save and check')}
        </Button>
      </form>
    </Dialog>
  )
}

/** Links to services that nobody has connected here, written by the person. */
function OwnLinks() {
  const { settings, set } = useSettings()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  if (!settings) return null
  const { shareLinks } = settings
  return (
    <Section
      title={t('Links in the menu of an article')}
      about={t(
        'For services that take an address, such as your own bookmark manager. Flugpost fills in {url}, {title} and {text}.',
        { url: '{url}', title: '{title}', text: '{text}' },
      )}
    >
      {shareLinks.map((link) => (
        <div key={link.name + link.url} className="feed-row">
          <div className="min-w-0 flex-1">
            <div className="font-medium">{link.name}</div>
            <div className="truncate text-muted text-sm">{link.url}</div>
          </div>
          <IconButton
            label={t('Remove {name}', { name: link.name })}
            onClick={() => void set({ shareLinks: shareLinks.filter((entry) => entry !== link) })}
          >
            <Trash2 className="size-[1.1rem]" />
          </IconButton>
        </div>
      ))}
      <form
        className="mt-3 flex flex-wrap items-end gap-3"
        onSubmit={once(async () => {
          const link = { name: name.trim(), url: url.trim() }
          // The same one again takes the place of the first, because twice in the menu helps nobody.
          const others = shareLinks.filter(
            (other) => other.name !== link.name || other.url !== link.url,
          )
          if (await set({ shareLinks: [...others, link] })) {
            setName('')
            setUrl('')
          }
        })}
      >
        <Field
          className="min-w-32 flex-1 max-sm:basis-full"
          label={t('Name')}
          value={name}
          onChange={(event) => setName(event.target.value)}
        />
        <Field
          className="min-w-[min(14rem,100%)] flex-[3] max-sm:basis-full"
          label={t('Address')}
          placeholder="https://example.org/add?url={url}"
          spellCheck={false}
          value={url}
          onChange={(event) => setUrl(event.target.value)}
        />
        <Button type="submit" disabled={!name.trim() || !url.trim()}>
          {t('Add')}
        </Button>
      </form>
    </Section>
  )
}

function Scripts() {
  const { data: me } = useData('accounts.me')
  if (me?.host !== 'server') return null
  return (
    <Section title={t('Scripts and AI programs')}>
      <p className="max-w-[62ch] text-[0.9375rem] text-muted leading-relaxed">
        {t(
          'They can read and change your feeds, articles and settings over HTTP or MCP. Create a key for them under',
        )}{' '}
        <a className="link" href={pathOf({ view: 'settings', id: 'sync' })}>
          {t('Devices and account')}
        </a>
        .
      </p>
    </Section>
  )
}
