import { z } from 'zod'
import { command } from '../context.ts'
import { first, storageTrouble } from '../db.ts'
import { prune } from '../prune.ts'
import type { Stop } from '../stop.ts'

/** Days that read articles stay when someone wants room for new ones. */
const shortest = 7

export const storageCommands = {
  'storage.state': command({
    summary:
      'Whether anything new can be kept: "full" for the disk, "limit" for that of a day at Cloudflare, with the time when it ends, or "damaged". Without a kind, all is well.',
    effect: 'read',
    access: 'person',
    input: z.object({}),
    async run({ room }): Promise<Partial<Stop>> {
      // Whoever has made room does not have to wait for the next round of news.
      await room.tryAgain(30_000).catch(() => {})
      return room.stop() ?? {}
    },
  }),
  'storage.tidy': command({
    summary:
      'Delete articles that were read more than a week ago, to have room for new ones. Bookmarks, notes and the newest articles of each feed stay.',
    effect: 'danger',
    access: 'owner',
    input: z.object({}),
    async run({ db, room, changed, ...system }) {
      const count = async () =>
        (await first<{ count: number }>(db, 'SELECT count(*) AS count FROM articles'))?.count ?? 0
      const before = await count()
      // To delete something, SQLite needs a little room as well, which may end before all is done.
      const isFull = await prune({ db, room, ...system }, shortest).then(
        () => false,
        (error) => {
          if (storageTrouble(error) === 'full') return true
          throw error
        },
      )
      if (!isFull) await room.tryAgain().catch(() => {})
      const deleted = before - (await count())
      if (deleted > 0) changed('feeds', 'articles', 'lists')
      return { deleted, isFull: room.stop()?.kind === 'full' }
    },
  }),
}
