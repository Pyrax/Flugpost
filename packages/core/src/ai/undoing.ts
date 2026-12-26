import { isKept } from '../aside.ts'
import { isSameName } from '../commands/folders.ts'
import type { Rule } from '../commands/personal.ts'
import { type Context, UserError } from '../context.ts'
import { first } from '../db.ts'
import { type Fields, fieldsOf, isRecord } from '../fields.ts'
import { lookKeyOf, lookParts, readSettings } from '../settings.ts'
import type { Registry } from './permission.ts'

/**
 * Takes back what the assistant changed, with the commands that the app has for it. For that, whatever a command is
 * about is read before and after it. What somebody has changed again since then stays as it is.
 */

type Kind = 'articles' | 'read' | 'feeds' | 'folders' | 'order' | 'rules' | 'settings'

/** Something that a command made, changed or removed. When it changed, only the fields that are different now. */
export interface Change {
  kind: Kind
  id: string
  /** Missing when the command made it. */
  before?: Fields
  /** Missing when the command removed it. */
  after?: Fields
}

/** How much of a change was taken back. */
export type Undone = 'all' | 'part'

/** What commands change. Those that are missing send or write something, or nothing here can bring back what was. */
const kindsOf: Record<string, Kind[]> = {
  'articles.mark': ['articles'],
  'articles.note': ['articles'],
  'articles.rewrite': ['articles'],
  'articles.showOriginal': ['articles'],
  'feeds.add': ['feeds', 'folders'],
  'feeds.move': ['feeds', 'folders'],
  'feeds.remove': ['feeds'],
  'feeds.restore': ['feeds'],
  'feeds.setAside': ['feeds'],
  'feeds.update': ['feeds'],
  'folders.add': ['folders'],
  'folders.remove': ['feeds', 'folders'],
  'folders.restore': ['feeds', 'folders'],
  'folders.sort': ['order'],
  'folders.update': ['folders'],
  'packages.follow': ['feeds', 'folders'],
  'rules.remove': ['rules'],
  'rules.save': ['rules'],
  'settings.update': ['settings'],
}

/** An AI takes a while for an article, and the person may bookmark it in the meantime. */
const fieldsIn: Record<string, string[]> = {
  'articles.mark': ['read', 'bookmarkedAt'],
  'articles.note': ['note'],
  'articles.rewrite': ['original'],
  'articles.showOriginal': ['original'],
}

/** Fields by the id of what has them. */
type Things = Map<string, Fields>

/** Those inside of others get names such as "ai.titles", so that each one can be compared. */
const flat = (value: unknown, path: string[] = []): Fields =>
  isRecord(value)
    ? Object.assign(
        {},
        ...Object.entries(value).map(([field, inner]) => flat(inner, [...path, field])),
      )
    : { [path.join('.')]: value }

function nested(fields: Fields): Fields {
  const result: Fields = {}
  for (const [path, value] of Object.entries(fields)) {
    const names = path.split('.')
    const last = names.pop() ?? ''
    let place = result
    for (const name of names) {
      place[name] ??= {}
      place = place[name] as Fields
    }
    place[last] = value
  }
  return result
}

const isSame = (one: unknown, other: unknown) =>
  JSON.stringify(one ?? null) === JSON.stringify(other ?? null)

const inFields = (rows: { id: string; options?: string }[]): Things =>
  new Map(
    rows.map(({ id, options, ...row }) => [
      id,
      flat(options ? { ...row, options: JSON.parse(options) } : row),
    ]),
  )

/**
 * The settings that all devices share have no id, and the look that only this device has is a thing of its own. What is
 * undone somewhere else, or after one of them took the place of the other, changes the right one that way.
 */
async function looks(context: Context, ids: unknown[]): Promise<Things> {
  const things: Things = new Map()
  for (const id of new Set([lookKeyOf(context), ...ids.map((id) => `${id ?? ''}`)])) {
    const { ownLook, ...settings } = await readSettings(context.db, context.userId, id)
    const parts = Object.entries(settings).filter(([part]) => !id || lookParts.includes(part))
    if (!id || ownLook) things.set(id, flat(Object.fromEntries(parts)))
  }
  return things
}

