import { breathe } from './breathe.ts'

/** The only thing the engine needs from a SQLite database. Implemented for Node, D1, Tauri and Android. */
export type Value = string | number | null

export interface Statement {
  sql: string
  params?: Value[]
}

export interface Db {
  all<T>(sql: string, params?: Value[]): Promise<T[]>
  run(sql: string, params?: Value[]): Promise<void>
  /** Runs all statements in one transaction. */
  batch(statements: Statement[]): Promise<void>
}

export async function first<T>(db: Db, sql: string, params?: Value[]): Promise<T | undefined> {
  return (await db.all<T>(sql, params))[0]
}

/** Gives the question mark for a value. */
export type Put = (value: Value) => string

/** For a query that is put together from parts. Each value is named right where its question mark stands. */
export function parameters(): { params: Value[]; put: Put } {
  const params: Value[] = []
  const put = (value: Value) => {
    params.push(value)
    return '?'
  }
  return { params, put }
}

export const marks = (count: number) => Array.from({ length: count }, () => '?').join(',')

/** Splits long lists so that no statement passes SQLite's or D1's parameter limit. */
export function chunk<T>(items: T[], size = 80): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}

/**
 * Runs any number of statements. Each portion is one question to the database, which takes a phone longer than the work
 * itself. Between two of them, others get their turn, or the app ends. So what belongs together comes as one group.
 */
export async function runAll(db: Db, statements: (Statement | Statement[])[]): Promise<void> {
  const parts: Statement[][] = []
  for (const group of statements.map((one) => [one].flat())) {
    const last = parts.at(-1)
    if (last && last.length + group.length <= 250) last.push(...group)
    else parts.push(group)
  }
  for (const part of parts) {
    await breathe()
    await db.batch(part)
  }
}
