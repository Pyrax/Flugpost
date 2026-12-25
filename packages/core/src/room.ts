import type { System } from './context.ts'
import type { Db } from './db.ts'
import { troubleKey, writeValue } from './settings.ts'
import { type Stop, stopOf } from './stop.ts'

/** About what a round of news brings. A small note may still fit where no article does. */
const enough = 1_000_000

/**
 * Notices when the database takes nothing more, whoever asked it to, and when it does again, and tells about both. A
 * damaged one stays damaged.
 */
export function watchRoom(
  db: Db,
  now: System['now'],
  emit: System['emit'],
): Pick<System, 'db' | 'room'> {
  let stop: Stop | undefined
  let triedAt = 0
  const change = (next?: Stop) => {
    const isOther = stop?.kind !== next?.kind
    stop = next
    if (isOther) emit({ type: 'changed', topics: ['storage'] })
  }
  const notice = (error: unknown) => {
    const next = stopOf(error, now())
    if (next && stop?.kind !== 'damaged') change(next)
    throw error
  }
  const write = async (work: Promise<void>) => {
    await work.catch(notice)
    if (stop?.kind === 'limit') change()
  }
  const store = (value: string | null) => {
    const { sql, params } = writeValue('server', troubleKey('round'), value, now())
    return db.run(sql, params)
  }
  return {
    db: {
      all: (sql, params) => db.all<never>(sql, params).catch(notice),
      run: (sql, params) => write(db.run(sql, params)),
      batch: (statements) => write(db.batch(statements)),
    },
    room: {
      stop: () => (now() < (stop?.until ?? Number.POSITIVE_INFINITY) ? stop : undefined),
      async tryAgain(pause = 0) {
        if (stop?.kind !== 'full' || Math.abs(now() - triedAt) < pause) return
        triedAt = now()
        await store('0'.repeat(enough))
        await store(null)
        change()
      },
    },
  }
}
