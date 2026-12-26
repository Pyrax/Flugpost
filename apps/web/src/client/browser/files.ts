/**
 * The worker in sw.js keeps every file that this page has loaded, for opening it without a connection. So all that the
 * app may still need is loaded once, a while after the start. The build writes the list, see vite.config.ts.
 */
export async function keepFiles(): Promise<void> {
  if (!('serviceWorker' in navigator) || !import.meta.env.PROD) return
  await navigator.serviceWorker.register('./sw.js').catch(() => {})
  await navigator.serviceWorker.ready
  await new Promise((done) => setTimeout(done, 5000))
  try {
    const files: string[] = await (await fetch('./files.json')).json()
    // On the first visit, the page itself and its fonts and pictures were here before the worker.
    const { origin } = location
    const loaded = performance.getEntriesByType('resource').map(({ name }) => name)
    const early = loaded.filter((url) => url.startsWith(origin) && url.includes('/assets/'))
    for (const file of new Set(['./', ...early, ...files])) await fetch(file)
  } catch {
    // Without a connection, all of this waits for the next start.
  }
}
