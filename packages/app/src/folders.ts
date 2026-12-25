import type { Folder, Output } from '@flugpost/core'
import { queries, useRun } from './data.ts'
import { t } from './language.ts'
import { store } from './store.ts'
import { toast } from './toast.ts'

/**
 * The folder whose dialog is open, or an empty object for a new one. `feed` goes into the new folder at once, and `made`
 * is the folder that was just made, until the list of all feeds has it.
 */
export const editedFolder = store<{ id?: string; feed?: string; made?: Folder } | undefined>(
  undefined,
)

/** The folder that someone wants to see on the front page, until Home has scrolled to it. */
export const wantedFolder = store<string | undefined>(undefined)

/** The folders that show only their name, on the page of all feeds and in the list beside the articles. */
export const closedFolders = store<string[]>([], 'closed-folders')

/** Closes an open folder, and opens a closed one. */
export const foldOrOpen = (id: string) =>
  closedFolders.set((list) =>
    list.includes(id) ? list.filter((closed) => closed !== id) : [...list, id],
  )

/** Puts a feed into a folder, or into none. The folder may be closed or far away, so a message says where the feed is. */
export function useMoveFeed() {
  const run = useRun()
  const move = async (id: string, folderId: string | null, isUndo = false) => {
    const list = queries.getQueryData<Output<'feeds.list'>>(['feeds.list', {}])
    const feed = list?.feeds.find((feed) => feed.id === id)
    const before = feed?.folderId ?? null
    if (!feed || before === folderId) return
    if ((await run('feeds.update', { id, folderId })) === false || isUndo) return
    const folder = list?.folders.find((folder) => folder.id === folderId)?.name
    const text = folder
      ? t('{feed} is now in {folder}', { feed: feed.title, folder })
      : t('{feed} is now in no folder', { feed: feed.title })
    toast(text, { undo: () => void move(id, before, true) })
  }
  return move
}
