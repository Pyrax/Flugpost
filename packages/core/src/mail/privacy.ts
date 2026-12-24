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

/** SQL that tells whether the person has opened up the feed of this email, by the id of either. */
const isOpened = (id: string, user: string) =>
  `EXISTS (SELECT 1 FROM subscriptions o WHERE o.user_id = ${user}
    AND o.feed_id = substr(${id}, 1, ${mark.length + 24}) AND o.options ->> 'outside')`
const isFree = (id: string, user: string) => `(${isNoMail(id)} OR ${isOpened(id, user)})`

/** SQL for articles that may leave: all but the emails of feeds that the person has not opened up. */
export const mayLeave = (article: string, user: string) => isFree(`${article}.feed_id`, user)

/** The same for summaries. One that was made from such emails tells what is in them. */
export const mayTell = (summary: string, user: string) =>
  `NOT EXISTS (SELECT 1 FROM json_each(${summary}.sources) j WHERE NOT ${isFree("(j.value ->> 'id')", user)})`

/** The same for messages, also when what they are about is no longer here. */
export const mayAnnounce = (notice: string, user: string) =>
  `(${notice}.article_id IS NULL OR ${isFree(`${notice}.article_id`, user)}) AND NOT EXISTS
    (SELECT 1 FROM summaries y WHERE y.user_id = ${user} AND y.id = ${notice}.summary_id AND NOT (${mayTell('y', user)}))`

/** What a message about news says to others. It names emails only while all feeds they come from are opened up. */
export const saysOutside = (notice: string, user: string) =>
  `CASE WHEN EXISTS (SELECT 1 FROM json_each(${notice}.mails) j WHERE NOT ${isOpened('j.value', user)})
    THEN ${notice}.outside ELSE ${notice}.body END`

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

/** Takes emails that are private by now out of what commands said earlier in a chat. */
export async function withoutHidden<T extends { role: string; text: string }>(
  context: Context,
  messages: T[],
): Promise<T[]> {
  const isHidden = await hiddenIds(context)
  if (!isHidden) return messages
  return messages.map((message) =>
    message.role === 'tool' && message.text.match(/mail-[a-z0-9]{24}/g)?.some(isHidden)
      ? { ...message, text: closed().message }
      : message,
  )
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
        isClosed(value.source) ||
        // A summary tells what is in the emails that it was made from.
        (Array.isArray(value.sources) && value.sources.some(isClosed))))
  const open = (value: unknown): unknown => {
    // An id alone tells nothing. Without it, a rule for this feed would look like one for every feed.
    if (Array.isArray(value))
      return value.filter((entry) => typeof entry === 'string' || !isClosed(entry)).map(open)
    if (!isRecord(value)) return value
    return Object.fromEntries(
      Object.entries(value).map(([field, inner]) => [field, isClosed(inner) ? null : open(inner)]),
    )
  }
  if (isClosed(result)) throw closed()
  return open(result)
}
