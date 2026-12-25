/** Where a browser refuses it, even a look at the storage is an error. The window then has one until it is closed. */
export function allowStorage(name: 'localStorage' | 'sessionStorage'): void {
  try {
    window[name].getItem('')
  } catch {
    const values = new Map<string, string>()
    const value = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, text: string) => values.set(key, text),
      removeItem: (key: string) => values.delete(key),
    }
    Object.defineProperty(window, name, { value })
  }
}

const open = (name: string) =>
  new Promise<IDBDatabase>((resolve, reject) => {
    const request = indexedDB.open(name, 1)
    request.onupgradeneeded = () => request.result.createObjectStore('values')
    request.onsuccess = () => resolve(request.result)
    request.onerror = () => reject(request.error)
  })

/** A place in this browser for what cannot be written as text, or is too much for localStorage. */
export function valuesIn(name: string) {
  let database: Promise<IDBDatabase> | undefined
  const begin = async (mode: IDBTransactionMode) => {
    database ??= open(name)
    return (await database).transaction('values', mode)
  }
  return async <T>(
    mode: IDBTransactionMode,
    use: (values: IDBObjectStore) => IDBRequest<T>,
  ): Promise<T> => {
    // Browsers on phones close the database of a page in the background, so it is opened once more.
    const transaction = await begin(mode).catch(() => {
      database = undefined
      return begin(mode)
    })
    const request = use(transaction.objectStore('values'))
    // Without this, the browser drops what was written right before the page is closed.
    transaction.commit()
    // Only its end tells whether there was enough room.
    return new Promise((resolve, reject) => {
      transaction.oncomplete = () => resolve(request.result)
      transaction.onabort = () => reject(transaction.error)
    })
  }
}

/** What was typed for the assistant and not sent, see views/unsent.ts. */
export const unsentValues = valuesIn('flugpost-unsent')
export const forgetUnsent = () => unsentValues('readwrite', (values) => values.clear())
