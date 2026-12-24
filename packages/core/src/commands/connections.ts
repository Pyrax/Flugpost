import { z } from 'zod'
import { complete as completeAddress } from '../address.ts'
import { type Connection, readConnections, writeConnections } from '../connectors/connections.ts'
import { connectorOf, connectors } from '../connectors/index.ts'
import type { Field } from '../connectors/types.ts'
import {
  type Connector,
  groups,
  type Item,
  type Sends,
  takesLateNotes,
  takesOf,
  type Values,
} from '../connectors/types.ts'
import { type Context, command, UserError } from '../context.ts'
import { sendAgain, sendNow, stateOf } from '../deliver.ts'
import { newId } from '../id.ts'
import { articleItem, summaryItem } from '../saving.ts'

const wish = (text: string) => z.boolean().optional().describe(text)
/** What was not named stays as it was. */
const sends = z.object({
  bookmarks: wish('Every article you bookmark or write a note on'),
  summaries: wish('Every written summary'),
  alerts: wish('Every alert'),
  news: wish('The message about new articles'),
})

const available = (context: Context) =>
  connectors.filter((connector) => connector.isAvailable?.(context) ?? true)

async function find(context: Context, id: string): Promise<Connection> {
  const connection = (await readConnections(context)).find((entry) => entry.id === id)
  if (!connection) throw new UserError('This connection no longer exists.', 404)
  return connection
}

/** Something a connector cannot use must not look as if it were on. */
const onlyTaken = (connector: Connector, wishes: Partial<Sends>): Sends => {
  const taken = takesOf(connector)
  const has = (what: keyof Sends) => taken.includes(what) && Boolean(wishes[what])
  return {
    bookmarks: has('bookmarks'),
    summaries: has('summaries'),
    alerts: has('alerts'),
    news: has('news'),
  }
}

/** Checks the fields and completes them. Secrets that were left empty keep their old value. */
async function complete(
  context: Context,
  connector: Connector,
  entered: Values,
  old: Values = {},
): Promise<Values> {
  const values: Values = {}
  for (const { id, label, optional, secret, isPrivate } of connector.fields) {
    const value = entered[id]?.trim() || (secret || isPrivate ? old[id] : '') || ''
    if (!value && !optional) throw new UserError(`${label} is missing.`)
    values[id] = id === 'url' && value ? completeAddress(value) : value
    if (id === 'url' && value && !isAddress(value))
      throw new UserError(`${label}: “${value}” is not a web address.`)
  }
  return connector.prepare ? connector.prepare(context, values) : values
}

