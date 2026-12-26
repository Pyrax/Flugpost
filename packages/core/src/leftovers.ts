import type { SharedFile, SharedFolder } from './clouds/types.ts'

const day = 86_400_000

/** After so many days without a change, nobody misses the files of a device. */
const quietDays = 60
/**
 * A new device sees old files for the first time. Whoever wrote them may have a clock that is wrong, so it waits for so
 * long whether they change.
 */
const watchedDays = 10

/** For each file of another device, when it was written last as far as this device knows. */
export type Ages = Record<string, number>

/** `writtenAt` is what the file says about itself, and stands only in one that this device has not known before. */
export const ageOf = (now: number, writtenAt = now) =>
  Math.min(now, Math.max(writtenAt, now - (quietDays - watchedDays) * day))

/** Ids of devices begin with the time, see id.ts. So a file that a person put there never looks like one of these. */
const fileOf = /^flugpost-([a-z0-9]{11,18}?)(new|b\d{6})?\.json$/
const firstDevice = Date.UTC(2025, 0)

function deviceOf(name: string, now: number): string | undefined {
  const id = fileOf.exec(name)?.[1]
  const madeAt = Number.parseInt(id?.slice(0, 8) ?? '', 36)
  return madeAt > firstDevice && madeAt < now + day ? id : undefined
}

/**
 * The files of devices that have written nothing for months. Someone may have sold the phone, and a browser that
 * forgets everything is a new device each time. Otherwise every new device would read all of them, and after two years,
 * when nobody knows any more what was removed, they would bring it back. Only what is merged here can go, and never one
 * that this version cannot read.
 */
export function leftovers(
  files: SharedFile[],
  { seen, ages }: { seen: Record<string, string>; ages: Ages },
  isOwn: (name: string) => boolean,
  now: number,
): SharedFile[] {
  const others = files.filter(({ name }) => !isOwn(name) && deviceOf(name, now))
  return [...Map.groupBy(others, ({ name }) => deviceOf(name, now)).values()]
    .filter((all) => all.every(({ id }) => seen[id] && now - (ages[id] ?? now) > quietDays * day))
    .flat()
}

/**
 * A device that comes back writes its files again. Those of the months go first, so that the rest still tells of a
 * device when this one is closed in between. Trouble only means that they go another day.
 */
export async function removeAll(
  folder: SharedFolder,
  files: SharedFile[],
  isWanted: () => Promise<boolean>,
): Promise<void> {
  const inOrder = [...files].sort((a, b) => b.name.length - a.name.length)
  for (const file of inOrder) {
    if (!(await isWanted())) return
    await folder.remove(file).catch(() => {})
  }
}
