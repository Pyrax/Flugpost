import { type Db, type Host, UserError } from '@flugpost/core'
import { readValue, writeValue } from '@flugpost/core/settings'
import * as push from 'web-push'

interface Keys {
  publicKey: string
  privateKey: string
}

/** The keys that prove to browsers that messages come from this server. Made once, kept in the database. */
export async function createPush(
  db: Db,
  fetch: Host['fetch'],
  url?: string,
): Promise<{ key: string; send: NonNullable<Host['sendPush']> }> {
  let keys = await readValue<Keys>(db, 'server', 'secret:push')
  if (!keys) {
    keys = push.generateVAPIDKeys()
    const { sql, params } = writeValue('server', 'secret:push', keys, Date.now())
    await db.run(sql, params)
  }
  const { publicKey, privateKey } = keys
  // Push services want to know whom to ask about a server that misbehaves.
  const subject = url?.startsWith('https:') ? url : 'https://github.com/Pyrax/Flugpost'
  return {
    key: publicKey,
    async send(subscription, payload, isUrgent) {
      const { endpoint, method, headers, body } = push.generateRequestDetails(
        subscription,
        payload,
        {
          vapidDetails: { subject, publicKey, privateKey },
          TTL: 86_400,
          // Android wakes up for an alert, and gets the rest together with other messages.
          urgency: isUrgent ? 'high' : 'normal',
          contentEncoding: 'aes128gcm',
        },
      )
      const response = await fetch(endpoint, {
        method,
        headers: headers as Record<string, string>,
        body: body as BodyInit | null,
        // One that says nothing must not hold up what others wait for.
        signal: AbortSignal.timeout(15_000),
      })
      const { ok, status } = response
      await response.body?.cancel()
      if (!ok && status !== 404 && status !== 410)
        throw new UserError(`The push service answered with error ${status}.`, 503)
      return ok
    },
  }
}
