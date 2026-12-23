import { DatabaseSync, type StatementSync } from 'node:sqlite'
import type { Db, Statement, Value } from './db.ts'

/** SQLite as it comes with Node. Used by the server, the tests and the demo. */
export function openNodeDb(path: string): Db & { close(): void } {
  const db = new DatabaseSync(path)
  db.exec(
    'PRAGMA journal_mode = WAL; PRAGMA synchronous = NORMAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000',
  )
  const prepared = new Map<string, StatementSync>()
  const prepare = (sql: string) => {
    let statement = prepared.get(sql)
    if (!statement) {
      statement = db.prepare(sql)
      if (prepared.size > 300) prepared.clear()
      prepared.set(sql, statement)
    }
    return statement
  }
  return {
    all: async <T>(sql: string, params: Value[] = []) => prepare(sql).all(...params) as T[],
    run: async (sql: string, params: Value[] = []) => {
      prepare(sql).run(...params)
    },
    // Without an await inside, no other statement can slip into the transaction.
    batch: async (statements: Statement[]) => {
      db.exec('BEGIN IMMEDIATE')
      try {
        for (const { sql, params = [] } of statements) prepare(sql).run(...params)
        db.exec('COMMIT')
      } catch (error) {
        db.exec('ROLLBACK')
        throw error
      }
    },
    close: () => db.close(),
  }
}
