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
export async function startClient(): Promise<Client> {
  'background only'
  const { tick, prune, client } = await start()
  let isVisible = true
  const work = () => {
    if (isVisible) void tick().catch((error) => console.error('Flugpost:', error))
  }
  listen('resume', () => {
    isVisible = true
    work()
  })
  listen('pause', () => {
    isVisible = false
  })
  setTimeout(work, 1500)
  setInterval(work, minute)
  setTimeout(() => void prune().catch(() => {}), minute)
  return client()
}

/** One round of work while the app is closed, with a notification for everything that is new. */
export async function workInBackground(): Promise<void> {
  'background only'
  const { tick, client } = await start()
  await tick()
  await notify(client())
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
