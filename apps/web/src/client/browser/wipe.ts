import { forgetFolder } from '../../app/folder.ts'
import { forgetUnsent } from '../../app/kept.ts'
import { finishLeaving, isLeaving, leave } from './choice.ts'
import { directory } from './place.ts'

/** Tells the other tabs that everything is gone. */
const others = new BroadcastChannel('flugpost-wiped')
const beginAnew = () => location.replace(location.pathname)
others.addEventListener('message', beginAnew)

/**
 * Deletes everything that Flugpost has in this browser, also for the other tabs. The files come last, on a page that
 * needs nothing of them, see Here.tsx. It also shows when a browser was closed in the meantime.
 */
export async function wipe(engine?: Worker): Promise<void> {
  await Promise.allSettled([forgetFolder(), forgetUnsent(), caches.delete('flugpost-app')])
  leave()
  engine?.terminate()
  others.postMessage(true)
  beginAnew()
}

/** The files stay locked until all tabs have let go of them. One that is asleep only does so when it wakes up. */
export async function removeFiles(block: () => void): Promise<void> {
  const root = await navigator.storage.getDirectory()
  for (let tries = 0; isLeaving.get(); tries++) {
    const isGone = await root.removeEntry(directory, { recursive: true }).then(
      () => true,
      (error) => error.name === 'NotFoundError',
    )
    if (isGone) return finishLeaving()
    if (tries === 15) block()
    await new Promise((done) => setTimeout(done, 200))
  }
}
