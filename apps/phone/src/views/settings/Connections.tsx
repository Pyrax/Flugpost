import {
  type Connection,
  type Service,
  stateOf,
  useConnectionForm,
  useConnections,
  useServices,
  wishes,
  wishesOf,
} from '@flugpost/app/connections'
import { t } from '@flugpost/app/language'
import { useSettings } from '@flugpost/app/settings'
import { hostOf, type Sends } from '@flugpost/core'
import { ExternalLink, Trash2 } from 'lucide'
import { useState } from 'react'
import { openLink } from '../../reading/actions.ts'
import { goBack, navigate } from '../../router.ts'
import { Page } from '../../ui/form.tsx'
import { Button, Field, Group, IconButton, Line, Loading, Toggle } from '../../ui/index.tsx'
import { ask } from '../../ui/sheet.tsx'

const open = (service: string, connection?: string) =>
  navigate({ view: 'settings', id: ['link', service, connection].filter(Boolean).join(' ') })

export function Connections() {
  const { list, services } = useConnections()
  if (!list || !services) return <Loading />
  return (
    <>
      <Connected />
      <Services />
      <OwnLinks />
    </>
  )
}

/** What is connected already. A tap leads to its page. */
export function Connected({ only }: { only?: (service: Service) => boolean }) {
  const { list, serviceOf } = useConnections()
  const shown = list?.filter(({ connector }) => {
    const service = serviceOf(connector)
    return !only || (service && only(service))
  })
  if (!shown?.length) return null
  return (
    <Group title={t('Connected')}>
      {shown.map((connection) => {
        const { text, isBroken } = stateOf(connection)
        const gets = wishes.filter(([id]) => connection.sends[id]).map(([, name]) => t(name))
        return (
          <Line
            key={connection.id}
            title={connection.name}
            about={isBroken ? text : gets.join(', ') || text}
            arrow
            onTap={() => open(connection.connector, connection.id)}
          />
        )
      })}
    </Group>
  )
}

export function Services({ only }: { only?: (service: Service) => boolean }) {
  const [query, setQuery] = useState('')
  const groups = useServices(query)
    .map((group) => ({ ...group, services: only ? group.services.filter(only) : group.services }))
    .filter(({ services }) => services.length > 0)
  return (
    <>
      <Group
        title={only ? t('Send messages to') : t('Connect a service')}
        about={
          only
            ? t('Alerts, summaries and news also arrive in these services.')
            : t(
                'Send an article there from its menu, or let your bookmarks, summaries and alerts go there on their own.',
              )
        }
      >
        {only ? null : (
          <view className="py-2">
            <Field value={query} onChange={setQuery} placeholder={t('Find a service')} />
          </view>
        )}
        {groups.length === 0 ? (
          <text className="text-base text-muted leading-snug">
            {t(
              'Not here yet. A webhook, Apprise or IFTTT can pass things on to almost any service.',
            )}
          </text>
        ) : null}
      </Group>
      {groups.map(({ id, name, services }) => (
        <view key={id} className="flex flex-col px-5 pt-4">
          <text className="mb-2 text-muted text-sm">{t(name)}</text>
          <view className="flex flex-row flex-wrap gap-2">
            {services.map((service) => (
              <Button key={service.id} small onTap={() => open(service.id)}>
                {service.name}
              </Button>
            ))}
          </view>
        </view>
      ))}
    </>
  )
}

/** The page of one service: to connect it, or to change or end a connection. */
export function ConnectService({
  service: id,
  connection,
}: {
  service: string
  connection?: string
}) {
  const { list, serviceOf } = useConnections()
  const service = serviceOf(id)
  const existing = list?.find((entry) => entry.id === connection)
  return (
    <Page title={existing?.name ?? service?.name ?? ''}>
      {service && (existing || !connection) ? (
        <Form service={service} connection={existing} />
      ) : (
        <Loading />
      )}
    </Page>
  )
}

