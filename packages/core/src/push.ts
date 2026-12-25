import { type Context, type PushSubscription, UserError } from './context.ts'
import { first } from './db.ts'
import { mayAnnounce } from './mail/privacy.ts'
import { othersOf } from './notices.ts'
import { readValue, saveValue } from './settings.ts'

/** A browser or a phone that hears from this server while Flugpost is closed there. */
interface Receiver extends PushSubscription {
  /** Since when. What came before that is no news for it. */
  at?: number
}

/** The Android app, which signs up with the key that it also syncs with. */
interface Phone extends Receiver {
  device: string
  at: number
  /** When it last said that it is still there. It does so every day. */
  seenAt: number
  /** Where it is now, for its quiet hours. */
  timeZone?: string
}

const key = 'secret:push'
const patience = 14 * 86_400_000

const isPhone = (receiver: Receiver): receiver is Phone => 'device' in receiver

const readReceivers = async ({ db, userId }: Context) =>
  (await readValue<Receiver[]>(db, userId, key)) ?? []

/** Browsers have a setting for this. Phones do not need it, because each of them asks for itself. */
export async function addReceiver(
  context: Context,
  { endpoint, keys, timeZone }: PushSubscription & { timeZone?: string },
): Promise<void> {
  const { isForOthers, sessionId, now, host } = context
  const device = isForOthers ? sessionId : undefined
  // The push service of a phone gives it another address now and then.
  const isSame = (receiver: Receiver) =>
    receiver.endpoint === endpoint ||
    (device !== undefined && isPhone(receiver) && receiver.device === device)
  const isNew = !(await readReceivers(context)).some((known) => known.endpoint === endpoint)
  // An empty message, which no phone shows. Someone may run the push service at home, where this server must not go.
  if (device && isNew)
    await host.sendPush?.({ endpoint, keys }, '{}').catch((error) => {
      if (!(error instanceof UserError))
        throw new UserError(`The server cannot reach ${new URL(endpoint).host}.`)
      if (error.status !== busy) throw error
    })
  const all = await readReceivers(context)
  const at = all.find(isSame)?.at ?? now()
  const receiver = { endpoint, keys, at, ...(device && { device, seenAt: now(), timeZone }) }
  await saveValue(context, key, [...all.filter((known) => !isSame(known)).slice(-9), receiver])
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

/** Forgets phones that were signed out, and those that say nothing any more, such as one without the app. */
export async function phonesOf(context: Context): Promise<Phone[]> {
  const { db, userId, now, host } = context
  const phones = host.sendPush ? (await readReceivers(context)).filter(isPhone) : []
  if (phones.length === 0) return []
  const sessions = await db.all<{ id: string }>(
    "SELECT id FROM sessions WHERE user_id = ? AND kind = 'device' AND (expires_at IS NULL OR expires_at > ?)",
    [userId, now()],
  )
  const isHere = ({ device, seenAt }: Phone) =>
    seenAt > now() - patience && sessions.some(({ id }) => id === device)
  if (!phones.every(isHere))
    await removeReceivers(context, (receiver) => isPhone(receiver) && !isHere(receiver))
  return phones.filter(isHere)
}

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
