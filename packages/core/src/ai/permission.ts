import { isKept } from '../aside.ts'
import type { Feed } from '../commands/feeds.ts'
import { type Folder, isSameName } from '../commands/folders.ts'
import type { Rule } from '../commands/personal.ts'
import { readConnections } from '../connectors/connections.ts'
import { type Command, type Context, UserError } from '../context.ts'
import { first } from '../db.ts'
import { catalog } from '../feed/catalog.ts'
import { completeUrl } from '../feed/discover.ts'
import { hostOf } from '../feed/parse.ts'
import { fieldsOf, isRecord } from '../fields.ts'
import { assertAllOpen } from '../mail/privacy.ts'
import { isReachable } from '../readers.ts'
import { readSettings, type Settings } from '../settings.ts'
import { inParts } from './reading.ts'

export type Registry = Record<string, Command>
type Feeds = { feeds: Feed[]; aside: Feed[]; folders: Folder[] }

/** A command the assistant wants to run but may not without a yes. */
export interface Pending {
  callId: string
  name: string
  input: unknown
  summary: string
  /** What the ids in the input stand for: the names of feeds, articles and so on. */
  names?: Record<string, string>
  /** What the same fields hold now, as far as the command replaces something. */
  before?: unknown
  /** The folder it names does not exist yet, so it makes one. */
  isNewFolder?: boolean
}

/** Everything an AI may use. Keys, accounts and plugins always stay with the person. */
export const commandsForAi = (registry: Registry) =>
  Object.entries(registry).filter(([name, { access }]) => !access && !name.startsWith('chat.'))

/** The same for the assistant. A question cannot show a whole file, so it adds feeds by their addresses. */
export const chatCommands = (registry: Registry) =>
  commandsForAi(registry)
    .filter(([name]) => name !== 'feeds.import')
    .map(([name, command]): [string, Command] => [name, inParts(name, command)])

export const commandOf = (registry: Registry, name: string): Command | undefined =>
  new Map(chatCommands(registry)).get(name)

/** What Flugpost does by itself all day: it looks for news, loads the text of an article and syncs. */
const goesFreely = new Set(['feeds.refresh', 'articles.loadFull', 'sync.now'])

/**
 * True for everything that changes what a person has, sees or set up, so that an AI needs their yes for it. A new
 * command that writes is among them until someone decides otherwise. The export changes nothing, but carries data out.
 */
export const isChange = (name: string, { effect }: Command): boolean =>
  (effect !== 'read' && !goesFreely.has(name)) || name === 'feeds.export'

/** An article could talk the assistant into things. So it also needs a yes for an address that nobody typed. */
export function needsYes(name: string, command: Command, input: unknown, typed: string): boolean {
  const { opens } = command
  return (
    isChange(name, command) || (Boolean(opens) && !isHarmless(fieldsOf(input)[opens ?? ''], typed))
  )
}

/** Plain words and what the person typed lead nowhere else than expected. */
const isHarmless = (value: unknown, typed: string) =>
  typeof value === 'string' &&
  // Browsers read more signs than the dot as a dot, so what turns into an address counts as one.
  ((!/[.\u3002:/\\@%]/.test(value.normalize('NFKC')) && !completeUrl(value)) ||
    typed.toLowerCase().includes(value.toLowerCase()) ||
    isKnownAddress(value, typed))

/**
 * True for the catalog and for what the person typed, or the usual place of a feed on that website. Any other address
 * could carry private data away.
 */
