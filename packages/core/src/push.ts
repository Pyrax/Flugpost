import { type Context, type PushSubscription, UserError } from './context.ts'
import { first } from './db.ts'
import { mayAnnounce } from './mail/privacy.ts'
import { othersOf } from './notices.ts'
import { readValue, saveValue } from './settings.ts'

/** A browser or a phone that hears from this server while Flugpost is closed there. */
interface Receiver extends PushSubscription {
  /** Since when. What came before that is no news for it. */
  at?: number
  /** With which it is signed in. Unknown for a browser that signed up for push before December 2026. */
  session?: string
}

/** The Android app, which signs up with the key that it also syncs with. */
interface Phone extends Receiver {
  session: string
  at: number
  /** When it last said that it is still there. It does so every day. */
  seenAt: number
  /** Where it is now, for its quiet hours. */
  timeZone?: string
}

const key = 'secret:push'
const patience = 14 * 86_400_000

const isPhone = (receiver: Receiver): receiver is Phone => 'seenAt' in receiver

/**
 * One that was signed out sees no more titles. A phone is also gone when it says nothing any more, such as one without
 * the app.
 */
async function readReceivers({ db, userId, now }: Context): Promise<Receiver[]> {
  const all = (await readValue<Receiver[]>(db, userId, key)) ?? []
  if (all.length === 0) return all
  const rows = await db.all<{ id: string }>(
    'SELECT id FROM sessions WHERE user_id = ? AND (expires_at IS NULL OR expires_at > ?)',
    [userId, now()],
  )
  const sessions = new Set(rows.map(({ id }) => id))
  return all.filter(
    (receiver) =>
      (!receiver.session || sessions.has(receiver.session)) &&
      !(isPhone(receiver) && receiver.seenAt <= now() - patience),
  )
}

/** Browsers have a setting for this. Phones do not need it, because each of them asks for itself. */
export async function addReceiver(
  context: Context,
  { endpoint, keys, timeZone }: PushSubscription & { timeZone?: string },
): Promise<void> {
  const { sessionId: session, now, host } = context
  const isForPhone = context.isForOthers && session !== undefined
  const known = (await readReceivers(context)).find((receiver) => receiver.endpoint === endpoint)
  // A browser says at each start that it is there.
  if (!isForPhone && known && known.session === session) return
  // An empty message, which no phone shows. Someone may run the push service at home, where this server must not go.
  if (isForPhone && !known)
    await host.sendPush?.({ endpoint, keys }, '{}').catch((error) => {
      if (!(error instanceof UserError))
        throw new UserError(`The server cannot reach ${new URL(endpoint).host}.`)
      if (error.status !== busy) throw error
    })
  // The push service of a phone gives it another address now and then.
  const isSame = (receiver: Receiver) =>
    receiver.endpoint === endpoint ||
    (isForPhone && isPhone(receiver) && receiver.session === session)
  const all = await readReceivers(context)
  const at = all.find(isSame)?.at ?? now()
  const receiver = { endpoint, keys, at, session, ...(isForPhone && { seenAt: now(), timeZone }) }
  await saveValue(context, key, [...all.filter((other) => !isSame(other)).slice(-9), receiver])
}

export async function removeReceivers(
  context: Context,
  isGone: (receiver: Receiver) => boolean,
): Promise<void> {
  const all = await readReceivers(context)
  await saveValue(
    context,
    key,
    all.filter((receiver) => !isGone(receiver)),
  )
}

/**
 * After someone signed out a browser. One whose session is not known may be the one that was meant. If it is another
 * one, it signs up again as soon as Flugpost is opened there.
 */
export const forgetUnknownBrowsers = (context: Context): Promise<void> =>
  removeReceivers(context, ({ session }) => !session)

export const phonesOf = async (context: Context): Promise<Phone[]> =>
  context.host.sendPush ? (await readReceivers(context)).filter(isPhone) : []

/** The push service has a problem of its own and may take the same message later. */
export const busy = 503

interface Message {
  kind: 'news' | 'alert' | 'summary'
  title: string
  body: string
  articleId: string | null
  summaryId: string | null
  /** With it, a phone finds an article that it does not have yet. */
  feedId: string | null
  others: string | null
  isOpen: number
  createdAt: number
}

const readNotice = ({ db, userId }: Context, id: string) =>
  first<Message>(
    db,
    `SELECT n.kind, n.title, n.article_id AS articleId, n.summary_id AS summaryId, a.feed_id AS feedId, n.body, ${othersOf('n')} AS others,
      ${mayAnnounce('n', 'n.user_id')} AS isOpen, n.created_at AS createdAt
      FROM notices n LEFT JOIN articles a ON a.id = n.article_id WHERE n.user_id = ? AND n.id = ?`,
    [userId, id],
  )

/** Returns false when nobody listens at this address any more. */
async function send(
  { host }: Context,
  { endpoint, keys }: PushSubscription,
  { kind, title, body, articleId, summaryId, feedId, others }: Message,
): Promise<boolean> {
  // A push service takes 4,000 letters.
  const payload = JSON.stringify({
    kind,
    title: title.slice(0, 200),
    body: body.slice(0, 300),
    articleId,
    summaryId,
    feedId,
    others: others?.split(' ').slice(0, 30),
  })
  return (await host.sendPush?.({ endpoint, keys }, payload, kind === 'alert')) ?? true
}

/** Shows a notice in every browser where the person allowed it, even while Flugpost is closed. */
export async function pushToBrowsers(context: Context, id: string): Promise<void> {
  const browsers = (await readReceivers(context)).filter((receiver) => !isPhone(receiver))
  const notice = browsers.length > 0 && (await readNotice(context, id))
  if (!notice) return
  const due = browsers.filter(({ at = 0 }) => notice.createdAt >= at)
  const gone = new Set<string>()
  const results = await Promise.allSettled(
    due.map(async (browser) => {
      const isThere = await send(context, browser, notice)
      if (!isThere) gone.add(browser.endpoint)
      return isThere
    }),
  )
  if (gone.size > 0) await removeReceivers(context, ({ endpoint }) => gone.has(endpoint))
  // One browser that got it is enough. Trying again would show it twice there.
  const hasArrived = results.some((result) => result.status === 'fulfilled' && result.value)
  if (!hasArrived && results.some(({ status }) => status === 'rejected'))
    throw new UserError('No browser could be reached for a notification.')
}

/** Whoever has a key of the person gets no emails, see mail/privacy.ts. */
export async function pushToPhone(context: Context, phone: Phone, id: string): Promise<void> {
  const notice = await readNotice(context, id)
  if (!notice?.isOpen) return
  if (await send(context, phone, notice)) return
  await removeReceivers(context, ({ endpoint }) => endpoint === phone.endpoint)
}
