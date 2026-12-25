import { store } from './store.ts'

/** Where a plugin runs, and what its code is called with there. */
export const hookAt = {
  page: 'page',
  panel: 'articlePanel',
  action: 'articleAction',
  background: 'newArticles',
}
export type Place = keyof typeof hookAt
interface Turn {
  id: string
  place: Place
}

/** Which plugin has something to do right now. */
export const busy = store<Turn | null>(null, 'plugin-busy')
/** Whose code never came to an end. That stops the whole app, so who is still busy at the start is the one. */
export const stuck = store(busy.get())
/** Counts who got stuck in this window. Frames that share a thread with it all have to go before it ends. */
export const rounds = store(0)

const wait = (ms: number) => new Promise((done) => setTimeout(done, ms))
/** Longer than any work takes. A phone that slept in the middle of it needs a moment to hear that it is done. */
const tooLong = async () => {
  await wait(10_000)
  await wait(1000)
  return true
}

let last: Promise<unknown> = Promise.resolve()
/**
 * On most devices, the frames of plugins share one thread with the app, and code that never ends stops all of it. Some
 * browsers give the frames a thread, but only one for all of them. So one after the other gets something to do, and it
 * is known who has. `give` ends when that is done.
 */
export function giveTurn(turn: Turn, give: () => Promise<void>): void {
  last = last.then(async () => {
    busy.set(turn)
    const isStuck = await Promise.race([give(), tooLong()]).catch(() => false)
    busy.set(null)
    if (!isStuck) return
    stuck.set(turn)
    rounds.set((count) => count + 1)
  })
}