/** How all things of a kind are now. There are too many articles for that, so those are named. */
async function look(
  context: Context,
  registry: Registry,
  kind: Kind,
  ids: unknown[],
): Promise<Things> {
  const { db, userId } = context
  switch (kind) {
    case 'settings':
      return looks(context, ids)
    case 'rules': {
      const rules = (await registry['rules.list']?.run(context, {})) as Rule[]
      // A rule without a question has no field for it, and only an empty one takes it away.
      return inFields(
        rules.map(({ spec, ...rule }) => ({ ...rule, spec: { question: '', ...spec } })),
      )
    }
    case 'feeds':
      return inFields(
        await db.all(
          `SELECT feed_id AS id, deleted AS aside, ifnull(title, '') AS title, folder_id AS folderId, options
            FROM subscriptions WHERE user_id = ? AND ${isKept('subscriptions')}`,
          [userId],
        ),
      )
    case 'folders':
    case 'order': {
      const folders = await db.all<{ id: string; name: string; options: string }>(
        `SELECT id, name, options FROM folders WHERE user_id = ? AND deleted = 0
          ORDER BY position, name COLLATE NOCASE`,
        [userId],
      )
      if (kind === 'folders') return inFields(folders)
      return new Map([['', { ids: folders.map(({ id }) => id) }]])
    }
    default:
      return inFields(
        await db.all(
          // The times tell when somebody has marked an article again, or read it for the first time. An AI that has read
          // a title and left it as it is notes that without any text, and then the original is on the screen.
          `SELECT a.id, json_array(ifnull(m.read, 0), ifnull(m.updated_at, 0), m.opened_at) AS read,
            m.bookmarked_at AS bookmarkedAt, ifnull(m.note, '') AS note,
            iif(coalesce(t.title, t.excerpt, t.content) IS NULL, 1, t.hidden) AS original
            FROM json_each(?) j JOIN articles a ON a.id = j.value
            LEFT JOIN marks m ON m.user_id = ? AND m.article_id = a.id
            LEFT JOIN ai_texts t ON t.user_id = ? AND t.article_id = a.id`,
          [JSON.stringify(ids), userId, userId],
        ),
      )
  }
}

