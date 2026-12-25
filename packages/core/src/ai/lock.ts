import { syncNow } from '../connecting.ts'
import type { Context } from '../context.ts'
import { first } from '../db.ts'
import { freeHere, type Lock, lease, lockHere, takeLock } from '../locks.ts'
import { deviceId, readPlace } from '../places.ts'
import { isLeftAlone } from '../snapshot.ts'
import { hasOthers } from '../thinkers.ts'
import { isDoneIn } from '../turns.ts'

/**
 * What the AI does by itself, it does for all devices of a person: titles, short summaries and those on a schedule. So
 * only one device does it at a time. It first takes over what the others have written, and shares the rest that it wrote.
 * Alerts never wait for that, because each device tells of its own ones. Nor does anything that a person asks for.
 */
export interface Turn {
  /** Whether the AI may begin, or go on. The first question asks the other devices, so it comes when there is work. */
  isMine(): Promise<boolean>
  /** Whether something of the others came along, which may have done the work. */
  hasNews: boolean
}

const minute = 60_000
/** Nothing takes longer, unless an AI hangs. Then another device may have a try. */
const longest = 60 * minute
/** For a slow place. The next round has to come to its alerts. */
const patience = minute

export async function inOwnTurn<T>(context: Context, work: (turn: Turn) => Promise<T>): Promise<T> {
  let held: Held | 'busy' | 'alone' | undefined
  const turn: Turn = {
    hasNews: false,
    async isMine() {
      if (!held) {
        held = await takeTurn(context)
        if (typeof held === 'object' && held.isFar) {
          turn.hasNews = true
          await isDoneIn(syncNow(context, false), patience)
        }
      }
      return held === 'alone' || (held !== 'busy' && !held.isOver())
    },
  }
  try {
    return await work(turn)
  } finally {
    if (typeof held === 'object') await held.end()
  }
}

interface Held {
  /** Whether the lock is at another place, and what the others wrote as well. */
  isFar: boolean
  isOver(): boolean
  end(): Promise<void>
}

async function takeTurn(context: Context): Promise<Held | 'busy' | 'alone'> {
  const { now } = context
  if (!(await hasOthers(context))) return 'alone'
  const begin = now()
  const locks = await takeLocks(context)
  if (!locks) return 'busy'
  const { here, far } = locks
  const all = [here, far].filter((lock) => lock !== undefined)
  if (all.length === 0) return 'alone'
  /** When the others last heard of this device. A phone may sleep, and by then another one has the lock. */
  let beat = begin
  const isOver = () => now() - beat >= lease
  const renew = async () => {
    const time = now()
    if (isOver() || time - begin >= longest) return
    const answers = await Promise.all(all.map((lock) => lock.renew()))
    beat = answers.every(Boolean) ? time : Number.NEGATIVE_INFINITY
  }
  let renewing: Promise<void> | undefined
  const timer = setInterval(() => {
    renewing = renew().catch(() => {})
  }, 2 * minute)
  /** False when it takes too long. Then others look a little later for what is not there yet. */
  const share = async () =>
    !far ||
    isOver() ||
    !(await hasWritten(context, begin)) ||
    isDoneIn(syncNow(context, false), patience)
  const free = async () => {
    await renewing
    await Promise.all(all.map((lock) => lock.free()))
  }
  const end = async () => {
    const isShared = await share().finally(() => clearInterval(timer))
    // Otherwise it ends by itself.
    if (isShared && !isOver()) await isDoneIn(free(), patience)
  }
  return { isFar: Boolean(far), isOver, end }
}

/** A server has a lock of its own for the devices that sync with it, and may sync with a storage as well. */
async function takeLocks(context: Context): Promise<{ here?: Lock; far?: Lock } | undefined> {
  let here: Lock | undefined
  if (context.host.kind === 'server') {
    const device = await deviceId(context)
    if (!(await lockHere(context, device))) return undefined
    here = { renew: () => lockHere(context, device), free: () => freeHere(context, device) }
  }
  const place = await readPlace(context)
  if (!place) return { here }
  const asking = takeLock(context, place)
  if (!(await isDoneIn(asking, patience))) {
    // Nobody will use it any more.
    asking.then((lock) => typeof lock === 'object' && lock.free()).catch(() => {})
    return { here }
  }
  const far = await asking
  if (far !== 'busy') return { here, far }
  await here?.free()
  return undefined
}

/** Whether the AI left something for the other devices. */
async function hasWritten({ db, userId }: Context, since: number): Promise<boolean> {
  const row = await first<{ isThere: number }>(
    db,
    `SELECT EXISTS (SELECT 1 FROM ai_texts WHERE user_id = ? AND created_at >= ? AND NOT ${isLeftAlone})
      OR EXISTS (SELECT 1 FROM summaries WHERE user_id = ? AND created_at >= ?) AS isThere`,
    [userId, since, userId, since],
  )
  return row?.isThere === 1
}
