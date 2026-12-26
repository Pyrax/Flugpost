import { createEngine, type Engine, type Host } from '@flugpost/core'
import { answerFor, type Question, type Reply } from '@flugpost/core/apart'
import { first } from '@flugpost/core/db'
import { migrations } from '@flugpost/core/schema'
import { openDrawer } from './database.ts'
import { fetchHere, http } from './http.ts'
import { joinTabs } from './tabs.ts'

/** The engine of a page that needs no server, in a worker, because only there a browser gives it a lasting database. */
export type ToPage =
  | Reply
  | { renew: true }
  /** Another tab that is asleep has the files. */
  | { blocked: true }
  | { broken: string }
export type FromPage =
  | Question
  /** Whether someone sees this page. `isPhone` is for browsers that put a page to sleep when nobody does. */
  | { isSeen: boolean; isPhone: boolean }

const minute = 60_000
const say = (message: ToPage) => postMessage(message)

const { db, open, close } = openDrawer()

/** A phone can stop this page at any moment and let it go on hours later. Then websites are not to blame for silence. */
let beat = Date.now()
let stoodStillAt = 0
function feel(): void {
  const now = Date.now()
  if (now - beat > 5000) stoodStillAt = now
  beat = now
}
setInterval(feel, 1000)

const host: Host = {
  kind: 'browser',
  fetch: fetchHere,
  clouds: __CLOUDS__,
  async wasAway(since) {
    feel()
    return stoodStillAt >= since
  },
}

let engine: Promise<Engine> | undefined
/** Whether the person has changed something that their other devices do not know yet. */
let isAhead = false
let cleanedAt = Date.now()

async function start(): Promise<Engine> {
  // A tab that was opened without a connection can be older than the one that had the database before.
  const known = await first<{ version: number }>(
    db,
    'SELECT max(version) AS version FROM schema_version',
  ).catch(() => undefined)
  if ((known?.version ?? 0) > migrations.length) {
    say({ renew: true })
    throw new Error('This page is older than your data. Load it again.')
  }
  const engine = await createEngine({ db, host, http })
  engine.client().subscribe((event) => {
    if (event.type === 'changed' && event.userId && !event.topics.includes('settings'))
      isAhead = true
  })
  return engine
}

let answer: ((question: Question) => Promise<void>) | undefined

const tabs = joinTabs({
  async lead(mayGoOn, block) {
    if (!(await open(mayGoOn, block))) return undefined
    const isBack = Boolean(engine)
    engine ??= start()
    answer ??= answerFor(engine, tabs.reply)
    const { emit } = (await engine).system
    // Another tab may have changed anything in the meantime.
    if (isBack) emit({ type: 'changed', topics: ['articles', 'lists', 'feeds', 'settings'] })
    void work()
    return (question) => void answer?.(question)
  },
  rest: close,
  tell: say,
  renew: () => say({ renew: true }),
  block: () => say({ blocked: true }),
  fail: (error) => say({ broken: error instanceof Error ? error.message : String(error) }),
})

/** Looks for news and does everything else that is due. */
async function work(): Promise<void> {
  if (!tabs.isLeading() || !engine) return
  const { tick, prune } = await engine
  await tick().catch(() => {})
  if (Date.now() - cleanedAt < 24 * 60 * minute) return
  cleanedAt = Date.now()
  await prune().catch(() => {})
}
setInterval(work, minute)
// The first round comes when there is something to see.
setTimeout(work, 2000)
setTimeout(() => void engine?.then(({ prune }) => prune()).catch(() => {}), minute)
addEventListener('online', () => setTimeout(work, 1000))

/** What someone has read or bookmarked goes to their other devices as soon as they look away. */
async function handOver(): Promise<void> {
  if (!isAhead || !engine || !tabs.isLeading()) return
  const client = (await engine).client()
  const { kind, signedOut, limitedUntil = 0 } = await client.call('sync.state', {})
  if (!kind || signedOut || Date.now() < limitedUntil) return
  isAhead = false
  await client.call('sync.now', { isAsked: false })
}

const wait = (time: number) => new Promise<void>((done) => setTimeout(done, time))

let leftAt = Date.now()
async function look({ isSeen, isPhone }: { isSeen: boolean; isPhone: boolean }): Promise<void> {
  if (isSeen) {
    tabs.come()
    const pause = Date.now() - leftAt
    leftAt = Number.POSITIVE_INFINITY
    if (pause < 5 * minute || !engine) return
    // What changed on another device comes before the news.
    const client = (await engine).client()
    await client.call('sync.now', { isAsked: false }).catch(() => {})
    return work()
  }
  const left = Date.now()
  leftAt = left
  // What the page saves at this moment, such as a note that is not finished, arrives right after this.
  await wait(300)
  await Promise.race([handOver().catch(() => {}), wait(4000)])
  if (isPhone && leftAt === left) tabs.go()
}

addEventListener('message', ({ data }: MessageEvent<FromPage>) => {
  if ('isSeen' in data) void look(data)
  else tabs.ask(data)
})
