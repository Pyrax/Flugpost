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
  /** The text of its website, from versions that had no files for these texts. The first ones need it, so it is null. */
  whole: z.string().nullable(),
  author: z.string().nullable(),
  image: z.string().nullable(),
  small: z.number(),
  lang: z.string().nullable(),
  tags: z.array(z.string()),
  at: time,
  /** Whether it counts as read there. The first version did not say so. */
  read: z.number().optional(),
  /** When the other device noticed that it was edited. Older versions do not say so. */
  editedAt: time.nullable().optional(),
  /** When it came there. Where the other device knows of no edit, it has been the same since then. */
  cameAt: time.optional(),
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

/** Whole articles by their ids, as the reader shows them. */
const texts = z.array(z.tuple([z.string(), z.string()]))
/**
 * Which article, when its text was loaded, a print of what it says, and how many words it has. Without a print, the feed
 * has sent all there is.
 */
const index = z.array(z.tuple([z.string(), time, z.string(), z.number().int().nonnegative()]))

export type Entry = z.infer<typeof index>[number]

const kinds = { news, texts, index }
type Kind = keyof typeof kinds

const packed = z.object({ format: z.string(), version: z.literal(1), gz: z.string() })

const through = async (data: BodyInit, change: ReadableWritablePair<Uint8Array, BufferSource>) =>
  new Uint8Array(
    await new Response(
      (new Response(data).body as ReadableStream).pipeThrough(change),
    ).arrayBuffer(),
  )

/** Text of a website takes a quarter of the room that way, also with a third more for letters that every storage takes. */
export async function pack<K extends Kind>(kind: K, all: z.infer<(typeof kinds)[K]>) {
  const bytes = await through(JSON.stringify(all), new CompressionStream('gzip'))
  let text = ''
  for (let at = 0; at < bytes.length; at += 8192)
    text += String.fromCharCode(...bytes.subarray(at, at + 8192))
  return JSON.stringify({
    format: `flugpost-${kind}`,
    version: 1,
    gz: btoa(text),
  } satisfies z.infer<typeof packed>)
}

/** Undefined when this version cannot read it. */
export async function unpack<K extends Kind>(
  kind: K,
  text: string,
): Promise<z.infer<(typeof kinds)[K]> | undefined> {
  try {
    const { format, gz } = packed.parse(JSON.parse(text))
    if (format !== `flugpost-${kind}`) return undefined
    const bytes = Uint8Array.from(atob(gz), (letter) => letter.charCodeAt(0))
    const plain = await through(bytes, new DecompressionStream('gzip'))
    return kinds[kind].parse(JSON.parse(new TextDecoder().decode(plain))) as z.infer<
      (typeof kinds)[K]
    >
  } catch {
    return undefined
  }
}
