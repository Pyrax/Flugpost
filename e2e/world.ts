import type { BrowserContext } from '@playwright/test'
import { createEngine, type Http } from '../packages/core/src/index.ts'
import { openNodeDb } from '../packages/core/src/sqlite-node.ts'

/** A feed with some articles, each a title and a text. */
export const rss = (title: string, articles: [string, string][]) =>
  `<?xml version="1.0"?><rss version="2.0"><channel><title>${title}</title><link>https://${title.toLowerCase()}.example/</link>${articles
    .map(
      ([name, text], index) =>
        `<item><title>${name}</title><guid>${name}</guid><link>https://${title.toLowerCase()}.example/${index}</link>
        <pubDate>${new Date(Date.now() - (index + 1) * 3_600_000).toUTCString()}</pubDate><description>${text}</description></item>`,
    )
    .join('')}</channel></rss>`

interface Website {
  body: string
  /** Whether it lets pages of others read it. */
  isOpen: boolean
  status?: number
}

interface Request {
  method?: string
  headers?: Record<string, string>
  body?: string
}
interface Answer {
  status: number
  text: string
}

/** The folder of Flugpost in a Dropbox. It knows everyone who has a code. */
function createDropbox() {
  const files = new Map<string, { text: string; rev: string }>()
  let last = 0
  const json = (value: unknown, status = 200): Answer => ({ status, text: JSON.stringify(value) })
  const answer = (url: string, { headers = {}, body = '' }: Request): Answer => {
    const { pathname } = new URL(url)
    if (pathname === '/oauth2/token')
      return json({ access_token: 'key', refresh_token: 'again', expires_in: 14_400 })
    const find = (name: string) =>
      Object.entries(headers).find(([key]) => key.toLowerCase() === name)?.[1]
    if (find('authorization') !== 'Bearer key') return json({}, 401)
    const { path = '' } = JSON.parse(find('dropbox-api-arg') ?? body)
    const name = path.replace(/^\//, '')
    if (pathname.endsWith('/list_folder')) {
      const entries = [...files].map(([name, { rev }]) => ({ '.tag': 'file', id: name, name, rev }))
      return json({ entries, cursor: '', has_more: false })
    }
    if (pathname.endsWith('/upload')) files.set(name, { text: body, rev: String(++last) })
    if (pathname.endsWith('/delete_v2')) files.delete(name)
    if (!pathname.endsWith('/download')) return json({})
    const file = files.get(name)
    return file ? { status: 200, text: file.text } : json({}, 409)
  }
  return { files, answer }
}

/** Websites and a Dropbox that exist only for one test. Everything else gives no answer. */
export async function openWorld(context: BrowserContext) {
  const websites = new Map<string, Website>()
  const { files, answer } = createDropbox()
  const isDropbox = (url: string) => /^https:\/\/(api|content)\.dropboxapi\.com\//.test(url)
  const open = { 'access-control-allow-origin': '*', 'access-control-allow-headers': '*' }

  await context.route(/^https?:\/\/(?!localhost)/, async (route) => {
    const request = route.request()
    const url = request.url()
    if (isDropbox(url)) {
      const sent = { headers: await request.allHeaders(), body: request.postData() ?? '' }
      const { status, text } =
        request.method() === 'OPTIONS' ? { status: 204, text: '' } : answer(url, sent)
      return route.fulfill({ status, headers: open, body: text })
    }
    const website = websites.get(url)
    if (!website) return route.abort('namenotresolved')
    await route.fulfill({
      // Without any word about it, Playwright would let every page in.
      headers: website.isOpen ? open : { 'access-control-allow-origin': new URL(url).origin },
      contentType: 'application/rss+xml',
      status: website.status ?? 200,
      body: website.body,
    })
  })

  /** Flugpost on a phone of the same person, which may read all websites. */
  const openPhone = async () => {
    const http: Http = async (url, options = {}) => {
      const website = websites.get(url)
      const { status, text } = isDropbox(url)
        ? answer(url, options)
        : { status: website ? (website.status ?? 200) : 404, text: website?.body ?? '' }
      return { ok: status < 300, status, url, text, headers: new Headers() }
    }
    const fetch = async () => new Response('{}', { status: 500 })
    let ahead = 0
    const engine = await createEngine({
      db: openNodeDb(':memory:'),
      http,
      now: () => Date.now() + ahead,
      host: { kind: 'phone', fetch, clouds: { dropbox: { id: 'nobody' } } },
    })
    const client = engine.client()
    await client.call('sync.startCloud', { kind: 'dropbox' })
    await client.call('sync.finishCloud', { kind: 'dropbox', code: 'code' })
    /** What the phone does in the background, some minutes later than the last time. */
    const goOn = async () => {
      ahead += 5 * 60_000
      await engine.tick()
    }
    return { client, tick: engine.tick, goOn }
  }
  return { websites, files, openPhone }
}
