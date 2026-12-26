import type { Statement } from '../db.ts'
import { isAtHome } from '../http.ts'

/**
 * Some websites tell a hub about new articles, and the hub tells everyone who asked for it at once (WebSub,
 * https://www.w3.org/TR/websub/). Only servers can be told, see apps/server/src/hubs.ts.
 */
export interface Hub {
  /** Where to ask. */
  url: string
  /** What the hub calls the feed. */
  topic: string
}

/** What a feed itself says about its hub. */
export interface HubLinks {
  hub?: string
  self?: string
}

/** YouTube has a hub for its channels and names it only in its documentation. */
const channel = /^https:\/\/www\.youtube\.com\/feeds\/videos\.xml\?channel_id=([\w-]+)$/

function inHeader(link: string, name: string): string | undefined {
  for (const [, address, about = ''] of link.matchAll(/<([^<>]*)>([^<]*)/g)) {
    const names = /\brel\s*=\s*"?([^";,]*)/i.exec(about)?.[1]?.toLowerCase().split(/\s+/)
    if (names?.includes(name)) return address
  }
  return undefined
}

/** The hub of a feed. What the website says beside the file counts more than what is in it. */
export function hubOf(address: string, link: string | null, links?: HubLinks): Hub | undefined {
  const id = channel.exec(address)?.[1]
  if (id)
    return {
      url: 'https://pubsubhubbub.appspot.com/subscribe',
      topic: `https://www.youtube.com/xml/feeds/videos.xml?channel_id=${id}`,
    }
  const hub = inHeader(link ?? '', 'hub') ?? links?.hub
  if (!hub || !URL.canParse(hub, address)) return undefined
  // Many feeds still name the old address of their hub. What we send there is a secret.
  const url = new URL(hub, address).href.replace(/^http:/, 'https:')
  if (!url.startsWith('https:') || isAtHome(url) || url.length > 500) return undefined
  const self = inHeader(link ?? '', 'self') ?? links?.self
  // The hub compares letter by letter.
  const topic = self && /^https?:\/\/\S+$/.test(self) && self.length <= 2000 ? self : address
  // A hub on the internet could not read a feed at home, and need not know its address.
  return isAtHome(topic) ? undefined : { url, topic }
}

interface Follower {
  id: string
  hub: string | null
  hub_topic: string | null
}

export const hasHub = (feed: Follower, hub: Hub | undefined) =>
  feed.hub === (hub?.url ?? null) && feed.hub_topic === (hub?.topic ?? null)

/** What another hub promised is worth nothing here. */
export const hubStatements = (feed: Follower, hub: Hub | undefined): Statement[] =>
  hasHub(feed, hub)
    ? []
    : [
        {
          sql: 'UPDATE feeds SET hub = ?, hub_topic = ?, hub_tries = 0, hub_until = NULL WHERE id = ?',
          params: [hub?.url ?? null, hub?.topic ?? null, feed.id],
        },
      ]
