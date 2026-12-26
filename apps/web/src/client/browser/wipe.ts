import { forgetUnsent } from '../../app/kept.ts'
import { directory } from './place.ts'

/** Tells the other tabs that everything is gone. */
const others = new BroadcastChannel('flugpost-wiped')
others.addEventListener('message', () => location.reload())

/** Deletes everything that Flugpost has in this browser, also for the other tabs. */
export async function wipe(engine?: Worker): Promise<void> {
  for (const kept of [localStorage, sessionStorage])
    for (const name of Object.keys(kept)) if (name.startsWith('flugpost')) kept.removeItem(name)
  engine?.terminate()
  others.postMessage(true)
  await forgetUnsent().catch(() => {})
  const root = await navigator.storage.getDirectory()
  // The files stay locked until all tabs have let go of them.
  for (let tries = 0; tries < 30; tries++) {
    const isGone = await root.removeEntry(directory, { recursive: true }).then(
      () => true,
      (error) => error.name === 'NotFoundError',
    )
    if (isGone) break
    await new Promise((done) => setTimeout(done, 200))
  }
  location.replace(location.pathname)
}
