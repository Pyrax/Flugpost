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

export const marks = (count: number) => Array.from({ length: count }, () => '?').join(',')

/** Splits long lists so that no statement passes SQLite's or D1's parameter limit. */
export function chunk<T>(items: T[], size = 80): T[][] {
  const chunks: T[][] = []
  for (let i = 0; i < items.length; i += size) chunks.push(items.slice(i, i + size))
  return chunks
}
