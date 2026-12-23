import {
  type Client,
  createEngine,
  type Db,
  forUser,
  type Host,
  type Http,
  type Value,
} from '@flugpost/core'
import sqlite from '@sqlite.org/sqlite-wasm'
import { type Platform, setPlatform, web } from '../../app/platform.ts'
import { look } from '../../app/theme.ts'
import { type DemoItem, demoBriefing, demoSummary, feeds } from './content.ts'

const photos = import.meta.glob<string>('./photos/*.webp', { eager: true, import: 'default' })
const photo = (name: string) =>
  new URL(photos[`./photos/${name}.webp`] ?? '', document.baseURI).href
const hour = 3_600_000

const safe = (text: string) => text.replace(/&/g, '&amp;').replace(/</g, '&lt;')
const slug = (text: string) =>
  encodeURIComponent(
    text
      .toLowerCase()
      .replace(/[\s/?#]+/g, '-')
      .slice(0, 60),
  )
const block = (text: string) => (text.startsWith('<') ? text : `<p>${text}</p>`)

const feedUrl = (host: string) => `https://${host}/feed`

/** What a feed offers at a certain time. `started` is the moment that all ages in content.ts count from. */
function rss(
  { title, host, lang, items }: (typeof feeds)[number],
  started: number,
  now: number,
): string {
  const item = ({ age, title, photo: image, text, author }: DemoItem) => `<item>
    <title>${safe(title)}</title><guid isPermaLink="false">${host}/${safe(title)}</guid>
    <link>https://${host}/${slug(title)}</link><pubDate>${new Date(started - age * hour).toUTCString()}</pubDate>
    ${author ? `<dc:creator>${safe(author)}</dc:creator>` : ''}
    ${image ? `<media:content url="${safe(photo(image))}" medium="image"/>` : ''}
    <description><![CDATA[${text[0]}]]></description>
    <content:encoded><![CDATA[${text.map(block).join('')}]]></content:encoded></item>`
  return `<?xml version="1.0"?><rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">
    <channel><title>${safe(title)}</title><link>https://${host}/</link><language>${lang}</language>${items
      .filter(({ age }) => started - age * hour <= now)
      .map(item)
      .join('')}</channel></rss>`
}

async function openMemory(): Promise<Db> {
  const lib = await sqlite()
  const db = new lib.oo1.DB(':memory:')
  const all = (sql: string, params: Value[] = []) =>
    db.exec({
      sql,
      bind: params.length > 0 ? params : undefined,
      rowMode: 'object',
      returnValue: 'resultRows',
    })
  return {
    all: async (sql, params) => all(sql, params) as never[],
    async run(sql, params) {
      all(sql, params)
    },
    async batch(statements) {
      db.transaction(() => {
        for (const { sql, params } of statements) all(sql, params)
      })
    },
  }
}

const wait = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms))

type Message = {
  role: string
  content?: string | null
  tool_calls?: { function: { arguments: string } }[]
}

