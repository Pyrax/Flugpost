import { expect, onTestFinished } from 'vitest'
import type { Db } from '../src/db.ts'
import { createEngine, type Host, type Http } from '../src/index.ts'
import type { Snapshot } from '../src/snapshot.ts'
import { openNodeDb } from '../src/sqlite-node.ts'

export const start = Date.UTC(2026, 11, 23, 12)

export interface Item {
  title: string
  /** Stays the same when the title is edited. */
  guid?: string
  text?: string
  /** Hours before the start of the test. */
  age?: number
}

export const rss = (
  title: string,
  items: Item[],
  extra = '',
) => `<?xml version="1.0"?><rss version="2.0"><channel>
  <title>${title}</title><link>https://${title.toLowerCase().replace(/\W/g, '')}.example</link>${extra}
  ${items
    .map(
      ({
        title,
        guid = title,
        text = '',
        age = 1,
      }) => `<item><title>${title}</title><guid isPermaLink="false">${guid}</guid>
      <link>https://site.example/${encodeURIComponent(guid)}</link><pubDate>${new Date(start - age * 3600_000).toUTCString()}</pubDate>
      <description><![CDATA[${text || `<p>${title}.</p>`}]]></description></item>`,
    )
    .join('')}</channel></rss>`

/** Without these times, reading an article on another device could undo its bookmark or its note. */
export const hasTimes = ({ marks }: Snapshot) =>
  marks.every(
    ([, , bookmarkedAt, , , , note, bookmarkChangedAt, noteChangedAt]) =>
      (bookmarkedAt === null || bookmarkChangedAt) && (note === null || noteChangedAt),
  )

/** Counts by hand what the triggers of counts.ts keep up to date. */
const wrongCounts = (db: Db) =>
  db.all(
    `SELECT f.id, 'articles' AS what, f.article_count AS kept, count(a.id) AS counted FROM feeds f
      LEFT JOIN articles a ON a.feed_id = f.id GROUP BY f.id HAVING kept <> counted
      UNION ALL SELECT u.user_id || ' ' || f.id, 'read', ifnull(r.count, 0) AS kept,
      (SELECT count(*) FROM articles a JOIN marks m ON m.article_id = a.id
        WHERE a.feed_id = f.id AND m.user_id = u.user_id AND (m.read = 1 OR m.muted = 1)) AS counted
      FROM feeds f JOIN (SELECT DISTINCT user_id FROM marks UNION SELECT user_id FROM read_counts) u
      LEFT JOIN read_counts r ON r.user_id = u.user_id AND r.feed_id = f.id WHERE kept <> counted`,
  )

/** Folders on a disk that several devices share. */
export function sharedFiles() {
  const disk = new Map<string, string>()
  const files = {
    read: async (folder: string, path: string) => disk.get(`${folder}/${path}`),
    write: async (folder: string, path: string, content: string) =>
      void disk.set(`${folder}/${path}`, content),
    remove: async (folder: string, path: string) => void disk.delete(`${folder}/${path}`),
    list: async (folder: string) =>
      [...disk.keys()]
        .filter((path) => path.startsWith(`${folder}/`))
        .map((path) => path.slice(folder.length + 1)),
  } satisfies Host['files']
  return { disk, files }
}

/** What comes from a website that leads to another address, for the time being or for good. */
export const redirected = async (url: string, text = '', isPermanent = false) => ({
  ok: text !== '',
  status: text === '' ? 404 : 200,
  url,
  movedTo: isPermanent ? url : undefined,
  text,
  headers: new Headers(),
})

/** An engine in memory whose web consists of the given pages. `service` may answer first. */
export async function setup(
  pages: Record<string, string> = {},
  host: Partial<Host> = {},
  service?: (...request: Parameters<Http>) => ReturnType<Http> | undefined,
  db: Db = openNodeDb(':memory:'),
) {
  let now = start
  const requests: { url: string; body?: string; isGlance?: true }[] = []
  const http: Http = async (url, options) => {
    requests.push({ url, body: options?.body, isGlance: options?.method === 'HEAD' || undefined })
    const answer = service?.(url, options)
    if (answer) return answer
    const text = pages[url]
    return {
      ok: text !== undefined,
      status: text === undefined ? 404 : 200,
      url,
      text: text ?? '',
      headers: new Headers(),
    }
  }
  const noAi = async () => new Response('{}', { status: 500 })
  const engine = await createEngine({
    db,
    http,
    host: { kind: 'server', fetch: noAi, ...host },
    now: () => now,
  })
  onTestFinished(async () => {
    expect(await wrongCounts(db)).toEqual([])
  })
  return {
    engine,
    client: engine.client(),
    pages,
    requests,
    pass: (minutes: number) => {
      now += minutes * 60_000
    },
  }
}

/** Answers like an OpenAI-compatible service. Each reply is either text or a list of tool calls. */
export function fakeAi(
  reply: (body: any, url: string) => string | { name: string; input: unknown }[] | object,
) {
  const bodies: any[] = []
  const fetch: Host['fetch'] = async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'small' }, { id: 'large' }] })
    const body = JSON.parse(String(init?.body))
    bodies.push(body)
    const answer = reply(body, url)
    if (typeof answer === 'object' && !Array.isArray(answer)) return Response.json(answer)
    const delta =
      typeof answer === 'string'
        ? { content: answer }
        : {
            tool_calls: answer.map(({ name, input }, index) => ({
              index,
              id: `c${bodies.length}-${index}`,
              function: { name, arguments: JSON.stringify(input) },
            })),
          }
    const usage = { prompt_tokens: 10, completion_tokens: 5 }
    if (!body.stream) return Response.json({ choices: [{ message: delta }], usage })
    const lines = [{ choices: [{ delta }] }, { choices: [], usage }].map(
      (chunk) => `data: ${JSON.stringify(chunk)}\n\n`,
    )
    return new Response(`${lines.join('')}data: [DONE]\n\n`, {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }
  return { fetch, bodies }
}
