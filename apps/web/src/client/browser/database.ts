import type { Db, Value } from '@flugpost/core'
import sqlite from '@sqlite.org/sqlite-wasm'
import { directory } from './place.ts'

/** A database in the files that a browser keeps for this page. Only one tab at a time can have them open. */
export interface Drawer {
  /** Waits while the files are closed. */
  db: Db
  /** Waits for the files as long as someone wants them, and tells with `block` that this takes too long. */
  open(isWanted: () => boolean, block: () => void): Promise<boolean>
  /** Lets another tab have the files. */
  close(): void
}

type Sqlite = Awaited<ReturnType<typeof sqlite>>
type Pool = Awaited<ReturnType<Sqlite['installOpfsSAHPoolVfs']>>

const name = 'flugpost'
const file = '/flugpost.db'

/** Someone else still has the files. Browsers name that differently. */
const isTaken = (error: unknown) =>
  error instanceof DOMException && /^(NoModificationAllowed|InvalidState)Error$/.test(error.name)

/** After a tab was closed, its files stay locked for up to a second. One that is asleep keeps them until it wakes up. */
async function patiently(
  work: () => Promise<unknown>,
  isWanted: () => boolean,
  block: () => void,
): Promise<boolean> {
  for (let tries = 0; isWanted(); tries++) {
    try {
      await work()
      return true
    } catch (error) {
      if (!isTaken(error)) throw error
    }
    if (tries === 20) block()
    await new Promise((done) => setTimeout(done, 200))
  }
  return false
}

const install = async (): Promise<Pool> => {
  const { installOpfsSAHPoolVfs } = await sqlite()
  const options = {
    name,
    directory,
    // Otherwise SQLite deletes everything when it cannot open the files, such as while another tab has them.
    preserveOnInitFailure: true,
    forceReinitIfPreviouslyFailed: true,
  }
  return installOpfsSAHPoolVfs(options)
}

/** The words of SQLite alone, as the engine knows them. When the browser gives no more room, SQLite only sees an error. */
async function told(error: unknown): Promise<Error> {
  const text = String(error).replace(/^.*?sqlite3 result code \d+: /, '')
  if (/^disk I\/O error/.test(text)) {
    const { usage = 0, quota = Number.POSITIVE_INFINITY } = await navigator.storage.estimate()
    if (quota - usage < 10_000_000) return new Error('database or disk is full')
  }
  return new Error(text, { cause: error })
}

/** Damage at the beginning of the file already shows here. */
async function openFile(pool: Pool) {
  let base: InstanceType<Pool['OpfsSAHPoolDb']> | undefined
  try {
    base = new pool.OpfsSAHPoolDb(file)
    return base.exec(
      'PRAGMA foreign_keys = ON; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = NORMAL',
    )
  } catch (error) {
    base?.close()
    pool.pauseVfs()
    throw await told(error)
  }
}

export function openDrawer(): Drawer {
  let pool: Pool | undefined
  let base: InstanceType<Pool['OpfsSAHPoolDb']> | undefined
  let opened = Promise.withResolvers<void>()

  const run = (sql: string, params: Value[] = []) =>
    base?.exec({
      sql,
      bind: params.length > 0 ? params : undefined,
      rowMode: 'object',
      returnValue: 'resultRows',
    }) ?? []
  /** Between two of these, another tab may have the files for a while. */
  const work = async <T>(ask: () => T): Promise<T> => {
    while (!base) await opened.promise
    try {
      return ask()
    } catch (error) {
      throw await told(error)
    }
  }

  return {
    db: {
      all: (sql, params) => work(() => run(sql, params) as never[]),
      run: (sql, params) => work(() => void run(sql, params)),
      batch: (statements) =>
        work(() =>
          base?.transaction(() => {
            for (const { sql, params } of statements) run(sql, params)
          }),
        ),
    },
    async open(isWanted, block) {
      if (base) return true
      const take = async () => {
        if (!pool) pool = await install()
        else if (pool.isPaused()) await pool.unpauseVfs()
      }
      if (!(await patiently(take, isWanted, block)) || !pool) return false
      base = await openFile(pool)
      opened.resolve()
      return true
    },
    close() {
      if (!base) return
      base.close()
      base = undefined
      opened = Promise.withResolvers()
      pool?.pauseVfs()
    },
  }
}
