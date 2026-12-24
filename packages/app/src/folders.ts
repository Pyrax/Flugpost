import type { Folder } from '@flugpost/core'
import { useRun } from './data.ts'
import { reloadSections } from './home.ts'
import { store } from './store.ts'

/**
 * The folder whose dialog is open, or an empty object for a new one. `feed` goes into the new folder at once, and `made`
 * is the folder that was just made, until the list of all feeds has it.
 */
export const editedFolder = store<{ id?: string; feed?: string; made?: Folder } | undefined>(
  undefined,
)

/** Gives a folder a section of its own on the front page, or takes it away. */
export function useFolderOnHome() {
  const run = useRun()
  return async (id: string, home: boolean) => {
    if ((await run('folders.update', { id, options: { home } })) === false) return false
    void reloadSections()
    return true
  }
}