function Form({ service, connection }: { service: Service; connection?: Connection }) {
  const form = useConnectionForm(service, connection)
  const { test, retry, toggle, remove } = useConnections()
  const state = connection && stateOf(connection)
  const { link } = service
  const wish = (id: keyof Sends, on: boolean) => {
    form.wish(id, on)
    if (connection) void toggle(connection, id, on)
  }
  return (
    <view className="flex flex-col gap-5 px-5 pt-5">
      <text className="text-base text-ink leading-snug">{service.help}</text>
      {link ? (
        <view className="flex flex-row">
          <Button icon={ExternalLink} small onTap={() => openLink(link)}>
            {t('Open {site}', { site: hostOf(link) })}
          </Button>
        </view>
      ) : null}
      {state && connection ? (
        <view className="flex flex-col gap-3">
          <text
            className={`text-base leading-snug ${state.isBroken ? 'text-alert' : 'text-muted'}`}
          >
            {state.text}
          </text>
          {state.hasLeft ? (
            <Button onTap={() => void retry(connection)}>{t('Send again')}</Button>
          ) : null}
        </view>
      ) : null}
      {service.fields.map(({ id, label, placeholder, secret, isPrivate, optional, isLong }) => (
        <Field
          key={id}
          label={optional ? t('{label} (optional)', { label }) : label}
          type={secret ? 'password' : 'text'}
          lines={isLong ? 6 : undefined}
          placeholder={
            (secret || isPrivate) && connection?.stored.includes(id)
              ? t('Saved. Type to replace it.')
              : placeholder
          }
          value={form.values[id] ?? ''}
          onChange={(value) => form.change(id, value)}
        />
      ))}
      <view className="flex flex-col">
        <text className="font-strong text-ink text-sm">{t('Goes there on its own')}</text>
        {wishesOf(service).map(([id, name]) => (
          <Toggle
            key={id}
            title={t(name)}
            on={Boolean(form.sends[id])}
            onChange={(on) => wish(id, on)}
          />
        ))}
      </view>
      <Field label={t('Name')} value={form.name} onChange={form.setName} />
      <Button
        look="solid"
        busy={form.busy}
        disabled={!form.isComplete}
        onTap={async () => {
          if (await form.save()) goBack()
        }}
      >
        {service.sendsTest ? t('Save and send a test') : t('Save and check')}
      </Button>
      {connection ? (
        <>
          <Button onTap={() => void test(connection)}>
            {service.sendsTest ? t('Send a test') : t('Check the key')}
          </Button>
          <Button
            look="danger"
            icon={Trash2}
            onTap={() =>
              ask(
                t('Disconnect {name}?', { name: connection.name }),
                t('Flugpost forgets the key. What was sent stays there.'),
                {
                  label: t('Disconnect'),
                  danger: true,
                  run: () => void remove(connection).then(() => goBack()),
                },
              )
            }
          >
            {t('Disconnect')}
          </Button>
        </>
      ) : null}
    </view>
  )
}

function OwnLinks() {
  const { settings, set } = useSettings()
  const [name, setName] = useState('')
  const [url, setUrl] = useState('')
  if (!settings) return null
  const { shareLinks } = settings
  const add = async () => {
    if (!(await set({ shareLinks: [...shareLinks, { name, url }] }))) return
    setName('')
    setUrl('')
  }
  return (
    <Group
      title={t('Links in the menu of an article')}
      about={t(
        'For services that take an address, such as your own bookmark manager. Flugpost fills in {url}, {title} and {text}.',
        { url: '{url}', title: '{title}', text: '{text}' },
      )}
    >
      {shareLinks.map((link) => (
        <view key={link.name + link.url} className="flex flex-row items-center">
          <view className="min-w-0 flex-1">
            <Line title={link.name} about={link.url} />
          </view>
          <IconButton
            icon={Trash2}
            color="muted"
            label={t('Remove {name}', { name: link.name })}
            onTap={() => void set({ shareLinks: shareLinks.filter((entry) => entry !== link) })}
          />
        </view>
      ))}
      <view className="flex flex-col gap-3 pt-3">
        <Field label={t('Name')} value={name} onChange={setName} />
        <Field
          label={t('Address')}
          placeholder="https://links.example.org/add?url={url}"
          value={url}
          onChange={setUrl}
        />
        <Button disabled={!name.trim() || !url.trim()} onTap={() => void add()}>
          {t('Add')}
        </Button>
      </view>
    </Group>
  )
}
