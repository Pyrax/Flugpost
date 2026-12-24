import { chmod, chown, copyFile, rename, rm, stat } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { UserError } from '@flugpost/core'

/** Puts a backup in the place of the database. Nothing is touched before the backup proved to be a good one. */
export async function restore(source: string, file: string): Promise<string> {
  if (!source) throw new UserError('Name the backup, such as: restore backup.db')
  const from = resolve(source)
  const next = `${file}.new`
  await copyFile(from, next).catch((error: NodeJS.ErrnoException) => {
    throw new UserError(
      error.code === 'ENOENT'
        ? `There is no file at ${from}.`
        : `${from} cannot be read here (${error.code}). A backup belongs to whoever made it.`,
    )
  })
  try {
    const { people, articles } = check(next)
    // A container restores as root, because it may not own the backup. The server does not run as root.
    const { uid, gid } = await stat(dirname(file))
    if (process.getuid?.() === 0) await chown(next, uid, gid)
    await chmod(next, 0o600)
    // Its journal goes along, because the last changes may only be there.
    for (const part of ['-wal', '-shm', ''])
      await rename(`${file}${part}`, `${file}.old${part}`).catch(() =>
        rm(`${file}.old${part}`, { force: true }),
      )
    await rename(next, file)
    return `Restored. Accounts: ${people}, articles: ${articles}. The database from before is ${file}.old`
  } finally {
    await rm(next, { force: true })
  }
}

function check(file: string): { people: number; articles: number } {
  try {
    const db = new DatabaseSync(file, { readOnly: true })
    try {
      const [state] = db.prepare('PRAGMA quick_check(1)').all() as { quick_check: string }[]
      if (state?.quick_check !== 'ok') throw new Error(state?.quick_check)
      return db
        .prepare(
          'SELECT (SELECT count(*) FROM users) AS people, (SELECT count(*) FROM articles) AS articles',
        )
        .get() as { people: number; articles: number }
    } finally {
      db.close()
    }
  } catch {
    throw new UserError('This file is no backup of Flugpost, or it is damaged.')
  }
}
