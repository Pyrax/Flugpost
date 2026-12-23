import { z } from 'zod'
import { type Connection, readConnections, writeConnections } from '../connectors/connections.ts'
import { connectorOf, connectors } from '../connectors/index.ts'
import { type Connector, groups, type Item, type Values } from '../connectors/types.ts'
import { type Context, command, UserError } from '../context.ts'
import { sendNow, stateOf } from '../deliver.ts'
import { newId } from '../id.ts'
import { articleItem, summaryItem } from '../saving.ts'

const sends = z.object({
  bookmarks: z.boolean().default(false).describe('Every article you bookmark or write a note on'),
  summaries: z.boolean().default(false).describe('Every written summary'),
  alerts: z.boolean().default(false).describe('Every alert'),
  news: z.boolean().default(false).describe('The message about new articles'),
})

const available = (context: Context) =>
  connectors.filter((connector) => connector.isAvailable?.(context) ?? true)

async function find(context: Context, id: string): Promise<Connection> {
  const connection = (await readConnections(context)).find((entry) => entry.id === id)
  if (!connection) throw new UserError('This connection no longer exists.', 404)
  return connection
}

/** Checks the fields and completes them. Secrets that were left empty keep their old value. */
async function complete(
  context: Context,
  connector: Connector,
  entered: Values,
  old: Values = {},
): Promise<Values> {
  const values: Values = {}
  for (const { id, label, optional, secret } of connector.fields) {
    const value = entered[id]?.trim() || (secret ? old[id] : '') || ''
    if (!value && !optional) throw new UserError(`${label} is missing.`)
    if (id === 'url' && value && !/^(https?:\/\/)?[^\s/]+/i.test(value))
      throw new UserError(`${label} does not look right.`)
    values[id] = value
  }
  return connector.prepare ? connector.prepare(context, values) : values
}

const example = (context: Context): Item => ({
  id: `test-${newId(context.now())}`,
  kind: 'alert',
  title: 'Flugpost is connected',
  url: 'https://github.com/Pyrax/Flugpost',
  text: 'This is a test. From now on, things from Flugpost arrive here.',
  markdown: 'This is a test. From now on, things from Flugpost arrive here.',
  tags: ['flugpost'],
  outlet: 'Flugpost',
  publishedAt: context.now(),
  file: {
    path: 'Flugpost is connected.md',
    content: '# Flugpost is connected\n\nThis is a test. You can delete this file.\n',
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
            field.secret ? [] : [[field.id, values[field.id] ?? '']],
          ) ?? [],
        ),
        ...(await stateOf(context, id)),
      })),
    )
  },
})

const catalog = command({
  summary: 'List the services that can be connected, with what each one needs',
  effect: 'read',
  input: z.object({}),
  run: async (context) => ({
    groups,
    connectors: available(context).map(
      ({ send: _, prepare: __, isAvailable: ___, ...connector }) => connector,
    ),
  }),
})

const connect = command({
  summary: 'Connect a service, or change a connection. Sends a test first.',
  effect: 'write',
  access: 'person',
  input: z.object({
    id: z.string().optional().describe('Leave out for a new connection'),
    connector: z.string(),
    name: z.string().trim().max(60).optional(),
    values: z.record(z.string(), z.string().max(2000)),
    sends: sends.partial().optional(),
    test: z.boolean().default(true).describe('Send a test before saving'),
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
      sends: sends.parse({ ...(old?.sends ?? connector.suggests), ...wishes }),
      createdAt: old?.createdAt ?? context.now(),
    }
    if (test) await sendNow(context, connection, example(context), connector)
    await writeConnections(
      context,
      old ? all.map((entry) => (entry === old ? connection : entry)) : [...all, connection],
    )
    return { id: connection.id }
  },
})

const change = command({
  summary: 'Choose what a connected service receives on its own, or rename it',
  effect: 'write',
  access: 'person',
  input: z.object({
    id: z.string(),
    name: z.string().trim().min(1, 'Enter a name.').max(60).optional(),
    sends: sends.partial().optional(),
  }),
  async run(context, { id, name, sends: wishes }) {
    const connection = await find(context, id)
    const next = {
      ...connection,
      name: name ?? connection.name,
      sends: { ...connection.sends, ...wishes },
      // What was saved while this was off is not sent afterwards.
      createdAt: wishes ? context.now() : connection.createdAt,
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

const test = command({
  summary: 'Send a test to a connected service',
  effect: 'write',
  access: 'person',
  input: z.object({ id: z.string() }),
  async run(context, { id }) {
    await sendNow(context, await find(context, id), example(context))
    context.changed('connections')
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
  'connections.send': send,
}