const isAddress = (text: string) => {
  if (/^(?!https?:)\w+:\/\//i.test(text)) return false
  try {
    return Boolean(new URL(completeAddress(text)).hostname)
  } catch {
    return false
  }
}

/** Finds out whether a connection works, with a test message wherever only its owner sees it. */
async function tryOut(context: Context, connection: Connection): Promise<{ isSent: boolean }> {
  const check = connectorOf(connection.connector)?.check
  if (check) await check(context, connection.values)
  else await sendNow(context, connection, example(context))
  return { isSent: !check }
}

const example = (context: Context, id = `test-${newId(context.now())}`): Item => ({
  id,
  kind: 'alert',
  title: 'Flugpost is connected',
  url: 'https://github.com/Pyrax/Flugpost',
  text: 'This is a test. From now on, things from Flugpost arrive here.',
  markdown: 'This is a test. From now on, things from Flugpost arrive here.',
  tags: ['flugpost'],
  // Services such as Zapier learn from the first message which fields there are.
  note: 'This is the place of your own note.',
  outlet: 'Flugpost',
  author: 'Flugpost',
  image: 'https://raw.githubusercontent.com/Pyrax/Flugpost/main/apps/web/public/icon-512.png',
  publishedAt: context.now(),
  file: {
    path: 'Flugpost is connected.md',
    otherPath: `Flugpost is connected (${id.slice(-4)}).md`,
    content: '# Flugpost is connected\n\nThis is a test. You can delete this file.\n',
    // The log must not know it yet, or a second test would write nothing.
    source: { kind: 'article', id },
  },
})

const list = command({
  summary: 'List the connected services that receive articles, summaries and alerts',
  effect: 'read',
  input: z.object({}),
  async run(context) {
    return Promise.all(
      (await readConnections(context)).map(async ({ id, name, connector, sends, values }) => ({
        id,
        name,
        connector,
        sends,
        // Everything but secrets, so that it can be shown and changed.
        values: Object.fromEntries(
          connectorOf(connector)?.fields.flatMap((field) =>
            field.secret || field.isPrivate ? [] : [[field.id, values[field.id] ?? '']],
          ) ?? [],
        ),
        /** The secrets that are there, by the id of their field. */
        stored: Object.keys(values).filter((field) => values[field]),
        ...(await stateOf(context, id)),
      })),
    )
  },
})

const isHere = ({ value }: Field) => Boolean(value?.includes('//127.0.0.1'))
/** For a server, 127.0.0.1 is the server itself, so there it is no help as an answer. */
const elsewhere = (field: Field): Field =>
  isHere(field)
    ? { ...field, value: undefined, placeholder: field.value?.replace('127.0.0.1', '192.168.1.20') }
    : field

const catalog = command({
  summary: 'List the services that can be connected, with what each one needs',
  effect: 'read',
  input: z.object({}),
  run: async (context) => ({
    groups,
    connectors: available(context).map(
      ({ send: _, prepare: __, isAvailable: ___, check, ...connector }) => ({
        ...connector,
        fields: context.host.kind === 'server' ? connector.fields.map(elsewhere) : connector.fields,
        /** The program runs on the computer of the person, which a server may not reach. */
        isNearby: context.host.kind === 'server' && connector.fields.some(isHere),
        takes: takesOf(connector),
        lateNotes: takesLateNotes(connector),
        /** False where a test would be seen by others, so only the key is checked. */
        sendsTest: !check,
      }),
    ),
  }),
})

/** What a connection gets from now on. What was saved while a choice was off is not sent afterwards. */
function wishing(
  { now }: Context,
  connector: Connector,
  old: Connection | undefined,
  wishes?: Partial<Sends>,
): Pick<Connection, 'sends' | 'since'> {
  const next = onlyTaken(connector, {
    ...(old?.sends ?? (wishes ? {} : connector.suggests)),
    ...wishes,
  })
  const since = { ...old?.since }
  for (const what of takesOf(connector))
    if (next[what] && old && !old.sends[what]) since[what] = now()
  return { sends: next, since }
}

const connect = command({
  summary: 'Connect a service, or change a connection. Finds out first whether it works.',
  effect: 'write',
  access: 'person',
  input: z.object({
    id: z.string().optional().describe('Leave out for a new connection'),
    connector: z.string(),
    name: z.string().trim().max(60).optional(),
    values: z.record(z.string(), z.string().max(2000)),
    sends: sends.optional(),
    test: z.boolean().default(true).describe('Find out whether it works before saving'),
  }),
  async run(context, { id, connector: kind, name, values, sends: wishes, test }) {
    const connector = available(context).find((entry) => entry.id === kind)
    if (!connector) throw new UserError('This service is not available here.')
    const all = await readConnections(context)
    const old = all.find((entry) => entry.id === id)
    const connection: Connection = {
      id: old?.id ?? newId(context.now()),
      connector: kind,
      name: name || old?.name || connector.name,
      values: await complete(context, connector, values, old?.values),
      ...wishing(context, connector, old, wishes),
      createdAt: old?.createdAt ?? context.now(),
    }
    const isSame = JSON.stringify(connection.values) === JSON.stringify(old?.values)
    const result = test && !isSame ? await tryOut(context, connection) : { isSent: false }
    await writeConnections(
      context,
      old ? all.map((entry) => (entry === old ? connection : entry)) : [...all, connection],
    )
    return { id: connection.id, ...result }
  },
})

const change = command({
  summary: 'Choose what a connected service receives on its own, or rename it',
  effect: 'write',
  access: 'person',
  input: z.object({
    id: z.string(),
    name: z.string().trim().min(1, 'Enter a name.').max(60).optional(),
    sends: sends.optional(),
  }),
  async run(context, { id, name, sends: wishes }) {
    const connection = await find(context, id)
    const connector = connectorOf(connection.connector)
    if (!connector) throw new UserError('This connection no longer works in this version.')
    const next = {
      ...connection,
      name: name ?? connection.name,
      ...wishing(context, connector, connection, wishes),
    }
    const all = await readConnections(context)
    await writeConnections(
      context,
      all.map((entry) => (entry.id === id ? next : entry)),
    )
  },
})

const remove = command({
  summary: 'Disconnect a service and forget its key',
  effect: 'danger',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const all = await readConnections(context)
    await writeConnections(
      context,
      all.filter((entry) => entry.id !== id),
    )
    await context.db.run('DELETE FROM deliveries WHERE user_id = ? AND target = ?', [
      context.userId,
      id,
    ])
  },
})

const retry = command({
  summary: 'Send everything again that did not arrive at a connected service',
  effect: 'write',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    await sendAgain(context, (await find(context, id)).id)
    return stateOf(context, id)
  },
})

const test = command({
  summary:
    'Find out whether a connected service still works, with a test message where only its owner sees it',
  effect: 'write',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    const result = await tryOut(context, await find(context, id))
    context.changed('connections')
    return result
  },
})

const send = command({
  summary: 'Send one article or summary to a connected service',
  effect: 'write',
  input: z.object({
    id: z.string().describe('The connection'),
    articleId: z.string().optional(),
    summaryId: z.string().optional(),
  }),
  async run(context, { id, articleId, summaryId }) {
    const connection = await find(context, id)
    const item = articleId
      ? await articleItem(context, articleId)
      : summaryId
        ? await summaryItem(context, summaryId)
        : undefined
    if (!item) throw new UserError('Name an article or a summary.')
    await sendNow(context, connection, item)
    context.changed('connections')
    return { name: connection.name }
  },
})

export const connectionCommands = {
  'connections.list': list,
  'connections.catalog': catalog,
  'connections.save': connect,
  'connections.change': change,
  'connections.remove': remove,
  'connections.test': test,
  'connections.retry': retry,
  'connections.send': send,
}
