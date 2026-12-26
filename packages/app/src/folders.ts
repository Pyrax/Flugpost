import type { Feed, Folder, Output } from '@flugpost/core'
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

/** Whether the articles of a folder appear on the front page too. They do until someone does not want that. */
export const isOnHome = ({ options }: Folder) => options.onHome !== false

/** The folders that show only their name, on the page of all feeds and in the list beside the articles. */
export const closedFolders = store<string[]>([], 'closed-folders')

/** Closes an open folder, and opens a closed one. */
export const foldOrOpen = (id: string) =>
  closedFolders.set((list) =>
    list.includes(id) ? list.filter((closed) => closed !== id) : [...list, id],
  )

const feedList = () => queries.getQueryData<Output<'feeds.list'>>(['feeds.list', {}])

/** Says where a feed is since it left the folder `before`. The one it is in now may be closed or far away. */
export function useTellPlace() {
  const run = useRun()
  return ({ id, title, folderId }: Feed, before: string | null) => {
    const folder = feedList()?.folders.find((folder) => folder.id === folderId)?.name
    const text = folder
      ? t('{feed} is now in {folder}', { feed: title, folder })
      : t('{feed} is now in no folder', { feed: title })
    toast(text, { undo: () => void run('feeds.update', { id, folderId: before }) })
  }
}

/** Puts a feed into a folder, or into none. */
export function useMoveFeed() {
  const run = useRun()
  const tell = useTellPlace()
  return async (id: string, folderId: string | null) => {
    const feed = feedList()?.feeds.find((feed) => feed.id === id)
    if (!feed || feed.folderId === folderId) return
    if ((await run('feeds.update', { id, folderId })) !== false)
      tell({ ...feed, folderId }, feed.folderId)
  }
}
