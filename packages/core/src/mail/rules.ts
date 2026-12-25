import type { Db } from '../db.ts'
import { type RuleSpec, ruleSpec } from '../rules.ts'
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

interface Place {
  id: string
  /** What the person calls it. */
  name: string | null
  title: string
}

/** What a rule is called without its emails. */
function nameElsewhere(name: string, spec: RuleSpec, places: Place[], mails: Place[]): string {
  const { feeds, folders } = withoutMails(spec)
  const others = places.filter(({ id }) => feeds.includes(id) || folders.includes(id))
  const known = [...spec.terms, ...others.flatMap(({ name, title }) => [name, title])]
  // The name of a rule can be cut in the middle of the name of a feed. Nobody knows any more what a feed was called whose
  // mailbox is disconnected, so only what is no secret stays then.
  const isOfMail = (part: string) =>
    mails.length < spec.feeds.filter(isMail).length
      ? !known.includes(part)
      : mails.some(({ name, title }) =>
          [name, title].some((whole) => whole && (whole.includes(part) || part.includes(whole))),
        )
  const usual = spec.terms.length > 0 ? spec.terms : others.map(({ name, title }) => name ?? title)
  return (
    name
      .split(', ')
      .filter((part) => !isOfMail(part))
      .join(', ') || usual.slice(0, 3).join(', ').slice(0, 80)
  )
}

interface MailRule {
  rule: Entry
  /** The feeds of emails that it names and that are here. */
  mails: string[]
  hasOthers: boolean
  sent: Entry | undefined
}

/** The rules that name feeds of emails. */
async function mailRules(db: Db, userId: string, all: Entry[]): Promise<Map<string, MailRule>> {
  const specs = all.flatMap((rule) => {
    const { data: spec } = ruleSpec.safeParse(rule.spec)
    return spec?.feeds.some(isMail) ? [{ rule, spec }] : []
  })
  if (specs.length === 0) return new Map()
  const places = await db.all<Place>(
    `SELECT s.feed_id AS id, s.title AS name, f.title FROM subscriptions s JOIN feeds f ON f.id = s.feed_id WHERE s.user_id = ?
      UNION ALL SELECT id, name, name FROM folders WHERE user_id = ? AND deleted = 0`,
    [userId, userId],
  )
  return new Map(
    specs.map(({ rule, spec }) => {
      const mails = places.filter(({ id }) => isMail(id) && spec.feeds.includes(id))
      const name = nameElsewhere(rule.name, spec, places, mails)
      const rest = withoutMails(spec)
      const hasOthers = hasPlaces(rest)
      const others = { ...rule, name, spec: rest }
      const gone = { ...rule, name: '', spec: {}, enabled: false, deleted: true }
      // Later than what an older version has sent of it.
      const own = { ...(hasOthers && !rule.deleted ? others : gone), updatedAt: rule.updatedAt + 1 }
      // A device without the mailbox has no say in whether the rule is still of use.
      const sent = mails.length > 0 ? own : hasOthers ? others : undefined
      return [rule.id, { rule, mails: mails.map(({ id }) => id), hasOthers, sent }]
    }),
  )
}

async function readRules(db: Db, userId: string): Promise<Entry[]> {
  const rows = await db.all<Row>('SELECT * FROM rules WHERE user_id = ?', [userId])
  return rows.map((row) => ({
    id: row.id,
    kind: row.kind,
    name: row.name,
    spec: JSON.parse(row.spec),
    enabled: row.enabled === 1,
    updatedAt: row.updated_at,
    deleted: row.deleted === 1,
  }))
}

/** All rules as other devices may see them. */
export async function rulesToSend(db: Db, userId: string): Promise<Entry[]> {
  const rules = await readRules(db, userId)
  const about = await mailRules(db, userId, rules)
  return rules.flatMap((rule) => {
    const known = about.get(rule.id)
    return known ? (known.sent ?? []) : rule
  })
}

/** What other devices say about rules, without undoing what these say about emails here. */
export async function rulesToTake(
  db: Db,
  userId: string,
  rules: Entry[],
  restores: boolean,
): Promise<Entry[]> {
  if (rules.length === 0) return rules
  const own = await mailRules(db, userId, await readRules(db, userId))
  // Older versions still send what is about the emails of another device.
  const about = await mailRules(db, userId, rules)
  return rules.flatMap((rule) => {
    const here = own.get(rule.id)
    if (!here?.sent || here.mails.length === 0) {
      const known = about.get(rule.id)
      return rule.deleted || !known || known.mails.length > 0 ? rule : (known.sent ?? [])
    }
    const isBack = restores && here.rule.deleted && !rule.deleted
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
      name: rule.name === here.sent.name ? here.rule.name : rule.name,
      // Without any place it is for every feed by now, also for emails.
      spec: hasPlaces(spec) ? { ...rest, feeds: [...rest.feeds, ...here.mails] } : rest,
    }
  })
}
