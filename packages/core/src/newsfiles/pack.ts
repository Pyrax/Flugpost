import { z } from 'zod'

const time = z.number().int().nonnegative().max(8.64e15)
const article = z.object({
  feed: z.string(),
  guid: z.string(),
  url: z.string().nullable(),
  discussion: z.string().nullable(),
  title: z.string(),
  excerpt: z.string(),
  content: z.string(),
  /** The text of its website, where the feed only sends a teaser. */
  whole: z.string().nullable(),
  author: z.string().nullable(),
  image: z.string().nullable(),
  small: z.number(),
  lang: z.string().nullable(),
  tags: z.array(z.string()),
  at: time,
  /** Whether it counts as read there. The first version did not say so. */
  read: z.number().optional(),
})
const feed = z.object({
  id: z.string(),
  title: z.string(),
  site: z.string().nullable(),
  icon: z.string().nullable(),
  /** Why the other device could not read it either. */
  error: z.string().nullable(),
  /** When the other device read it last. */
  readAt: time,
  /** Whether it has no articles there either. The first version did not say so. */
  isEmpty: z.number().optional(),
})
const news = z.object({
  /** All that the person follows, so that a feed without news is known to be in order. */
  feeds: z.array(feed),
  articles: z.array(article),
})

export type News = z.infer<typeof news>

const packed = z.object({
  format: z.literal('flugpost-news'),
  version: z.literal(1),
  gz: z.string(),
})

const through = async (data: BodyInit, change: ReadableWritablePair<Uint8Array, BufferSource>) =>
  new Uint8Array(
    await new Response(
      (new Response(data).body as ReadableStream).pipeThrough(change),
    ).arrayBuffer(),
  )

/** Text of a website takes a quarter of the room that way, also with a third more for letters that every storage takes. */
export async function pack(all: News): Promise<string> {
  const bytes = await through(JSON.stringify(all), new CompressionStream('gzip'))
  let text = ''
  for (let at = 0; at < bytes.length; at += 8192)
    text += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return JSON.stringify({
    format: 'flugpost-news',
    version: 1,
    gz: btoa(text),
  } satisfies z.infer<typeof packed>)
}

/** Undefined when this version cannot read it. */
export async function unpack(text: string): Promise<News | undefined> {
  try {
    const { gz } = packed.parse(JSON.parse(text))
    const bytes = Uint8Array.from(atob(gz), (letter) => letter.charCodeAt(0))
    const plain = await through(bytes, new DecompressionStream('gzip'))
    return news.parse(JSON.parse(new TextDecoder().decode(plain)))
  } catch {
    return undefined
  }
}