/** Stands in for an AI service, so the demo can show those parts without sending anything anywhere. */
function demoAi(now: () => number): Host['fetch'] {
  const cite = (template: string, listing: string) =>
    template.replace(/\s*\{\{(.+?):(.+?)\}\}/g, (_, outlet: string, start: string) => {
      const number = listing.match(
        new RegExp(
          `\\[(\\d+)\\] ${outlet.replace(/[&]/g, '\\$&')}: ${start.replace(/[()]/g, '\\$&')}`,
        ),
      )?.[1]
      return number ? ` [${number}]` : ` ${outlet}`
    })

  const talk = (
    messages: Message[],
  ): { text?: string; run?: { command: string; input: object } } => {
    const last = messages.at(-1)
    const question = (messages.findLast(({ role }) => role === 'user')?.content ?? '').toLowerCase()
    const result = last?.role === 'tool' ? (last.content ?? '') : undefined
    if (/alert me|benachrichtig/.test(question)) {
      if (!result)
        return {
          run: {
            command: 'rules.save',
            input: {
              kind: 'alert',
              name: 'Linux security',
              spec: { terms: ['Linux', 'CVE', 'kernel'], maxPerDay: 2 },
            },
          },
        }
      return {
        text: 'Done. You get an alert when an article mentions Linux, CVE or kernel, at most twice a day. You can change it under Settings, Notifications.',
      }
    }
    if (/dark|light mode|theme/.test(question)) {
      if (!result)
        return {
          run: {
            command: 'settings.update',
            input: { mode: /light/.test(question) ? 'light' : 'dark' },
          },
        }
      return {
        text: result.includes('said no')
          ? 'All right, nothing was changed.'
          : 'Done, the appearance is changed.',
      }
    }
    if (/hardly|drop|unsubscribe/.test(question)) {
      if (!result) return { run: { command: 'stats.reading', input: {} } }
      return {
        text: 'You have opened nothing from **Cluster Notes** and **Night Desk** so far, but the demo only knows today. After two weeks of reading, Statistics under Feeds shows which feeds are worth your time.',
      }
    }
    if (/astronomy|add a/.test(question)) {
      if (!result)
        return { run: { command: 'discover.browse', input: { topic: 'Space', language: 'en' } } }
      return {
        text: 'In the full app I would look through the well-known feeds about space and add one for you. The demo has no connection to the web, so nothing was added.',
      }
    }
    if (/outlet|compare|differ/.test(question)) {
      if (!result)
        return { run: { command: 'articles.list', input: { query: 'night trains', limit: 10 } } }
      return {
        text: `Both agree on the facts: eleven cities, a start in March, beds from 49 euros.\n\n- **Hafenpost** tells it as a return and asks if the lines will last. Its open question is the track fees.\n- **Meridian** compares prices. On 31 of 40 dates a flight was cheaper than the cheapest bed, but with a hotel night the train wins on 36.\n\nOnly Meridian mentions that the price of 49 euros applies to every fifth bed.`,
      }
    }
    if (/today|happened|new|know/.test(question)) {
      if (!result) return { run: { command: 'articles.list', input: { limit: 20 } } }
      const id = (title: string) => {
        const at = result.indexOf(title)
        return result.slice(0, at).match(/"id":"([^"]+)"[^{}]*$/)?.[1]
      }
      const link = (title: string, text: string) => {
        const found = id(title)
        return found ? `[${text}](article:${found})` : text
      }
      return {
        text: `Three things stand out:\n\n1. ${link('Flaw in a popular image library', 'A flaw in a popular image library')} is already used in attacks. If you run a server that creates thumbnails, update it today.\n2. ${link('Night trains return', 'Night trains return')} to eleven European cities in March. Tickets go on sale on 12 January.\n3. ${link('Coffee prices reach', 'Coffee')} costs more than at any time since 1986.`,
      }
    }
    return {
      text: 'This demo answers only a few questions, because no real AI is connected. Try "What happened today that I should know?" or "Alert me about security flaws in Linux, at most twice a day." In the full app you connect the AI of your choice.',
    }
  }

  return async (url, init) => {
    if (url.endsWith('/models'))
      return Response.json({ data: [{ id: 'demo-small' }, { id: 'demo-large' }] })
    const body = JSON.parse(String(init?.body)) as {
      messages: Message[]
      tools?: unknown[]
      stream?: boolean
    }
    const system = body.messages[0]?.content ?? ''
    const user = body.messages.at(-1)?.content ?? ''
    let text = ''
    let run: { command: string; input: object } | undefined
    if (body.tools) ({ text = '', run } = talk(body.messages))
    else if (system.startsWith('You prepare news')) text = '[]'
    else if (system.startsWith('You brief')) text = cite(demoBriefing, user)
    else if (system.startsWith('You write a news summary')) text = cite(demoSummary, user)
    else if (/main points/.test(system))
      text = JSON.stringify({
        text: 'The demo has no real AI, so this text is always the same.\n\n- In the full app, the main points of the article appear here.\n- The original stays one click away.\n- "Compare" shows what was changed.',
      })
    else
      text = JSON.stringify({
        text: 'The demo has no real AI, so this text is always the same. In the full app, your version of the article appears here: shorter, simpler or in another language. The original stays one click away, and "Compare" shows what was changed.',
      })
    await wait(run ? 500 : 900)
    const usage = {
      prompt_tokens: Math.round((system.length + user.length) / 4),
      completion_tokens: Math.round(text.length / 4),
    }
    const calls = run && [
      { index: 0, id: `call-${now()}`, function: { name: 'run', arguments: JSON.stringify(run) } },
    ]
    if (!body.stream)
      return Response.json({ choices: [{ message: { content: text, tool_calls: calls } }], usage })
    const chunks = calls
      ? [{ tool_calls: calls }]
      : (text.match(/[\s\S]{1,14}/g) ?? []).map((content) => ({ content }))
    const encoder = new TextEncoder()
    return new Response(
      new ReadableStream({
        async start(controller) {
          for (const delta of chunks) {
            controller.enqueue(
              encoder.encode(`data: ${JSON.stringify({ choices: [{ delta }] })}\n\n`),
            )
            await wait(18)
          }
          controller.enqueue(
            encoder.encode(`data: ${JSON.stringify({ choices: [], usage })}\n\ndata: [DONE]\n\n`),
          )
          controller.close()
        },
      }),
      { headers: { 'Content-Type': 'text/event-stream' } },
    )
  }
}