function differences(kind: Kind, old: Things, now: Things, only?: string[]): Change[] {
  return [...new Set([...old.keys(), ...now.keys()])].flatMap((id): Change[] => {
    const [before, after] = [old.get(id), now.get(id)]
    if (!before || !after) return [{ kind, id, before, after }]
    const fields = [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(
      (field) =>
        !isSame(before[field], after[field]) &&
        (only?.includes(field) ?? true) &&
        // Of an article that was read before, only the time is another one.
        (field !== 'read' || `${before.read}`[1] !== `${after.read}`[1]),
    )
    const pick = (from: Fields) =>
      Object.fromEntries(fields.map((field) => [field, from[field] ?? null]))
    return fields.length > 0 ? [{ kind, id, before: pick(before), after: pick(after) }] : []
  })
}

/** Called right before a command. The answer is called after it, with its result, and tells what has changed. */
export async function watch(
  context: Context,
  registry: Registry,
  name: string,
  input: unknown,
): Promise<(result: unknown) => Promise<Change[]>> {
  const { id, ids = [id], folder, undo } = fieldsOf(input)
  if (name === 'articles.markAllRead')
    return async (result) => {
      // One time undoes it, see there.
      const { at, ids } = result as { at: number; ids: string[] }
      const count = ids.length
      return count > 0 && !undo ? [{ kind: 'read', id: `${at}`, after: { count } }] : []
    }
  const kinds = kindsOf[name] ?? []
  const lookAtAll = () =>
    Promise.all(kinds.map((kind) => look(context, registry, kind, ids as unknown[])))
  const old = await lookAtAll()
  return async (result) => {
    const now = await lookAtAll()
    // Some ask websites, and what happens elsewhere in the meantime does not belong to them.
    const said = JSON.stringify([input, result])
    const [place] =
      [...(now[kinds.indexOf('folders')] ?? [])].find(
        ([, { name }]) => folder && isSameName(`${name}`, `${folder}`),
      ) ?? []
    return kinds
      .flatMap((kind, index) =>
        differences(kind, old[index] as Things, now[index] as Things, fieldsIn[name]),
      )
      .filter(
        ({ kind, id, before, after }) =>
          !id ||
          kind === 'settings' ||
          said.includes(JSON.stringify(id)) ||
          (place && !before && [id, after?.folderId].includes(place)),
      )
      .map((change) => {
        if (change.kind !== 'folders' || change.after) return change
        // Among them are feeds that were removed before. They go back into it too, for when they come back.
        return { ...change, before: { feeds: fieldsOf(result).feeds } }
      })
  }
}

type Step = [command: string, input: Fields, look?: string]

/** Brings back what was removed. */
function returning({ kind, id, before = {} }: Change): Step {
  if (kind === 'rules') return ['rules.save', { id, ...nested(before) }]
  if (kind === 'feeds') return [before.aside ? 'feeds.setAside' : 'feeds.restore', { id }]
  if (kind === 'settings') return ['settings.update', { ...before, ownLook: true }, id]
  return ['folders.restore', { id, feeds: before.feeds }]
}

/** Takes away what was made. */
const removing = ({ kind, id }: Change): Step =>
  kind === 'settings' ? ['settings.update', { ownLook: false }, id] : [`${kind}.remove`, { id }]

function moving(id: string, folderId: unknown, folders: Things): Step {
  const name = `${folders.get(`${folderId}`)?.name ?? ''}`
  const isOnlyOne =
    [...folders.values()].filter((folder) => isSameName(`${folder.name}`, name)).length < 2
  return isOnlyOne
    ? ['feeds.move', { ids: [id], folder: name }]
    : ['feeds.update', { id, folderId }]
}

/** Gives fields the values that they had. */
function changing({ kind, id }: Change, fields: Fields, folders: Things): Step[] {
  const { aside, folderId, read, bookmarkedAt, note, original, ...others } = fields
  const steps: (Step | false)[] = [
    read !== undefined && ['articles.mark', { ids: [id], read: markOf(read)[0] === 1 }],
    bookmarkedAt !== undefined && [
      'articles.mark',
      { ids: [id], bookmarked: bookmarkedAt !== null, bookmarkedAt: bookmarkedAt ?? undefined },
    ],
    note !== undefined && ['articles.note', { id, text: note }],
    original !== undefined && ['articles.showOriginal', { id, original: original === 1 }],
    aside !== undefined && [aside ? 'feeds.setAside' : 'feeds.restore', { id }],
    folderId !== undefined && moving(id, folderId, folders),
    Object.keys(others).length > 0 &&
      (kind === 'order'
        ? ['folders.sort', others]
        : kind === 'settings'
          ? ['settings.update', nested(others), id]
          : [kind === 'rules' ? 'rules.save' : `${kind}.update`, { id, ...nested(others) }]),
  ]
  return steps.filter((step) => step !== false)
}

/** Hundreds of articles or feeds that get the same need only one command. */
const joined = (steps: Step[]): Step[] =>
  [
    ...Map.groupBy(steps, ([name, { ids: _, ...rest }, look]) =>
      JSON.stringify([name, rest, look]),
    ).values(),
  ].map((some): Step => {
    const [[name, input, look]] = some as [Step]
    return [name, input.ids ? { ...input, ids: some.flatMap(([, { ids }]) => ids) } : input, look]
  })

/** Folders are there before the feeds that go back into them, and empty before they go themselves. */
const turnOf = ({ kind, before, after }: Change) =>
  kind !== 'folders' || (before && after) ? 1 : after ? 2 : 0

/**
 * How articles were marked before the steps that are undone already, by their ids. They have a new time since then, and
 * the step before those must not take that for a choice of the person: an article that was left out of "all read" would
 * end up as the only one that is read.
 */
export type Marked = Map<string, unknown>
const markOf = (read: unknown): number[] => JSON.parse(`${read}`)

/** Says how much of it is as it was before. Nothing, when all of it has changed again. */
export async function bringBack(
  context: Context,
  registry: Registry,
  changes: Change[],
  marked: Marked,
): Promise<Undone | undefined> {
  const run = async (...[name, input, look]: Step) =>
    registry[name]?.run(look === undefined ? context : { ...context, look }, input)
  let back = 0
  let left = 0
  const [only] = changes
  if (only?.kind === 'read') {
    const { ids } = (await run('articles.markAllRead', { undo: Number(only.id) })) as {
      ids: string[]
    }
    const others = [...marked].flatMap(([id, read]) => (`${markOf(read)[1]}` === only.id ? id : []))
    if (others.length > 0) await run('articles.mark', { ids: others, read: false })
    back = ids.length + others.length
    left = Number(only.after?.count) - back
  } else
    for (const turn of [0, 1, 2]) {
      const some = changes.filter((change) => turnOf(change) === turn)
      const counted = await inTurn(context, registry, some, marked)
      back += counted.back
      left += counted.left
      for (const step of joined(counted.steps))
        try {
          await run(...step)
        } catch (error) {
          // A browser that is signed out has no look any more. What all devices share goes back without it.
          if (!step[2] || !(error instanceof UserError) || back === 1) throw error
          back--
          left++
        }
      for (const step of await missing(context, registry, counted.returned)) await run(...step)
    }
  if (back === 0) return undefined
  return left > 0 ? 'part' : 'all'
}

/** A feed that was removed and then added again has lost its name and its folder. Most come back with all they had. */
async function missing(context: Context, registry: Registry, returned: Change[]): Promise<Step[]> {
  if (returned.length === 0) return []
  const feeds = await look(context, registry, 'feeds', [])
  const folders = await look(context, registry, 'folders', [])
  return returned.flatMap((change) => {
    const is = feeds.get(change.id)
    return changing(change, unchangedSince({ ...change, after: is }, is, folders).fields, folders)
  })
}

/** The fields that a command changed and nobody else after it, and how many are not among them. */
function unchangedSince(
  { before = {}, after = {} }: Change,
  is: Fields | undefined,
  folders: Things,
): { fields: Fields; left: number } {
  const all = Object.entries(before)
  // Somebody may have taken it back by hand.
  const others = all.filter(([field, value]) => !is || !isSame(is[field], value))
  const mine = others.filter(
    ([field, value]) =>
      is &&
      isSame(is[field], after[field]) &&
      // The folder where a feed was may be gone.
      (field !== 'folderId' || value === null || folders.has(`${value}`)),
  )
  return { fields: Object.fromEntries(mine), left: others.length - mine.length }
}

async function inTurn(context: Context, registry: Registry, some: Change[], marked: Marked) {
  const counted = { back: 0, left: 0, steps: [] as Step[], returned: [] as Change[] }
  if (some.length === 0) return counted
  const ids = some.map(({ id }) => id)
  const now = new Map<Kind, Things>()
  for (const kind of new Set<Kind>([...some.map(({ kind }) => kind), 'folders']))
    now.set(kind, await look(context, registry, kind, ids))
  const folders = now.get('folders') as Things
  for (const [id, read] of marked) Object.assign(now.get('articles')?.get(id) ?? {}, { read })
  for (const change of some) {
    const { kind, id, before, after } = change
    const is = now.get(kind)?.get(id)
    if (before && after) {
      const { fields, left } = unchangedSince(change, is, folders)
      counted.left += left
      counted.back += Object.keys(before).length - left
      counted.steps.push(...changing(change, fields, folders))
      if (fields.read) marked.set(id, fields.read)
      continue
    }
    if (is && (await isOther(context, change, is))) {
      counted.left++
      continue
    }
    // It is back or gone already, by hand.
    const isDone = before ? is : !is
    counted.back++
    if (isDone) continue
    counted.steps.push(before ? returning(change) : removing(change))
    if (before && kind === 'feeds') counted.returned.push(change)
  }
  return counted
}

/** Whether somebody has made something else of what the assistant made or removed. */
async function isOther(context: Context, { kind, id, before, after }: Change, is: Fields) {
  if (kind === 'settings') return !isSame(is, before ?? after)
  return !before && (!isSame(is, after) || Boolean(await hasFeeds(context, id)))
}

/** A folder that the assistant made may hold something else by now. */
const hasFeeds = ({ db, userId }: Context, folder: string) =>
  first(
    db,
    `SELECT 1 AS yes FROM subscriptions WHERE user_id = ? AND folder_id = ? AND ${isKept('subscriptions')}`,
    [userId, folder],
  )
