import type { Db, Value } from '@flugpost/core'
import sqlite from '@sqlite.org/sqlite-wasm'
import { directory } from './place.ts'

/** A database in the files that a browser keeps for this page. Only one tab at a time can have them open. */
export interface Drawer {
  /** Waits while the files are closed. */
  db: Db
  open(): Promise<void>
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

/** After a tab was closed, its files stay locked for up to a second. */
async function patiently<T>(work: () => Promise<T>): Promise<T> {
  for (let tries = 0; ; tries++)
    try {
      return await work()
    } catch (error) {
      if (!isTaken(error) || tries >= 20) throw error
      await new Promise((done) => setTimeout(done, 200))
    }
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
  return patiently(() => installOpfsSAHPoolVfs(options))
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
    async open() {
      if (base) return
      const files = pool ?? (await install())
      pool = files
      if (files.isPaused()) await patiently(() => files.unpauseVfs())
      base = new files.OpfsSAHPoolDb(file)
      base.exec(
        'PRAGMA foreign_keys = ON; PRAGMA journal_mode = TRUNCATE; PRAGMA synchronous = NORMAL',
      )
      opened.resolve()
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
