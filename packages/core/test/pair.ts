import { forUser } from '../src/context.ts'
import { type Host, ShutOutError } from '../src/index.ts'
import { shareNews } from '../src/newsfiles/index.ts'
import { type Piece, readNames } from '../src/newsfiles/names.ts'
import { createDropbox } from './services.ts'
import { setup } from './setup.ts'

export const clouds: Host['clouds'] = { dropbox: { id: 'dropbox-id' } }
export const closed = 'https://closed.example/feed'
export const quiet = 'https://quiet.example/feed'
export const open = 'https://open.example/feed'

export type Dropbox = ReturnType<typeof createDropbox>
export type Device = Awaited<ReturnType<typeof setup>>

export async function connect({ client }: Device, dropbox: Dropbox) {
  const { url } = await client.call('sync.startCloud', { kind: 'dropbox' })
  dropbox.open(url)
  await client.call('sync.finishCloud', { kind: 'dropbox', code: dropbox.code })
  await client.call('sync.now', {})
}

/** A phone that reads every website, and a browser that only may read the open one. */
export async function pair(pages: Record<string, string>, host: Partial<Host> = {}) {
  const dropbox = createDropbox()
  const phone = await setup(pages, { kind: 'phone', clouds, ...host }, (url, options) =>
    dropbox.http(url, options),
  )
  const browser = await setup(
    pages,
    { kind: 'browser', clouds },
    (url, options) =>
      dropbox.http(url, options) ??
      (url.startsWith('https://open.example/') ? undefined : Promise.reject(new ShutOutError(url))),
  )
  /** Both do what they do every minute, for so many minutes. */
  const live = async (minutes: number, ...devices: Device[]) => {
    for (let minute = 0; minute < minutes; minute++) {
      for (const device of [phone, browser]) device.pass(1)
      for (const { engine } of devices) await engine.tick()
    }
  }
  const news = () => [...dropbox.files.keys()].filter((name) => name.endsWith('.news'))
  return { dropbox, phone, browser, live, news }
}

/** What a device does for the news alone, without the sync that comes before it. */
export const share = ({ engine }: Device) => shareNews(forUser(engine.system, 'local'))
export const refresh = ({ client }: Device) => client.call('feeds.refresh', {})
export const namesIn = ({ files }: Dropbox) =>
  readNames([...files.keys()].map((name) => ({ id: name, name })))
export const piecesIn = (dropbox: Dropbox): Piece[] =>
  namesIn(dropbox).pieces.toSorted((a, b) => a.to - b.to)
/** Random letters, because others would take next to no room. */
export const long = (words: number) =>
  Array.from({ length: words }, () => Math.random().toString(36).slice(2, 9)).join(' ')
