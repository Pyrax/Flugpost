import type { Db } from '../db.ts'
import { type RuleSpec, readSpec, ruleSpec } from '../rules.ts'
import type { Snapshot } from '../snapshot.ts'
import { isMail } from './privacy.ts'

/**
 * Alerts and filters can be limited to feeds of emails. Such a feed is only on the device that has its mailbox, so
 * nothing that names one leaves it: neither the id nor the name that a rule without words has from its feeds. A rule
 * that is also about something else goes without its emails, and any other one stays, as if it had been deleted.
 */
type Entry = Snapshot['rules'][number]

interface Row {
  id: string
  kind: Entry['kind']
  name: string
  spec: string
  enabled: number
  updated_at: number
  deleted: number
}

const hasPlaces = ({ feeds, folders }: RuleSpec) => feeds.length + folders.length > 0
const withoutMails = (spec: RuleSpec): RuleSpec => ({
  ...spec,
  feeds: spec.feeds.filter((id) => !isMail(id)),
})

const entryOf = (row: Row): Entry => ({
  id: row.id,
  kind: row.kind,
  name: row.name,
  spec: JSON.parse(row.spec),
  enabled: row.enabled === 1,
  updatedAt: row.updated_at,
  deleted: row.deleted === 1,
})

interface OwnRule {
  row: Row
  /** The feeds of emails that it names. */
  mails: string[]
  hasOthers: boolean
  sent: Entry
}

/** The rules about emails of a mailbox that is connected here. */
async function ownRules(db: Db, userId: string, rows: Row[]): Promise<Map<string, OwnRule>> {
  const own = new Map<string, OwnRule>()
  const specs = rows.flatMap((row) => {
    const spec = readSpec(row.spec)
    return spec?.feeds.some(isMail) ? [{ row, spec }] : []
  })
  if (specs.length === 0) return own
  const places = await db.all<{ id: string; name: string | null; title: string }>(
    `SELECT s.feed_id AS id, s.title AS name, f.title FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ?
      UNION ALL SELECT id, name, name FROM folders WHERE user_id = ? AND deleted = 0`,
    [userId, userId],
  )
  for (const { row, spec } of specs) {
    const mails = places.filter(({ id }) => isMail(id) && spec.feeds.includes(id))
    if (mails.length === 0) continue
    const rest = withoutMails(spec)
    const others = places.filter(({ id }) => rest.feeds.includes(id) || rest.folders.includes(id))
    // The name of a rule can be cut in the middle of the name of a feed.
    const isOfMail = (part: string) =>
      mails.some(({ name, title }) => [name, title].some((whole) => whole?.includes(part)))
    const usual =
      spec.terms.length > 0 ? spec.terms : others.map(({ name, title }) => name ?? title)
    const name =
      row.name
        .split(', ')
        .filter((part) => !isOfMail(part))
        .join(', ') || usual.slice(0, 3).join(', ').slice(0, 80)
    const hasOthers = hasPlaces(rest)
    own.set(row.id, {
      row,
      mails: mails.map(({ id }) => id),
      hasOthers,
      sent: {
        ...entryOf(row),
        ...(hasOthers && !row.deleted
          ? { name, spec: rest }
          : { name: '', spec: {}, enabled: false, deleted: true }),
        // Later than what an older version has sent of it.
        updatedAt: row.updated_at + 1,
      },
    })
  }
  return own
}

const readRules = (db: Db, userId: string) =>
  db.all<Row>('SELECT * FROM rules WHERE user_id = ?', [userId])

/** All rules as other devices may see them. */
export async function rulesToSend(db: Db, userId: string): Promise<Entry[]> {
  const rows = await readRules(db, userId)
  const own = await ownRules(db, userId, rows)
  return rows.flatMap((row) => own.get(row.id)?.sent ?? toOthers(entryOf(row)) ?? [])
}

/** Without the emails of another device, which come from a version that still sent them. */
function toOthers(entry: Entry): Entry | undefined {
  const { success, data: spec } = ruleSpec.safeParse(entry.spec)
  if (!success || !spec.feeds.some(isMail)) return entry
  const rest = withoutMails(spec)
  return hasPlaces(rest) ? { ...entry, spec: rest } : undefined
}

/** What other devices say about rules, without undoing what these say about emails here. */
export async function rulesToTake(
  db: Db,
  userId: string,
  rules: Entry[],
  restores: boolean,
): Promise<Entry[]> {
  if (rules.length === 0) return rules
  const own = await ownRules(db, userId, await readRules(db, userId))
  return rules.flatMap((rule) => {
    const here = own.get(rule.id)
    if (!here) return (rule.deleted ? rule : toOthers(rule)) ?? []
    const isBack = restores && here.row.deleted === 1 && !rule.deleted
    // Nobody elsewhere has seen a rule that is only about emails, so nobody has removed or changed it.
    if (!isBack && (!here.hasOthers || rule.updatedAt <= here.sent.updatedAt)) return []
    // It is sent with the next moment, so all devices have the same one then.
    const updatedAt = rule.updatedAt - 1
    const { success, data: spec } = ruleSpec.safeParse(rule.spec)
    if (!success || rule.deleted) return { ...rule, updatedAt }
    const rest = withoutMails(spec)
    return {
      ...rule,
      updatedAt,
      name: rule.name === here.sent.name ? here.row.name : rule.name,
      // Without any place it is for every feed by now, also for emails.
      spec: hasPlaces(spec) ? { ...rest, feeds: [...rest.feeds, ...here.mails] } : rest,
    }
  })
}
