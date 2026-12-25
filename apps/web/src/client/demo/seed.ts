import {
  type Client,
  createEngine,
  type Db,
  type Engine,
  forUser,
  type Http,
  UserError,
} from '@flugpost/core'
import { escapeHtml } from '@flugpost/core/content/text'
import type { Context } from '@flugpost/core/context'
import { hashId } from '@flugpost/core/id'
import { writeOpml } from '@flugpost/core/opml'
import { saveValue } from '@flugpost/core/settings'
import { wait } from '../../app/wait.ts'
import { demoAi } from './ai.ts'
import { type DemoItem, feeds as today } from './content.ts'
import type { Kept } from './keep.ts'
import { interest, pastItems } from './past.ts'

const photos = import.meta.glob<string>('./photos/*.webp', { eager: true, import: 'default' })
const photo = (name: string) =>
  new URL(photos[`./photos/${name}.webp`] ?? '', document.baseURI).href

const hour = 3_600_000

const feeds = today.map((feed) => ({
  ...feed,
  items: [...feed.items, ...pastItems(feed.host, feed.lang)],
}))

const slug = (text: string) =>
  encodeURIComponent(
    text
      .toLowerCase()
      .replace(/[\s/?#]+/g, '-')
      .slice(0, 60),
  )
const block = (text: string) => (text.startsWith('<') ? text : `<p>${text}</p>`)

const feedUrl = (host: string) => `https://${host}/feed`

/** So many hours ago, an outlet edited its article. */
const editedAge = 4

/** What a feed offers at a certain time. `started` is the moment that all ages in content.ts count from. */
function rss(
  { title, host, lang, items }: (typeof feeds)[number],
  started: number,
  now: number,
): string {
  const item = ({ age, title, photo: image, text: newest, before, author }: DemoItem) => {
    const { title: name, text } =
      before && now < started - editedAge * hour ? before : { title, text: newest }
    return `<item>
    <title>${escapeHtml(name)}</title><guid isPermaLink="false">${host}/${escapeHtml(title)}</guid>
    <link>https://${host}/${slug(title)}</link><pubDate>${new Date(started - age * hour).toUTCString()}</pubDate>
    ${author ? `<dc:creator>${escapeHtml(author)}</dc:creator>` : ''}
    ${image ? `<media:content url="${escapeHtml(photo(image))}" medium="image"/>` : ''}
    <description><![CDATA[${text[0]}]]></description>
    <content:encoded><![CDATA[${text.map(block).join('')}]]></content:encoded></item>`
  }
  return `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
    <channel><title>${escapeHtml(title)}</title><link>https://${host}/</link><language>${lang}</language>${items
      .filter(({ age }) => started - age * hour <= now)
      .map(item)
      .join('')}</channel></rss>`
}

const aiAddress = 'https://ai.demo.example/v1'
const noWeb = () =>
  new UserError(
    'The demo has no connection to the web. The full app has one, see Settings, Demo.',
    501,
  )
/** Shows that they can be chosen, although nothing leaves the demo. */
export const cloudId = 'demo'

/** The demo has an AI from the start, so that nobody has to connect one. */
async function connectAi(context: Context): Promise<void> {
  const connection = {
    id: 'demo',
    provider: 'custom',
    name: 'Demo AI',
    baseUrl: aiAddress,
  }
  const role = (model: string) => ({ connection: 'demo', model })
  const roles = { texts: role('demo-small'), chat: role('demo-large') }
  await saveValue(context, 'secret:ai', { connections: [connection], roles })
}

/** What the AI made of an article. */
async function rewrite(
  db: Db,
  id: string,
  text: NonNullable<DemoItem['ai']>,
  at: number,
): Promise<void> {
  const { title = null, excerpt = null, content = null, reason = null } = text
  await db.run(
    `INSERT OR REPLACE INTO ai_texts (user_id, article_id, title, excerpt, content, reason, model, prompt, content_model, content_prompt, created_at)
      VALUES ('local', ?, ?, ?, ?, ?, 'demo-small', ?, ?, ?, ?)`,
    [
      ...[id, title, excerpt, content, reason],
      'Rewrite titles from other languages into English, concise and natural. Replace clickbait with a plain title that gives the point away. Use only facts from the article.',
      content && 'demo-small',
      content && 'Rewrite the article in English. Do not translate word by word.',
      at,
    ],
  )
}

/** Texts that the AI wrote, and what someone read in the last days. */
async function readBefore(
  client: Client,
  db: Db,
  find: (title: string) => string | undefined,
  now: number,
): Promise<void> {
  const read: string[] = []
  for (const { items, host } of feeds)
    for (const [index, { title, ai, age, before }] of items.entries()) {
      const id = find(title)
      if (!id || before) continue
      if (ai) await rewrite(db, id, ai, now - age * hour + 120_000)
      if (age <= 14) continue
      read.push(id)
      if ((index * 0.37) % 1 < (interest[host] ?? 0))
        await db.run(
          `INSERT INTO marks (user_id, article_id, opened_at, seconds, updated_at) VALUES ('local', ?, ?, ?, ?)
            ON CONFLICT DO UPDATE SET opened_at = excluded.opened_at, seconds = excluded.seconds`,
          [id, now - (age - 3) * hour, 40 + ((index * 61) % 190), now],
        )
    }
  await client.call('articles.mark', { ids: read, read: true })
}

/** Changes with everything that the outlets send, also with the addresses of their photos. */
export const content = hashId(
  JSON.stringify(
    feeds.map((feed) => [feedUrl(feed.host), rss(feed, 0, Number.POSITIVE_INFINITY), feed]),
  ),
)

/** What all ages in content.ts count from, and how far the clock of the engine is from the real one. */
interface Times {
  started: number
  clock: number
}

/** Someone reads an article, and then its outlet edits it. */
async function readEarly(client: Client, times: Times): Promise<void> {
  const { articles } = await client.call('articles.list', { limit: 100 })
  const titles = feeds.flatMap(({ items }) => items.flatMap(({ before }) => before?.title ?? []))
  for (const { id, title, feedId } of articles) {
    if (!titles.includes(title)) continue
    times.clock = -11 * hour
    await client.call('articles.mark', { ids: [id], read: true })
    await client.call('articles.track', { id, seconds: 50 })
    times.clock = -editedAge * hour
    await client.call('feeds.refresh', { id: feedId })
  }
}

const outlets = new Map(feeds.map((feed) => [feedUrl(feed.host), feed]))

/** The real engine, among invented outlets and with an invented AI. */
async function createDemo(db: Db, times: Times, pause: (ms: number) => Promise<unknown>) {
  const now = () => Date.now() + times.clock
  const http: Http = async (url) => {
    await pause(120)
    if (!new URL(url).hostname.endsWith('.example')) throw noWeb()
    const feed = outlets.get(url)
    // Only the articles have a page. A front page would lead to an icon that is not there.
    const isThere = feed || new URL(url).pathname !== '/'
    return {
      ok: Boolean(isThere),
      status: isThere ? 200 : 404,
      url,
      // The feeds of the demo send whole articles, so their websites have nothing to add.
      text: feed ? rss(feed, times.started, now()) : '',
      headers: new Headers(),
    }
  }
  return createEngine({
    db,
    http,
    host: {
      kind: 'browser',
      async fetch(url, init) {
        if (!url.startsWith(aiAddress)) throw noWeb()
        return demoAi(url, init, pause)
      },
      pictures: location.origin,
      clouds: { drive: { id: cloudId }, dropbox: { id: cloudId }, onedrive: { id: cloudId } },
    },
    now,
  })
}

/** Two weeks of invented news, read by the real engine. */
async function fill(engine: Engine, times: Times): Promise<void> {
  const { db, now } = engine.system
  const { started } = times
  const client = engine.client()
  const context = forUser(engine.system, 'local', 'owner')
  const list = feeds.map(({ title, host, folder }) => ({ title, url: feedUrl(host), folder }))
  await client.call('feeds.import', { opml: writeOpml(list, new Date(started)) })
  await client.call('rules.save', {
    kind: 'alert',
    name: 'Security flaws',
    spec: { terms: ['CVE'], maxPerDay: 3 },
  })

  // The visit before this one was yesterday evening, so there is something new.
  times.clock = -13 * hour
  await client.call('feeds.refresh', {})
  await client.call('home.visit', {})
  await readEarly(client, times)
  times.clock = 0
  await client.call('feeds.refresh', {})
  await db.run('UPDATE articles SET fetched_at = published_at + 60000')

  const articles = await db.all<{ id: string; title: string }>('SELECT id, title FROM articles')
  const idOf = new Map(articles.map(({ id, title }) => [title, id]))
  const find = (title: string) => idOf.get(title)
  await connectAi(context)
  await client.call('settings.update', { ai: { language: 'English' }, list: { image: true } })
  await readBefore(client, db, find, now())
  await db.run('UPDATE subscriptions SET added_at = ?', [now() - 40 * 24 * hour])
  const library = find('The library that stays open until midnight')
  const cluster = find('What we learned from moving 400 services to one cluster')
  if (library) await client.call('articles.mark', { ids: [library], bookmarked: true })
  if (cluster) {
    await client.call('articles.mark', { ids: [cluster], bookmarked: true })
    await client.call('articles.note', {
      id: cluster,
      text: 'Show this to the team before we plan the move.\n\n- [ ] Quotas per service\n- [ ] Who owns the database?',
    })
  }
  await client.call('summaries.create', { period: 'day' })
  // The summary of today is there already, so the schedule begins tomorrow.
  const { timeZone } = await client.call('settings.get', {})
  const date = new Intl.DateTimeFormat('sv-SE', { timeZone, dateStyle: 'short' }).format(now())
  await saveValue(context, 'device:digests', { date, failures: 0, isDone: true })
}

/** The tables whose times count from the same moment as the news. */
const moving = ['feeds', 'articles', 'versions', 'marks', 'gone']

/** Between two visits, the time of the demo stands still. After a week, nobody would read its news otherwise. */
async function moveTimes(db: Db, by: number): Promise<void> {
  const columns = await db.all<{ place: string; time: string }>(
    `SELECT t.value AS place, c.name AS time FROM json_each(?) t, pragma_table_info(t.value) c
      WHERE c.name = 'at' OR c.name GLOB '*_at'`,
    [JSON.stringify(moving)],
  )
  // Zero stands for never, and one for a bookmark that a rule has set.
  await db.batch(
    columns.map(({ place, time }) => ({
      sql: `UPDATE ${place} SET ${time} = ${time} + ? WHERE ${time} > 1`,
      params: [by],
    })),
  )
}

/** Everything the first page asks for. A saved demo that cannot answer is of no use. */
const isAlive = (client: Client) =>
  Promise.all([
    client.call('settings.get', {}),
    client.call('plugins.list', {}),
    client.call('feeds.list', {}),
    client.call('home.get', {}),
    client.call('articles.list', { limit: 20 }),
  ])

export interface Demo {
  client: Client
  /** The moment that all ages count from. It belongs to the database and is kept with it. */
  times: Times
  /** Fills an empty database with invented news. */
  fill(): Promise<void>
  /** Loads everything on the screen again. */
  renew(): void
  /** Lets the engine work from now on, once a minute. */
  run(): void
}

/** The demo on an empty database, or on one that was kept. */
export async function openDemo(db: Db, kept?: Pick<Kept, 'started' | 'saved'>): Promise<Demo> {
  const pause = kept ? Math.max(0, Date.now() - kept.saved) : 0
  const times = { started: kept ? kept.started + pause : Date.now(), clock: 0 }
  let isRunning = false
  // The answers take as long as real ones, but nobody waits for them before there is something to see.
  const engine = await createDemo(db, times, async (ms) => isRunning && wait(ms))
  const client = engine.client()
  if (kept) {
    await moveTimes(db, pause)
    await isAlive(client)
  }
  const { changed } = forUser(engine.system, 'local', 'owner')
  const tick = () => void (document.hidden || engine.tick().catch(() => {}))
  return {
    client,
    times,
    fill: () => fill(engine, times),
    renew: () =>
      changed(
        'articles',
        'lists',
        'feeds',
        'rules',
        'notices',
        'summaries',
        'settings',
        'connections',
        'chats',
        'ai',
      ),
    run() {
      isRunning = true
      setInterval(tick, 60_000)
      tick()
    },
  }
}
