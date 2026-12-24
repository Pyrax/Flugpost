import type { Output, Sends } from '@flugpost/core'
import { useMemo, useState } from 'react'
import { messageOf, useClient, useData, useRun } from './data.ts'
import { useKept, useProblem } from './drafts.ts'
import { play } from './feedback.ts'
import { plural, shortTime, t } from './language.ts'
import { toast } from './toast.ts'

type Catalog = Output<'connections.catalog'>
export type Service = Catalog['connectors'][number]
export type Connection = Output<'connections.list'>[number]

/** What a service can get on its own, in the words of the settings. */
export const wishes: [id: keyof Sends, label: string][] = [
  ['bookmarks', 'Bookmarks and notes'],
  ['summaries', 'Summaries'],
  ['alerts', 'Alerts'],
  ['news', 'New articles, as one message'],
]

export function useConnections() {
  const run = useRun()
  const { data: list } = useData('connections.list')
  const { data: catalog } = useData('connections.catalog')
  return {
    list,
    services: catalog?.connectors,
    serviceOf: (id: string) => catalog?.connectors.find((service) => service.id === id),
    async test({ id, name }: Connection) {
      const result = await run('connections.test', { id }, t('Trying {name}', { name }))
      if (result) toast(tested(result, name))
    },
    async retry({ id, name }: Connection) {
      const result = await run('connections.retry', { id }, t('Sending to {name}', { name }))
      if (result && !result.error) toast(t('{name} got everything.', { name }))
    },
    toggle: ({ id }: Connection, wish: keyof Sends, on: boolean) =>
      run('connections.change', { id, sends: { [wish]: on } }),
    remove: ({ id }: Connection) => run('connections.remove', { id }),
  }
}

/** Connections that get the message about new articles, whatever the notifications of this device do. */
export function useNewsTakers(): string | undefined {
  const { data } = useData('connections.list')
  const names = data?.filter(({ sends }) => sends.news).map(({ name }) => name) ?? []
  return names.length > 0
    ? t('This message also goes to: {names}', { names: names.join(', ') })
    : undefined
}

const tested = ({ isSent }: { isSent: boolean }, name: string) =>
  isSent ? t('Sent. Look for it in {name}.', { name }) : t('{name} works.', { name })

/** The choices that make sense for a service. */
export const wishesOf = ({ takes }: Service) => wishes.filter(([id]) => takes.includes(id))

/** The services that match what someone types, in their groups. `only` leaves out others from the start. */
export function useServices(query: string, only?: (service: Service) => boolean) {
  const { data } = useData('connections.catalog')
  return useMemo(() => {
    const words = query.trim().toLowerCase()
    // The help names more services that work through a connector, such as Zapier or Kindle.
    const found = (data?.connectors ?? []).filter(
      (service) =>
        (!only || only(service)) &&
        `${service.name} ${service.id} ${service.help}`.toLowerCase().includes(words),
    )
    return Object.entries(data?.groups ?? {})
      .map(([id, name]) => ({
        id,
        name,
        services: found
          .filter(({ group }) => group === id)
          .sort((a, b) => a.name.localeCompare(b.name)),
      }))
      .filter(({ services }) => services.length > 0)
  }, [data, query, only])
}

/** Email needs a mail server. Only those who run the server can change that, so only they read about it. */
export function useMailHint(): string | undefined {
  const { data } = useData('connections.catalog')
  const { data: me } = useData('accounts.me')
  if (!data || me?.host !== 'server' || me.role === 'member') return undefined
  if (data.connectors.some(({ id }) => id === 'email')) return undefined
  return t(
    'Email is missing here because this server has no mail server yet. Set SMTP_URL and MAIL_FROM to add it.',
  )
}

/** Tells in one line how a connection is doing. */
export function stateOf({ sentAt, error, reason, waiting, lost }: Connection): {
  text: string
  isBroken: boolean
  /** Something is left that can be sent again. */
  hasLeft: boolean
} {
  const isBroken = Boolean(error) || lost > 0
  const used = sentAt ? t('Last used: {time}', { time: shortTime(sentAt) }) : t('Nothing sent yet')
  const text = [
    error,
    waiting > 0 &&
      plural(
        waiting,
        '{n} thing is waiting and is tried again on its own.',
        '{n} things are waiting and are tried again on their own.',
      ),
    lost > 0 && plural(lost, '{n} thing did not arrive.', '{n} things did not arrive.'),
    !error && waiting + lost > 0 && reason,
  ]
    .filter(Boolean)
    .join(' ')
  return { text: text || used, isBroken, hasLeft: waiting + lost > 0 }
}

/** Everything one enters to connect a service or to change it later. */
export function useConnectionForm(service: Service, connection?: Connection) {
  const client = useClient()
  const [busy, setBusy] = useState(false)
  const [problem, setProblem] = useProblem()
  const draft = connection ? undefined : `service ${service.id}`
  const { value, change, forget } = useKept(draft, () => ({
    name: connection?.name ?? service.name,
    values: Object.fromEntries(
      service.fields.map(({ id, value }) => [id, connection?.values[id] ?? value ?? '']),
    ),
    sends: connection?.sends ?? (service.suggests as Partial<Sends>),
  }))
  const { name, values, sends } = value
  return {
    ...{ name, values, sends, busy, problem },
    setName: (name: string) => change({ name }),
    change: (id: string, value: string) =>
      change((now) => ({ values: { ...now.values, [id]: value } })),
    wish: (id: keyof Sends, on: boolean) =>
      change((now) => ({ sends: { ...now.sends, [id]: on } })),
    isComplete: service.fields.every(
      ({ id, optional, secret, isPrivate }) =>
        optional || Boolean(values[id]?.trim()) || Boolean((secret || isPrivate) && connection),
    ),
    async save(): Promise<boolean> {
      setBusy(true)
      setProblem('')
      const known = name.trim() || service.name
      try {
        const result = await client.call('connections.save', {
          id: connection?.id,
          connector: service.id,
          name: known,
          values,
          sends,
        })
        forget()
        play('done')
        toast(result.isSent ? tested(result, known) : t('{name} is ready.', { name: known }))
        return true
      } catch (error) {
        play('error')
        setProblem(messageOf(error))
        return false
      } finally {
        setBusy(false)
      }
    },
  }
}
