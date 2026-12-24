import { packFront } from '@flugpost/app/front'
import { type Client, createEngine, type Db, type Engine, type Host, isHeld } from '@flugpost/core'
import { ask, bridge, http, listen, stream } from './native.ts'
import { keep } from './phone.ts'

const db: Db = {
  all: (sql, params = []) => ask((native, done) => native.all(sql, JSON.stringify(params), done)),
  run: (sql, params = []) => db.batch([{ sql, params }]),
  batch: (statements) => ask((native, done) => native.batch(JSON.stringify(statements), done)),
}

const host: Host = {
  kind: 'phone',
  fetch: stream,
  clouds: __CLOUDS__,
  files: {
    read: async (folder, path) =>
      (await ask<string | null>((native, done) => native.readFile(folder, path, done))) ??
      undefined,
    write: (folder, path, content) =>
      ask((native, done) => native.writeFile(folder, path, content, done)),
    list: (folder) => ask((native, done) => native.listFiles(folder, done)),
  },
}

let engine: Promise<Engine> | undefined
const start = () => {
  engine ??= createEngine({ db, http, host })
  return engine
}

const minute = 60_000

/** The engine for the app on the screen. It looks for news every minute, as long as someone can see it. */
async function startClient(): Promise<Client> {
  'background only'
  const { tick, prune, client: open } = await start()
  const client = open()
  let isVisible = true
  const work = async () => {
    if (!isVisible) return
    await tick()
    await keepFront(client)
  }
  const tryWork = () => void work().catch(report)
  listen('resume', () => {
    isVisible = true
    tryWork()
  })
  listen('pause', () => {
    isVisible = false
    void keepFront(client).catch(report)
  })
  setTimeout(tryWork, 1500)
  setInterval(tryWork, minute)
  setTimeout(() => void prune().catch(() => {}), minute)
  return client
}

const report = (error: unknown) => console.error('Flugpost:', error)

/** Saves what the next start of the app shows in its very first frame. */
async function keepFront(client: Client): Promise<void> {
  const { text, photos } = await packFront(client)
  bridge().keepFront(text, JSON.stringify(photos))
}

/** The screens do not have to wait for the engine. Their first questions are answered as soon as it is there. */
export function earlyClient(): Client {
  let started: Promise<Client> | undefined
  const engine = () => {
    started ??= startClient()
    return started
  }
  return {
    call: (name, input) => engine().then((client) => client.call(name, input)),
    subscribe(listener) {
      let stop: (() => void) | undefined
      let isOver = false
      void engine().then(
        (client) => {
          if (!isOver) stop = client.subscribe(listener)
        },
        () => {},
      )
      return () => {
        isOver = true
        stop?.()
      }
    },
  }
}

/** One round of work while the app is closed, with a notification for everything that is new. */
export async function workInBackground(): Promise<void> {
  'background only'
  const { tick, client: open } = await start()
  const client = open()
  await tick()
  await notify(client)
  await keepFront(client)
}

const shownKey = 'flugpost:shown-notices'

async function notify(client: Client): Promise<void> {
  const [settings, notices] = await Promise.all([
    client.call('settings.get', {}),
    client.call('notices.list', { status: 'new' }),
  ])
  const { notifications, timeZone } = settings
  const { channels, enabled } = notifications
  if (!channels.includes('app')) return
  const shown = new Set((keep.read(shownKey) ?? '').split(' '))
  // What is held at night is not marked as shown, so it comes in the morning.
  const due = notices.filter(
    ({ id, kind }) => shown.has(id) || !isHeld(notifications, timeZone, Date.now(), kind),
  )
  for (const { id, kind, title, body, articleId, summaryId } of due.slice(0, 8)) {
    if (shown.has(id) || (kind === 'news' && !enabled)) continue
    const path = articleId
      ? `#/alerts/read/${encodeURIComponent(articleId)}`
      : summaryId
        ? `#/summaries/${encodeURIComponent(summaryId)}`
        : '#/unread'
    bridge().notify(JSON.stringify({ id, title, body, path, alert: kind === 'alert' }))
  }
  keep.write(shownKey, due.map(({ id }) => id).join(' '))
}
