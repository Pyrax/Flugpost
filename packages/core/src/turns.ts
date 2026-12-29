import type { Context } from './context.ts'
import type { Db } from './db.ts'

const lines = new WeakMap<Db, Map<string, Promise<unknown>>>()

/**
 * Whoever raises an alert first looks which stories and how many alerts there were already. So this waits until nobody
 * else stores articles or alerts, also when sync, the feeds and the AI are at work at the same time.
 */
export const storeInTurn = <Result>(db: Db, run: () => Promise<Result>): Promise<Result> =>
  inTurn({ db, userId: '' }, 'store', run)

/** Work of the same name happens one after the other for each person. */
export function inTurn<Result>(
  { db, userId }: Pick<Context, 'db' | 'userId'>,
  name: string,
  run: () => Promise<Result>,
): Promise<Result> {
  const line = lines.get(db) ?? new Map<string, Promise<unknown>>()
  lines.set(db, line)
  const key = `${name} ${userId}`
  const result = (line.get(key) ?? Promise.resolve()).then(run, run)
  line.set(key, result)
  const leave = () => {
    if (line.get(key) === result) line.delete(key)
  }
  result.then(leave, leave)
  return result
}

/** Work that is still running, by name. Asking for it again joins it instead of starting it twice. */
export function joining() {
  const running = new Map<string | undefined, Promise<unknown>>()
  return <T>(name: string | undefined, run: () => Promise<T>): Promise<T> => {
    const already = running.get(name) as Promise<T> | undefined
    if (already) return already
    const work = run().finally(() => running.delete(name))
    running.set(name, work)
    return work
  }
}

/** A failure counts as done, and whoever waits for the work itself hears of it. */
export async function isDoneIn(work: Promise<unknown>, time: number): Promise<boolean> {
  let timer: ReturnType<typeof setTimeout> | undefined
  const isLate = new Promise<false>((done) => {
    timer = setTimeout(done, time, false)
  })
  const isDone = work.then(
    () => true,
    () => true,
  )
  return Promise.race([isDone, isLate]).finally(() => clearTimeout(timer))
}
