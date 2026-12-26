import { store } from '@flugpost/app/store'
import { type ThemeId, themes } from '@flugpost/themes'
import { onDemand } from '@flugpost/themes/on-demand'

/*
 * The apps leave out the pictures of some themes and download them once someone chooses one. Their build puts an
 * address on the web in the place of each, see pictures.ts beside vite.config.ts. In the web app, all pictures are
 * files beside the page.
 */

/** The pictures that this device has downloaded, by their address on the web. */
export const taken = store<ReadonlyMap<string, string>>(new Map())
/** Themes whose pictures are not here yet. A plain color stands in their place. */
export const bare = store<ReadonlySet<ThemeId>>(new Set())

/** The build leaves everything that only the apps need out of the web app. */
const isApp = __BUILD__ !== ''
const isAway = (address: string) =>
  isApp && /^https?:/.test(address) && !address.startsWith(location.origin)
const awayOf = (id: ThemeId) => Object.values(onDemand[id] ?? {}).filter(isAway)

/** Where a picture of a theme is on this device. */
export function usePicture(address: string): string | undefined {
  const all = taken.use()
  return isAway(address) ? all.get(address) : address
}

function show(id: ThemeId, found: [address: string, here: string][]): void {
  taken.set((all) => new Map([...all, ...found]))
  const isComplete = awayOf(id).every((address) => taken.get().has(address))
  bare.set((ids) => new Set(isComplete ? [...ids].filter((other) => other !== id) : [...ids, id]))
}

/** What a theme waits for is done only once, however many ask for it. */
const running = new Map<string, Promise<void>>()
function once(work: string, run: () => Promise<void>): Promise<void> {
  const known = running.get(work) ?? run()
  running.set(work, known)
  return known
}

/** Takes what was downloaded before, so that it is there from the start. After this, `bare` knows the theme. */
export async function openPictures(id: ThemeId): Promise<void> {
  if (!isApp) return
  const addresses = awayOf(id)
  if (addresses.length === 0) return
  await once(`open ${id}`, async () => {
    const { readPictures } = await import('./download.ts')
    show(id, await readPictures(addresses).catch(() => []))
  })
}

/** Downloads the pictures of a theme that are not here. It fails without a connection. */
export async function getPictures(id: ThemeId): Promise<void> {
  if (!isApp) return
  await openPictures(id)
  if (!bare.get().has(id)) return
  const work = `get ${id}`
  await once(work, async () => {
    const { forgetOthers, loadPictures } = await import('./download.ts')
    show(id, await loadPictures(awayOf(id).filter((address) => !taken.get().has(address))))
    void forgetOthers(themes.flatMap((theme) => awayOf(theme.id))).catch(() => {})
  }).finally(() => running.delete(work))
}
