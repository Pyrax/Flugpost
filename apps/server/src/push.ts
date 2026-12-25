import type { Db, Host, PushSubscription } from '@flugpost/core'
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
): Promise<{ key: string; send: (to: PushSubscription, payload: string) => Promise<boolean> }> {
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
    async send(subscription, payload) {
      const { endpoint, method, headers, body } = push.generateRequestDetails(
        subscription,
        payload,
        {
          vapidDetails: { subject, publicKey, privateKey },
          TTL: 86_400,
          contentEncoding: 'aes128gcm',
        },
      )
      const response = await fetch(endpoint, {
        method,
        headers: headers as Record<string, string>,
        body: body as BodyInit | null,
      })
      if (response.status === 404 || response.status === 410) return false
      if (!response.ok) throw new Error(`The push service answered with error ${response.status}.`)
      return true
    },
  }
}
