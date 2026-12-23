import { store } from '@flugpost/app/store'
import type { Client } from '@flugpost/core'
import { useEffect } from 'react'

/** Only some browsers have this, so TypeScript does not know all of it. */
type Folder = FileSystemDirectoryHandle & {
  queryPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
  requestPermission?(options: { mode: 'readwrite' }): Promise<PermissionState>
}
const picker = (window as { showDirectoryPicker?: (options: object) => Promise<Folder> })
  .showDirectoryPicker

/** Folder handles cannot be written as text, so they live in IndexedDB. */
const open = () =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open('flugpost-folder', 1)
    request.onupgradeneeded = () => request.result.createObjectStore('values')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })
async function kept(change?: Folder | null): Promise<Folder | undefined> {
  const db = await open()
  return new Promise((resolve, reject) => {
    const values = db
      .transaction('values', change === undefined ? 'readonly' : 'readwrite')
      .objectStore('values')
    const request =
      change === undefined
        ? values.get('folder')
        : change === null
          ? values.delete('folder')
          : values.put(change, 'folder')
    request.onsuccess = () => resolve(change === undefined ? request.result : (change ?? undefined))
    request.onerror = () => reject(request.error)
  })
}

const folderName = store<string | undefined>(undefined)
/** Everything saved before this time is already in the folder. */
const savedUntil = store(0, 'folder-until')

export function useBrowserFolder() {
  const name = folderName.use()
  useEffect(() => {
    if (picker)
      void kept()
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
        await kept(folder)
        folderName.set(folder.name)
        savedUntil.set(0)
        return true
      } catch {
        return false
      }
    },
    async forget() {
      await kept(null)
      folderName.set(undefined)
    },
  }
}

let busy = false

/** Writes everything that was saved since the last time. Returns the number of files. */
export async function saveToBrowserFolder(client: Client): Promise<number> {
  if (!picker || busy) return 0
  busy = true
  let count = 0
  try {
    const folder = await kept()
    if (!folder || (await folder.queryPermission?.({ mode: 'readwrite' })) !== 'granted') return 0
    for (;;) {
      const { files, until, more } = await client.call('markdown.changes', {
        since: savedUntil.get(),
      })
      for (const { path, content } of files) {
        const parts = path.split('/')
        const name = parts.pop() as string
        let target: FileSystemDirectoryHandle = folder
        for (const part of parts) target = await target.getDirectoryHandle(part, { create: true })
        const file = await (await target.getFileHandle(name, { create: true })).createWritable()
        await file.write(content)
        await file.close()
        count++
      }
      savedUntil.set(until)
      if (!more) return count
    }
  } finally {
    busy = false
  }
}
