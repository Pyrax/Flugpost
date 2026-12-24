import { type Command, type Context, UserError } from '../context.ts'
import { fieldsOf, isRecord } from '../fields.ts'

/**
 * Emails are more private than anything a website publishes. So what comes from a mailbox stays between the person and
 * their mail server until they say otherwise for a feed: no AI, plugin, script or connected service gets it.
 *
 * A feed of emails and everything in it can be told by the id: "mail-" and something nobody can guess for the feed, and
 * the same with one more part for an email.
 */
const mark = 'mail-'
export const isMail = (id: string): boolean => /^mail-[a-z0-9]{24}(-|$)/.test(id)

const letters = 'abcdefghijklmnopqrstuvwxyz0123456789'
/** On a server, everyone's feeds are in one table, so nobody may be able to guess this. */
export const newMailId = (): string =>
  mark +
  Array.from(crypto.getRandomValues(new Uint8Array(24)), (byte) => letters[byte % 36]).join('')

/** SQL for ids that have nothing to do with a mailbox. */
export const isNoMail = (column: string) => `${column} NOT LIKE '${mark}%'`

/** SQL for articles that may leave: all but the emails of feeds that the person has not opened up. */
export const mayLeave = (article: string, user: string) =>
  `(${isNoMail(`${article}.feed_id`)} OR EXISTS (SELECT 1 FROM subscriptions o WHERE o.user_id = ${user}
    AND o.feed_id = ${article}.feed_id AND o.options ->> 'outside'))`

/** What a person allowed for the emails of a feed. Both are off until then. */
export function allowedBy(options: string | null): { outside: boolean; pictures: boolean } {
  const { outside, pictures } = fieldsOf(JSON.parse(options ?? '{}'))
  return { outside: outside === true, pictures: pictures === true }
}

/** Tells whether an id belongs to a mailbox and is not for others. Nothing when the person has no such feeds. */
async function hiddenIds({ db, userId }: Context): Promise<((id: unknown) => boolean) | undefined> {
  const rows = await db.all<{ id: string; options: string }>(
    `SELECT feed_id AS id, options FROM subscriptions WHERE user_id = ? AND feed_id LIKE '${mark}%'`,
    [userId],
  )
  if (rows.length === 0) return undefined
  const open = rows.filter(({ options }) => allowedBy(options).outside)
  return (id) =>
    typeof id === 'string' &&
    isMail(id) &&
    !open.some((feed) => id === feed.id || id.startsWith(`${feed.id}-`))
}

const closed = () =>
  new UserError(
    'These emails are private. AI and other services get them only after that was allowed in the settings of the feed.',
    403,
  )

/** For what sends the text of one article to an AI. */
export async function assertOpen(context: Context, id: string): Promise<void> {
  if (isMail(id) && (await hiddenIds(context))?.(id)) throw closed()
}

/** The same for whatever an AI, a plugin or a script sends with a command. */
export async function assertAllOpen(context: Context, input: unknown): Promise<void> {
  if (!JSON.stringify(input ?? null).includes(mark)) return
  const isHidden = await hiddenIds(context)
  if (!isHidden) return
  const look = (value: unknown): boolean =>
    isHidden(value) ||
    (Array.isArray(value) && value.some(look)) ||
    (isRecord(value) && Object.values(value).some(look))
  if (look(input)) throw closed()
}

/**
 * Runs a command for someone who is not the person: an AI, a plugin or whoever comes with a key. This is the last door,
 * so that a new command cannot forget it.
 */
export async function runForOthers(
  context: Context,
  command: Command,
  input: unknown,
): Promise<unknown> {
  await assertAllOpen(context, input)
  const result = await command.run({ ...context, isForOthers: true }, input)
  // Afterwards, because the command may have changed it.
  const isHidden = await hiddenIds(context)
  if (!isHidden) return result
  const isClosed = (value: unknown): boolean =>
    isHidden(value) ||
    (isRecord(value) &&
      (['id', 'articleId', 'feedId'].some((field) => isHidden(value[field])) ||
        isClosed(value.source)))
  const open = (value: unknown): unknown => {
    if (Array.isArray(value)) return value.filter((entry) => !isClosed(entry)).map(open)
    if (!isRecord(value)) return value
    return Object.fromEntries(
      Object.entries(value).map(([field, inner]) => [field, isClosed(inner) ? null : open(inner)]),
    )
  }
  if (isClosed(result)) throw closed()
  return open(result)
}