const platform: Platform = { ...web, kind: 'demo' }

/** The whole app in one browser window: the real engine with a database in memory and invented outlets. */
export async function startDemo(): Promise<Client> {
  setPlatform(platform)
  const started = Date.now()
  let clock = 0
  const now = () => Date.now() + clock
  const outlets = new Map(feeds.map((feed) => [feedUrl(feed.host), feed]))
  const http: Http = async (url) => {
    await wait(120)
    const feed = outlets.get(url)
    if (!feed) throw new Error('The demo has no connection to the web.')
    return { ok: true, status: 200, url, text: rss(feed, started, now()), headers: new Headers() }
  }
  const db = await openMemory()
  const engine = await createEngine({
    db,
    http,
    host: { kind: 'browser', fetch: demoAi(now) },
    now,
  })
  const client = engine.client()
  // The database starts empty with every visit, so the look comes from the address or the last visit.
  const address = new URLSearchParams(location.search)
  const { theme, mode } = look.get()
  await client.call('settings.update', { theme: address.get('theme') ?? theme, mode })
  if (address.has('empty')) return client

  const context = forUser(engine.system, 'local', 'owner')
  const outlines = [...Map.groupBy(feeds, ({ folder }) => folder)]
    .map(
      ([folder, list]) =>
        `<outline text="${folder}">${list.map(({ title, host }) => `<outline type="rss" text="${safe(title)}" xmlUrl="${feedUrl(host)}"/>`).join('')}</outline>`,
    )
    .join('')
  await client.call('feeds.import', { opml: `<opml version="2.0"><body>${outlines}</body></opml>` })
  await client.call('rules.save', {
    kind: 'alert',
    name: 'Security flaws',
    spec: { terms: ['CVE'], maxPerDay: 3 },
  })

  // The visit before this one was yesterday evening, so there is something new.
  clock = -13 * hour
  await client.call('feeds.refresh', {})
  await client.call('home.visit', {})
  clock = 0
  await client.call('feeds.refresh', {})
  await db.run('UPDATE articles SET fetched_at = published_at + 60000')

  const { articles } = await client.call('articles.list', { limit: 200 })
  const find = (title: string) => articles.find((article) => article.title === title)?.id
  const connection = {
    id: 'demo',
    provider: 'custom',
    name: 'Demo AI',
    baseUrl: 'https://ai.demo.example/v1',
  }
  const role = (model: string) => ({ connection: 'demo', model })
  await db.run(
    "INSERT OR REPLACE INTO settings (user_id, key, value, updated_at) VALUES ('local', 'secret:ai', ?, ?)",
    [
      JSON.stringify({
        connections: [connection],
        roles: { texts: role('demo-small'), chat: role('demo-large'), decisions: undefined },
      }),
      now(),
    ],
  )
  await client.call('settings.update', { ai: { language: 'English' }, list: { image: true } })
  for (const { items } of feeds)
    for (const { title, ai, age } of items) {
      const id = find(title)
      if (!id) continue
      if (ai)
        await db.run(
          `INSERT OR REPLACE INTO ai_texts (user_id, article_id, title, excerpt, content, reason, model, prompt, content_model, content_prompt, created_at)
            VALUES ('local', ?, ?, ?, ?, ?, 'demo-small', ?, ?, ?, ?)`,
          [
            id,
            ai.title ?? null,
            ai.excerpt ?? null,
            ai.content ?? null,
            ai.reason ?? null,
            'Rewrite titles from other languages into English, concise and natural. Replace clickbait with a plain title that gives the point away. Use only facts from the article.',
            ai.content ? 'demo-small' : null,
            ai.content ? 'Rewrite the article in English. Do not translate word by word.' : null,
            now() - age * hour + 120_000,
          ],
        )
      if (age > 14) await client.call('articles.mark', { ids: [id], read: true })
    }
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
  context.changed('articles', 'feeds', 'settings', 'ai')
  setInterval(() => void engine.tick().catch(() => {}), 60_000)
  void engine.tick()
  return client
}
