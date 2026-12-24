import type { Db, Value } from '@flugpost/core'
import sqlite from '@sqlite.org/sqlite-wasm'

/** A database in the memory of this page, which can be taken out and put in as one piece. */
export interface Memory {
  db: Db
  /** How many rows were changed since the page was opened. */
  changes(): number
  read(): Uint8Array<ArrayBuffer>
  /** Without a piece it is empty. */
  replace(piece?: Uint8Array): void
}

/** `onUse` is called whenever something may have changed. */
export async function openMemory(onUse: () => void): Promise<Memory> {
  const { capi, oo1, wasm } = await sqlite()
  let base = new oo1.DB(':memory:')
  const all = (sql: string, params: Value[] = []) => {
    const rows = base.exec({
      sql,
      bind: params.length > 0 ? params : undefined,
      rowMode: 'object',
      returnValue: 'resultRows',
    })
    onUse()
    return rows
  }
  return {
    db: {
      all: async (sql, params) => all(sql, params) as never[],
      async run(sql, params) {
        all(sql, params)
      },
      async batch(statements) {
        base.transaction(() => {
          for (const { sql, params } of statements) all(sql, params)
        })
      },
    },
    changes: () => base.changes(true),
    read: () => capi.sqlite3_js_db_export(base),
    replace(piece) {
      base.close()
      base = new oo1.DB(':memory:')
      if (!piece) return
      // From now on, the piece belongs to the database, which frees it and lets it grow.
      const place = wasm.allocFromTypedArray(piece)
      const flags = capi.SQLITE_DESERIALIZE_FREEONCLOSE | capi.SQLITE_DESERIALIZE_RESIZEABLE
      const { length } = piece
      base.checkRc(capi.sqlite3_deserialize(base, 'main', place, length, length, flags))
    },
  }
}
