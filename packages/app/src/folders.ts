import type { Folder } from '@flugpost/core'
import { store } from './store.ts'

/**
 * The folder whose dialog is open, or an empty object for a new one. `feed` goes into the new folder at once, and `made`
 * is the folder that was just made, until the list of all feeds has it.
 */
export const editedFolder = store<{ id?: string; feed?: string; made?: Folder } | undefined>(
  undefined,
)

/** The folder that someone wants to see on the front page, until Home has scrolled to it. */
export const wantedFolder = store<string | undefined>(undefined)
