import { type Context, type PushSubscription, UserError } from './context.ts'
import { first } from './db.ts'
import { mayAnnounce, saysOutside } from './mail/privacy.ts'
import { readSettings, readValue, saveValue } from './settings.ts'

/** A browser or a phone that hears from this server while Flugpost is closed there. */
interface Receiver extends PushSubscription {
  /** The key that a phone came with. When the person signs it out, it hears nothing more. */
  device?: string
  /** Since when. What came before that is no news for it. */
  at?: number
}

const key = 'secret:push'

const readReceivers = async ({ db, userId }: Context) =>
  (await readValue<Receiver[]>(db, userId, key)) ?? []

export async function addReceiver(
  context: Context,
  { endpoint, keys }: PushSubscription,
): Promise<void> {
  const { db, userId, isForOthers, sessionId, now, changed } = context
  const device = isForOthers ? sessionId : undefined
  const all = await readReceivers(context)
  // The push service of a phone gives it another address now and then.
  const isSame = (receiver: Receiver) =>
    receiver.endpoint === endpoint || (device !== undefined && receiver.device === device)
  const at = all.find(isSame)?.at ?? now()
  const others = all.filter((receiver) => !isSame(receiver))
  await saveValue(context, key, [...others.slice(-9), { endpoint, keys, device, at }])
  const { channels } = (await readSettings(db, userId)).notifications
  if (channels.includes('push')) return
  await saveValue(context, 'notifications.channels', [...channels, 'push'])
  changed('settings')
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

interface Message {
  kind: 'news' | 'alert' | 'summary'
  title: string
  articleId: string | null
  summaryId: string | null
  /** With it, a phone finds an article that it does not have yet. */
  feedId: string | null
}

/** Shows a notice in every browser and phone where the person allowed it, even while Flugpost is closed. */
export async function pushOut(context: Context, id: string): Promise<void> {
  const { db, userId, host } = context
  const all = await readReceivers(context)
  if (!host.sendPush || all.length === 0) return
  const notice = await first<
    Message & { body: string; outside: string; isOpen: number; createdAt: number }
  >(
    db,
    `SELECT n.kind, n.title, n.article_id AS articleId, n.summary_id AS summaryId, a.feed_id AS feedId, n.body,
      ${saysOutside('n', 'n.user_id')} AS outside, ${mayAnnounce('n', 'n.user_id')} AS isOpen, n.created_at AS createdAt
      FROM notices n LEFT JOIN articles a ON a.id = n.article_id WHERE n.user_id = ? AND n.id = ?`,
    [userId, id],
  )
  if (!notice) return
  const devices = await db.all<{ id: string }>(
    "SELECT id FROM sessions WHERE user_id = ? AND kind = 'device'",
    [userId],
  )
  const { body, outside, isOpen, createdAt, ...message } = notice
  const signedOut = all.filter(
    ({ device }) => device && !devices.some((session) => session.id === device),
  )
  const gone = new Set(signedOut.map(({ endpoint }) => endpoint))
  // Whoever has a key of the person gets no emails, see mail/privacy.ts.
  const due = all.filter(
    ({ endpoint, device, at = 0 }) =>
      !gone.has(endpoint) && createdAt >= at && (!device || Boolean(isOpen)),
  )
  const results = await Promise.allSettled(
    due.map(async ({ endpoint, keys, device }) => {
      const text = (device ? outside : body).slice(0, 300)
      const payload = JSON.stringify({ ...message, title: message.title.slice(0, 200), body: text })
      if (!(await host.sendPush?.({ endpoint, keys }, payload, message.kind === 'alert')))
        gone.add(endpoint)
    }),
  )
  if (gone.size > 0) await removeReceivers(context, ({ endpoint }) => gone.has(endpoint))
  // One browser that got it is enough. Trying again would show it twice there.
  if (due.length > 0 && results.every(({ status }) => status === 'rejected'))
    throw new UserError('No browser or phone could be reached for a notification.')
}
