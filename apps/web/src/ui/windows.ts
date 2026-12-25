import { store } from '@flugpost/app/store'

/** The windows that are open, the topmost last. The browser lets nobody touch what is outside of that one. */
export const windows = store<HTMLDialogElement[]>([])

/** Call it after `showModal`, because what a window contains can only then lie above it. Returns how to end it. */
export function onTop(dialog: HTMLDialogElement): () => void {
  windows.set((list) => [...list, dialog])
  return () => windows.set((list) => list.filter((entry) => entry !== dialog))
}
