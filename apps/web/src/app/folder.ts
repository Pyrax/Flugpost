import { store } from '@flugpost/app/store'
import type { Client } from '@flugpost/core'
import { type Disk, type FileLog, writeCarefully } from '@flugpost/core/careful'
import { useEffect } from 'react'

/** Only some browsers have this, so TypeScript does not know all of it. */
type Folder = FileSystemDirectoryHandle & {
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
}
const picker = (window as { showDirectoryPicker?: (options: object) => Promise<Folder> })
  .showDirectoryPicker

/** Folder handles cannot be written as text, so they live in IndexedDB, next to a list of the files written there. */
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('flugpost-folder', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('values')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
let database: Promise<IDBDatabase> | undefined
async function values<T>(
  mode: IDBTransactionMode,
  use: (values: IDBObjectStore) => IDBRequest<T>,
): Promise<T> {
  database ??= open()
  const db = await database
  return new Promise((resolve, reject) => {
    const request = use(db.transaction('values', mode).objectStore('values'))
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
}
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

export function useBrowserFolder() {
  const name = folderName.use()
  useEffect(() => {
    if (picker)
      void chosen()
        .then((folder) => folderName.set(folder?.name))
        .catch(() => {})
  }, [])
  return {
    supported: Boolean(picker),
    name,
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
  savedUntil.set(0)
}

let busy = false

/** Writes everything that was saved since the last time. Returns the number of files. */
export async function saveToBrowserFolder(client: Client): Promise<number> {
  if (!picker || busy) return 0
  busy = true
  let count = 0
  try {
    const folder = await chosen()
    if (!folder || (await folder.queryPermission?.({ mode: 'readwrite' })) !== 'granted') return 0
    const disk = diskOf(folder)
    for (;;) {
      const { files, until, more } = await client.call('markdown.changes', {
        since: savedUntil.get(),
      })
      for (const file of files) if (await writeCarefully(disk, log, file)) count++
      savedUntil.set(until)
      if (!more) return count
    }
  } finally {
    busy = false
  }
}