function isKnownAddress(address: string, typed: string): boolean {
  const target = completeUrl(address)
  if (!target) return false
  if (catalog.some(({ url }) => url === target)) return true
  const { host, search, pathname } = new URL(target)
  const isUsual =
    !search &&
    /^\/(?:(?:blog|news|feeds?|rss)\/)?(?:feeds?|rss|atom|index)?(?:\.(?:xml|rss|json|atom))?\/?$/i.test(
      pathname,
    )
  return (typed.match(/[^\s<>"'()]+\.[^\s<>"'()]+/g) ?? []).some((word) => {
    const own = completeUrl(word.replace(/[.,;:!?]+$/, ''))
    return (
      own === target ||
      (isUsual && own && new URL(own).host.replace(/^www\./, '') === host.replace(/^www\./, ''))
    )
  })
}

/** The beginning of a description says what happens. The rest is for the model. */
export const inShort = (summary: string) => summary.replace(/[.:](\s.*)?$/s, '')

/** Reads a list only once, because several changes in one answer look at the same one. */
export function readOnce(context: Context, registry: Registry): Read {
  const known = new Map<string, Promise<unknown>>()
  return <T>(name: string) => {
    const result = known.get(name) ?? Promise.resolve(registry[name]?.run(context, {}))
    known.set(name, result)
    return result as Promise<T>
  }
}
type Read = <T>(name: string) => Promise<T>

/**
 * What is wrong with a command, for the model. It may not have a field that does not exist. Nobody should be asked for a
 * yes to something that then does nothing, so a change is looked at more closely: it may not have an id of nothing.
 */
export async function problemWith(
  context: Context,
  read: Read,
  name: string,
  command: Command,
  input: unknown,
): Promise<string | undefined> {
  const { success, data, error } = command.input.safeParse(input)
  if (!success) {
    const problems = error.issues.map(({ path, message }) => `${path.join('.')}: ${message}`)
    return `The input is not valid: ${problems.join('; ')}`
  }
  // Without a word about it, a list would show everything as if it had been searched.
  const [stray] = strayIn(input, data)
  if (stray) return `There is no field ${stray}. Look up which ones there are first.`
  if (isChange(name, command)) {
    const before = await stateOf(context, read, name, fieldsOf(input))
    const [unknown] = await unknownIn(context, name, input, before)
    if (unknown) return `None of the ${unknown.kind} has the id ${unknown.id}. Look it up first.`
    if (isSoAlready(name, pick(data, input), before))
      return 'This would change nothing. Either all of it is so already, or no field to change was sent.'
  }
  try {
    if (isChange(name, command)) await assertAllOpen(context, data)
    await command.check?.(context, data)
  } catch (error) {
    if (error instanceof UserError) return error.message
    throw error
  }
  return undefined
}

/** The same for a program that calls commands directly. It would tell the person that all of it is done. */
export async function assertWorks(
  context: Context,
  registry: Registry,
  name: string,
  command: Command,
  input: unknown,
): Promise<void> {
  const problem = await problemWith(context, readOnce(context, registry), name, command, input)
  if (problem) throw new UserError(problem)
}

/** Fields that a command leaves out without a word, because it does not know them. */
const strayIn = (sent: unknown, known: unknown, path = ''): string[] =>
  isRecord(sent) && isRecord(known)
    ? Object.entries(sent).flatMap(([field, value]) =>
        Object.hasOwn(known, field)
          ? strayIn(value, known[field], `${path}${field}.`)
          : [`${path}${field}`],
      )
    : []

function isSoAlready(name: string, input: unknown, before: unknown): boolean {
  if (name !== 'feeds.move')
    return isRecord(before) && JSON.stringify(pick(before, input)) === JSON.stringify(input)
  const { ids, folder } = input as { ids: string[]; folder: string }
  const places = before as Record<string, string>
  return ids.every((id) => isSameName(places[id] ?? '', folder))
}

interface Wanted {
  callId: string
  name: string
  input: unknown
}

/** Everything a person needs to see before they say yes to these commands. */
export async function questionsFor(
  context: Context,
  registry: Registry,
  read: Read,
  wanted: Wanted[],
): Promise<Pending[]> {
  // The names that folders get in the same answer. One that is put to use there is not new a second time.
  const named = wanted.flatMap(({ name, input }) =>
    name.startsWith('folders.') ? [`${fieldsOf(input).name}`] : [],
  )
  return Promise.all(
    wanted.map(async ({ callId, name, input }): Promise<Pending> => {
      const data = registry[name]?.input.parse(input)
      const before = await stateOf(context, read, name, fieldsOf(input))
      const pending: Pending = {
        callId,
        name,
        // What was sent, but the way it is used: without the spaces around it, for example.
        input: pick(data, input),
        summary: inShort(registry[name]?.summary ?? name),
      }
      if (before) pending.before = before
      // A command may have a usual folder, which was not sent then.
      const { folder } = fieldsOf(data)
      if (typeof folder === 'string' && folder) {
        const { folders } = await read<Feeds>('feeds.list')
        const known = [...folders.map(({ name }) => name), ...named]
        pending.isNewFolder = !known.some((one) => isSameName(one, folder))
        pending.input = { ...fieldsOf(pending.input), folder }
      }
      const things = await lookUp(context, [...idsIn(name, input), ...idsIn(name, before)])
      const siteOf = await sitesFor(read, things)
      pending.names = Object.fromEntries(
        things.map((thing) => [thing.id, asName(thing.name) + asName(siteOf(thing))]),
      )
      return pending
    }),
  )
}

/** Where a feed comes from, when it shares its name with another: its website, or its address on the same website. */
async function sitesFor(read: Read, things: Thing[]): Promise<(thing: Named) => string> {
  if (!things.some(({ kind }) => kind === 'feeds')) return () => ''
  const { feeds, aside } = await read<Feeds>('feeds.list')
  return ({ id, name }) => {
    const alike = [...feeds, ...aside].filter(({ title }) => isSameName(title, name))
    const url = alike.find((feed) => feed.id === id)?.url ?? ''
    const site = hostOf(url)
    // Emails have no website.
    if (alike.length < 2 || !site) return ''
    const isOnlyOne = alike.filter((feed) => hostOf(feed.url) === site).length === 1
    return ` (${isOnlyOne ? site : url.replace(/^https?:\/\//, '')})`
  }
}

/** Signs that turn the direction of text could make a question say something else. No name needs hundreds of letters. */
const asName = (text: string) => text.replace(/[\u202a-\u202e\u2066-\u2069]/g, '').slice(0, 200)

/** What is there now in the fields that a command replaces, so that the question can say from what to what. */
async function stateOf(
  { db, userId }: Context,
  read: Read,
  name: string,
  input: Record<string, unknown>,
): Promise<unknown> {
  const pickFrom = (list: { id: string }[], like = input) => {
    const found = list.find(({ id }) => id === input.id)
    return found && pick(found, like)
  }
  switch (name) {
    case 'settings.update': {
      const here = await read<Settings>('settings.get')
      // A device that gives up its own look changes the one that all share, and not the one on its screen.
      const shared = input.ownLook === false && (await readSettings(db, userId))
      return pick(shared ? { ...shared, ownLook: here.ownLook } : here, input)
    }
    case 'folders.update':
      return pickFrom((await read<Feeds>('feeds.list')).folders)
    case 'rules.save':
      // Its feeds and folders together say where it looks, also when only one of them changes.
      return pickFrom(await read<Rule[]>('rules.list'), {
        ...input,
        kind: '',
        ...(input.spec ? { spec: { ...fieldsOf(input.spec), feeds: [], folders: [] } } : {}),
      })
    case 'rules.remove':
      // Whether it is an alert or a filter.
      return pickFrom(await read<Rule[]>('rules.list'), { kind: '' })
    case 'articles.note': {
      const mark = await first<{ note: string | null }>(
        db,
        'SELECT note FROM marks WHERE user_id = ? AND article_id = ?',
        [userId, `${input.id}`],
      )
      return mark?.note ? { id: input.id, text: mark.note } : undefined
    }
    case 'feeds.update': {
      const { feeds, aside } = await read<Feeds>('feeds.list')
      return pickFrom([...feeds, ...aside])
    }
    case 'feeds.move': {
      // Whoever moves a feed also takes it out of the folder where it is.
      const { feeds, aside, folders } = await read<Feeds>('feeds.list')
      const ids = new Set(Array.isArray(input.ids) ? input.ids : [])
      const names = new Map(folders.map(({ id, name }) => [id, name]))
      const places = [...feeds, ...aside]
        .filter(({ id }) => ids.has(id))
        .map(({ id, folderId }) => [id, folderId && names.get(folderId)])
      return Object.fromEntries(places.filter(([, folder]) => folder))
    }
    default:
      return undefined
  }
}

/** The same fields as in another value. */
const pick = (value: unknown, like: unknown): unknown =>
  isRecord(like)
    ? Object.fromEntries(
        Object.entries(like).map(([field, inner]) => [field, pick(fieldsOf(value)[field], inner)]),
      )
    : (value ?? null)

/** What an id belongs to. A plain "id" is that of the things the command is about. */
const kinds: Record<string, string> = {
  feedId: 'feeds',
  feeds: 'feeds',
  folderId: 'folders',
  folders: 'folders',
  articleId: 'articles',
  summaryId: 'summaries',
}

interface Thing {
  kind: string
  id: string
}
type Named = Thing & { name: string; isGone?: number }

/** Every id in the fields of a command, also those of the feeds and folders that a rule is about. */
function idsIn(name: string, value: unknown, field = ''): Thing[] {
  if (typeof value === 'string') {
    const kind = /^ids?$/.test(field) ? name.split('.')[0] : kinds[field]
    return value && kind ? [{ kind, id: value }] : []
  }
  if (Array.isArray(value)) return value.flatMap((one) => idsIn(name, one, field))
  return Object.entries(fieldsOf(value)).flatMap(([inner, one]) => idsIn(name, one, inner))
}

const keyOf = ({ kind, id }: Thing) => `${kind} ${id}`

/** The ids of nothing, or of another kind of thing than the command is about. */
async function unknownIn(
  context: Context,
  name: string,
  input: unknown,
  before: unknown,
): Promise<Thing[]> {
  const wanted = idsIn(name, input)
  const found = await lookUp(context, wanted)
  const known = new Set([
    // What was unsubscribed or deleted can come back.
    ...found.filter(({ isGone }) => !isGone || name.endsWith('.restore')).map(keyOf),
    // A rule may go on naming a feed or folder that is gone.
    ...idsIn(name, before).map(keyOf),
  ])
  return wanted.filter((thing) => !known.has(keyOf(thing)))
}

/** Someone who is asked for a yes should read a name, not an id. */
async function lookUp(context: Context, things: Thing[]): Promise<Named[]> {
  if (things.length === 0) return []
  const { db, userId } = context
  const wanted = 'IN (SELECT value FROM json_each(?))'
  const list = JSON.stringify(things.map(({ id }) => id))
  const [found, connections] = await Promise.all([
    db.all<Named>(
      `SELECT 'feeds' AS kind, f.id, coalesce(s.title, f.title) AS name, iif(${isKept('s')}, 0, 1) AS isGone
          FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ? AND s.feed_id ${wanted}
        UNION ALL SELECT 'folders', id, name, deleted FROM folders WHERE user_id = ? AND id ${wanted}
        UNION ALL SELECT 'rules', id, name, deleted FROM rules WHERE user_id = ? AND id ${wanted}
        UNION ALL SELECT 'summaries', id, title, deleted FROM summaries WHERE user_id = ? AND id ${wanted}
        UNION ALL SELECT 'articles', a.id, coalesce(t.title, a.title), 0 FROM articles a
          LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id AND t.hidden = 0
          WHERE a.id ${wanted} AND ${isReachable}`,
      [...Array(5).fill([userId, list]).flat(), userId, userId],
    ),
    readConnections(context),
  ])
  const keys = new Set(things.map(keyOf))
  return [
    ...connections.map(({ id, name }) => ({ kind: 'connections', id, name })),
    ...found,
  ].filter((one) => keys.has(keyOf(one)))
}
