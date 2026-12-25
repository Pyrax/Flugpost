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
