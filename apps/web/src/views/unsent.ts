import { returnToUnsent } from '@flugpost/app/chat'
import { addUnsent, unsent } from '@flugpost/app/unsent'
import { unsentValues } from '../app/kept.ts'

/**
 * Android may close the app at any moment, and what was typed for the assistant is still there after that. A browser
 * writes localStorage down only some seconds later, but this right away. It stays on this device.
 */
let saved = unsent.get()

function save(): void {
  const now = unsent.get()
  for (const key of new Set([...Object.keys(saved), ...Object.keys(now)])) {
    const one = now[key]
    if (one !== saved[key])
      void unsentValues(
        'readwrite',
        (values): IDBRequest => (one ? values.put(one, key) : values.delete(key)),
      ).catch(() => {})
  }
  saved = now
}

void unsentValues('readonly', (values) => values.getAll())
  .then((kept) => {
    saved = addUnsent(kept)
    returnToUnsent()
  })
  // A private window may have no place for it. Then it lasts until the window closes.
  .catch(() => {})
  .finally(() => {
    save()
    unsent.subscribe(save)
  })
