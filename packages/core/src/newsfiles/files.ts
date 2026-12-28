import type { SharedFile } from '../clouds/types.ts'
import { inFolder } from '../connecting.ts'
import type { Context } from '../context.ts'
import type { FilePlace } from '../exchange.ts'
import { waitsForWifi } from '../wifi.ts'
import { type Bundle, readNames } from './names.ts'

const minute = 60_000

/** Between two looks into the storage. While nobody has a browser open, once in an hour is enough. */
export const pauseOf = (isWatched: boolean) => (isWatched ? 4 * minute : 55 * minute)

/** Undefined when the person has chosen another storage. */
export const put = (
  context: Context,
  place: FilePlace,
  name: string,
  text: string,
): Promise<boolean | undefined> =>
  inFolder(context, place, async (folder) => {
    await folder.write(name, text)
    return true
  })

/** Someone who waits in front of a browser gets the news also over a mobile network, unless they chose otherwise. */
export async function costsMoney(context: Context, isWatched: boolean): Promise<boolean> {
  const { host } = context
  if (!host.isOnWifi || (await host.isOnWifi())) return false
  return !isWatched || waitsForWifi({ ...context, isUnasked: true })
}

export async function removeAll(
  context: Context,
  place: FilePlace,
  gone: { file: SharedFile }[],
): Promise<void> {
  for (const { file } of gone)
    await inFolder(context, place, (folder) => folder.remove(file).catch(() => {}))
}

/** The files with whole texts. Undefined when the person has chosen another storage. */
export async function listBundles(
  context: Context,
  place: FilePlace,
): Promise<Bundle[] | undefined> {
  const files = await inFolder(context, place, (folder) => folder.list())
  return files && readNames(files).bundles
}
