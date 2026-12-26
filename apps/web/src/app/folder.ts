import { messageOf } from '@flugpost/app/data'
import { plural, t } from '@flugpost/app/language'
import { pathOf } from '@flugpost/app/route'
import { store } from '@flugpost/app/store'
import { during, toast } from '@flugpost/app/toast'
import type { Client } from '@flugpost/core'
import { type Disk, type FileLog, writeCarefully } from '@flugpost/core/careful'
import { useEffect } from 'react'
import { valuesIn } from './kept.ts'
import { platform } from './platform.ts'

/** Only some browsers have this, so TypeScript does not know all of it. */
type Folder = FileSystemDirectoryHandle & {
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
}
const picker = (window as { showDirectoryPicker?: (options: object) => Promise<Folder> })
  .showDirectoryPicker

/** Invented news have no place in a folder of a person, who may read their own ones at the same address. */
const canWrite = () => Boolean(picker) && platform().kind !== 'demo'

/** Folder handles cannot be written as text, so they live in IndexedDB, next to a list of the files written there. */
const values = valuesIn('flugpost-folder')
const chosen = (): Promise<Folder | undefined> => values('readonly', (store) => store.get('folder'))

const log: FileLog = {
  find: (id) => values('readonly', (store) => store.get(`file:${id}`)),
  async keep(id, path, hash) {
    await values('readwrite', (store) => store.put({ path, hash }, `file:${id}`))
  },
}

const diskOf = (folder: Folder): Disk => {
  const find = async (path: string, create: boolean) => {
    const parts = path.split('/')
    const name = parts.pop() as string
    let target: FileSystemDirectoryHandle = folder
    for (const part of parts) target = await target.getDirectoryHandle(part, { create })
    return target.getFileHandle(name, { create })
  }
  return {
    async read(path) {
      try {
        return await (await (await find(path, false)).getFile()).text()
      } catch (error) {
        if ((error as DOMException).name === 'NotFoundError') return undefined
        throw error
      }
    },
    async write(path, content) {
      const file = await (await find(path, true)).createWritable()
      await file.write(content)
      await file.close()
    },
  }
}

const folderName = store<string | undefined>(undefined)
/** Everything saved before this time is already in the folder. */
const savedUntil = store(0, 'folder-until')
/** Why nothing gets there, and whether a click changes that. */
const folderProblem = store<{ text: string; canAllow: boolean } | undefined>(undefined)
/** When someone was told that the permission is missing, unless it was there again since then. */
const askedAt = store(0, 'folder-asked')

export function useBrowserFolder() {
  const name = folderName.use()
  useEffect(() => {
    if (canWrite())
      void chosen()
        .then((folder) => folderName.set(folder?.name))
        .catch(() => {})
  }, [])
  return {
    supported: canWrite(),
    name,
    problem: folderProblem.use(),
    async choose(): Promise<boolean> {
      try {
        const folder = await picker?.({ mode: 'readwrite', id: 'flugpost' })
        if (!folder) return false
        await values('readwrite', (store) => store.clear())
        await values('readwrite', (store) => store.put(folder, 'folder'))
        folderName.set(folder.name)
        savedUntil.set(0)
        return true
      } catch {
        return false
      }
    },
    forget: forgetFolder,
  }
}

export async function forgetFolder() {
  await values('readwrite', (store) => store.clear())
  folderName.set(undefined)
  folderProblem.set(undefined)
  savedUntil.set(0)
  askedAt.set(0)
}

/** A browser takes the permission back when it is closed, and gives it again only after a click. */
export async function allowFolder(client: Client): Promise<void> {
  const state = await (await chosen())?.requestPermission?.({ mode: 'readwrite' })
  if (state === 'granted') return fillFolder(client)
  // After a no, the browser does not ask again, and another message says what to do then.
  if (state === 'denied') askedAt.set(0)
  await saveToBrowserFolder(client)
}

/** Saves for someone who waits for it, and says what came of it. */
export async function fillFolder(client: Client): Promise<void> {
  try {
    const count = await during(t('Saving the files'), saveToBrowserFolder(client))
    toast(
      count > 0
        ? plural(count, '{n} file saved', '{n} files saved')
        : t('New files will appear in the folder'),
    )
  } catch (error) {
    toast(messageOf(error), { tone: 'error' })
  }
}

/** The settings always say what is missing. A message says it once a day, and not with every article. */
function missPermission(client: Client, { name }: Folder, canAllow: boolean): void {
  const text = canAllow
    ? t('New files are not written into {name} until you allow it again.', { name })
    : t('Your browser does not let Flugpost write into {name}. Choose the folder again.', { name })
  folderProblem.set({ text, canAllow })
  if (document.hidden || Date.now() - askedAt.get() < 24 * 60 * 60_000) return
  askedAt.set(Date.now())
  const openSettings = () => {
    location.hash = pathOf({ view: 'settings', id: 'markdown' })
  }
  toast(text, {
    action: canAllow
      ? { label: t('Allow'), run: () => void allowFolder(client) }
      : { label: t('Settings'), run: openSettings },
  })
}

/** Such as a folder that was moved or is on a disk that is not there. The browser has only words for programmers. */
const lost =
  'Flugpost cannot write into this folder. See whether it is still there and its disk has room, or choose another one.'

let busy = false

/** Writes everything that was saved since the last time. Returns the number of files. */
export async function saveToBrowserFolder(client: Client): Promise<number> {
  if (!canWrite() || busy) return 0
  busy = true
  let count = 0
  try {
    const folder = await chosen()
    if (!folder) return 0
    const state = await folder.queryPermission?.({ mode: 'readwrite' })
    if (state !== 'granted') {
      missPermission(client, folder, state !== 'denied')
      return 0
    }
    askedAt.set(0)
    const disk = diskOf(folder)
    for (;;) {
      const { files, until, more } = await client.call('markdown.changes', {
        since: savedUntil.get(),
      })
      for (const file of files) if (await writeCarefully(disk, log, file)) count++
      savedUntil.set(until)
      if (more) continue
      folderProblem.set(undefined)
      return count
    }
  } catch (error) {
    const problem = error instanceof DOMException ? new Error(t(lost)) : error
    folderProblem.set({ text: messageOf(problem), canAllow: false })
    throw problem
  } finally {
    busy = false
  }
}
