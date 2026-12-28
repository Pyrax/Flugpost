import type { HttpOptions } from '../src/http.ts'
import { type Host, ShutOutError } from '../src/index.ts'
import { readNames } from '../src/newsfiles/names.ts'
import { unpack } from '../src/newsfiles/pack.ts'
import { closed, clouds, connect, type Device, type Dropbox } from './pair.ts'
import { createDropbox } from './services.ts'
import { type Item, rss, setup } from './setup.ts'

export const site = (title: string) => `https://site.example/${encodeURIComponent(title)}`
export const teaser = (title: string) => `<p>${title}, part 1. Only the start is in the feed.</p>`
/** What the website has. */
export const page = (title: string, more = '') =>
  `<html><head><title>${title}</title></head><body><article><h1>${title}</h1>${[1, 2, 3]
    .map(
      (part) =>
        `<p>${title}, part ${part}. ${part === 1 ? 'Only the start is in the feed.' : ''} ${`It goes on with ${part} more words, as articles do. `.repeat(6)}</p>`,
    )
    .join('')}${more && `<p>${more}</p>`}</article></body></html>`

/** Several devices with the same feed, and a storage where they meet. */
export async function fleet(...titles: string[]) {
  const dropbox = createDropbox()
  const items: Item[] = []
  const pages: Record<string, string> = {}
  const publish = (...titles: string[]) => {
    for (const title of titles) {
      items.unshift({ title, text: teaser(title) })
      pages[site(title)] = page(title)
    }
    pages[closed] = rss('Closed', items)
  }
  publish(...titles)
  const devices: Device[] = []
  /** All that goes into the storage or comes from it, and how large it is. */
  const moves: Move[] = []
  /** Devices for which the website of the articles gives no answer. */
  const offline = new Set<Device>()
  /** Whether there is room for a file. */
  const room = { for: (_name: string, _size: number) => true }
  /** What everyone waits for before a file comes. */
  const line = { wait: async (_name: string) => {} }
  const ask = (device: () => Device | undefined, url: string, options: HttpOptions = {}) => {
    const way = /files\/(upload|download)$/.exec(url)?.[1] as Move['way'] | undefined
    if (!way) return dropbox.http(url, options)
    const { path } = JSON.parse(options.headers?.['Dropbox-API-Arg'] ?? '{}') as { path: string }
    const [name = '', file] =
      way === 'upload'
        ? [path.slice(1), { text: options.body ?? '' }]
        : ([...dropbox.files].find(([, { id }]) => path === `id:${id}`) ?? [])
    const size = file?.text.length ?? 0
    if (way === 'upload' && !room.for(name, size)) {
      const text = '{"error_summary": "path/insufficient_space/"}'
      return Promise.resolve({ ok: false, status: 409, url, text, headers: new Headers() })
    }
    moves.push({ device: device(), way, name, size })
    const answer = dropbox.http(url, options)
    return answer && line.wait(name).then(() => answer)
  }
  let minutes = 0
  const join = async (kind: Host['kind'], host: Partial<Host> = {}, shutOut: string[] = []) => {
    const isShutOut = (url: string) =>
      kind === 'browser' || shutOut.some((address) => url === address)
    let device: Device | undefined
    const joined = await setup(pages, { kind, clouds, ...host }, (url, options) => {
      const answer = ask(() => device, url, options)
      if (device && offline.has(device) && url.includes('site.example'))
        return Promise.reject(new Error('no answer'))
      if (answer || !isShutOut(url)) return answer
      return kind === 'browser'
        ? Promise.reject(new ShutOutError(url))
        : Promise.resolve({ ok: false, status: 403, url, text: '', headers: new Headers() })
    })
    device = joined
    joined.pass(minutes)
    // Otherwise the same websites are asked for pictures.
    await joined.client.call('settings.update', { previews: false })
    if (devices.length === 0) await joined.client.call('feeds.add', { url: closed })
    await connect(joined, dropbox)
    devices.push(joined)
    return joined
  }
  /** The time passes for all, and some of them do what they do every minute. */
  const live = async (count: number, ...some: Device[]) => {
    for (let minute = 0; minute < count; minute++) {
      minutes++
      for (const device of devices) device.pass(1)
      for (const { engine } of some.length > 0 ? some : devices) await engine.tick()
    }
  }
  const wait = (count: number) => {
    minutes += count
    for (const device of devices) device.pass(count)
  }
  const moved = (way: Move['way'], kind: string, device?: Device) =>
    moves.filter(
      (move) => move.way === way && move.name.endsWith(kind) && (!device || move.device === device),
    )
  return { dropbox, pages, items, publish, join, live, wait, moves, moved, room, line, offline }
}

interface Move {
  device?: Device
  way: 'upload' | 'download'
  name: string
  size: number
}

export const bundlesIn = ({ files }: Dropbox) =>
  readNames([...files.keys()].map((name) => ({ id: name, name }))).bundles
/** What the indexes of all devices say, file by file. */
export const indexesIn = (dropbox: Dropbox) =>
  Promise.all(
    bundlesIn(dropbox).map(async ({ index }) =>
      unpack('index', dropbox.files.get(index?.name ?? '')?.text ?? ''),
    ),
  )
export const idsIn = async (dropbox: Dropbox) =>
  (await indexesIn(dropbox)).flatMap((entries) => (entries ?? []).map(([id]) => id))
export const find = async ({ client }: Device, title: string) => {
  const { articles } = await client.call('articles.list', { limit: 200 })
  const id = articles.find((one) => one.title === title)?.id
  if (!id) throw new Error(`${title} is missing`)
  return client.call('articles.get', { id })
}
export const visits = (devices: Device[], address: string) =>
  devices.flatMap(({ requests }) => requests.filter(({ url }) => url === address)).length

export const deviceNames = async ({ engine }: Device) =>
  (
    await engine.system.db.all<{ id: string }>(
      "SELECT value ->> '$' AS id FROM settings WHERE key = 'device:id'",
    )
  ).map(({ id }) => id)
