import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { Db, Statement, Value } from './db.ts'

interface Open {
  db: DatabaseSync
  /** Nobody else can open the database at the same time. */
  isAlone: boolean
}

function open(path: string, first = ''): Open {
  const db = new DatabaseSync(path)
  try {
    // After a large change, the file beside the database would keep its size for good without a limit.
    db.exec(
      `${first}PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA journal_size_limit = 4000000`,
    )
    return { db, isAlone: first !== '' }
  } catch (error) {
    db.close()
    // A full disk has no room for what several programs share, but one that is alone can read, see db.rs in apps/desktop.
    if (!first)
      try {
        return open(path, 'PRAGMA locking_mode = EXCLUSIVE; ')
      } catch {}
    throw error
  }
}

/** SQLite as it comes with Node. Used by the server, the tests and the demo. */
export function openNodeDb(path: string): Db & { close(): void } {
  let now: Open | undefined = open(path)
  const opened = () => {
    now ??= open(path)
    return now.db
  }
  /** Others, such as a backup, can read along again as soon as there is room. The next write looks for it. */
  const share = () => {
    if (!now?.isAlone) return
    now.db.close()
    now = undefined
    prepared.clear()
  }
  const prepared = new Map<string, StatementSync>()
  const prepare = (sql: string) => {
    let statement = prepared.get(sql)
    if (!statement) {
      statement = opened().prepare(sql)
      if (prepared.size > 300) prepared.clear()
      prepared.set(sql, statement)
    }
    return statement
  }
  // Not with run() of Node, which also reports the last row number. The search index has numbers of its own
  // that are too large for JavaScript, and Node 26 fails on them.
  const run = ({ sql, params = [] }: Statement) => prepare(sql).all(...params)
  return {
    all: async <T>(sql: string, params: Value[] = []) => prepare(sql).all(...params) as T[],
    run: async (sql: string, params: Value[] = []) => {
      share()
      run({ sql, params })
    },
    // Without an await inside, no other statement can slip into the transaction.
    batch: async (statements: Statement[]) => {
      share()
      const db = opened()
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const statement of statements) run(statement)
        db.exec('COMMIT')
      } catch (error) {
        // On a full disk, SQLite has done that itself, and would complain about it instead of the disk.
        if (db.isTransaction) db.exec('ROLLBACK')
        throw error
      }
    },
    close: () => opened().close(),
  }
}
