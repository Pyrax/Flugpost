import type { Context } from '../context.ts'
import type { FilePlace } from '../exchange.ts'
import { type Place, readPlace, readStatus } from '../places.ts'
import { listBundles } from './files.ts'
import { takeTexts } from './lacking.ts'
import { leaveNews } from './leave.ts'
import { day, isWithin, noteNews, readNews } from './names.ts'
import { takeNews } from './take.ts'
import { leaveTexts } from './texts.ts'

/**
 * The part of a device in what names.ts tells about. Returns how many new articles a browser got. A server has a web
 * app of its own, so whoever syncs with one needs no files.
 */
export async function shareNews(context: Context, isAsked = false): Promise<number> {
  const place = await readFilePlace(context)
  if (!place) return 0
  if (context.host.kind === 'browser') {
    const found = await takeNews(context, place, isAsked)
    if (!found) return 0
    const texts = takeTexts(context, place, found.bundles).then(async (count) => {
      // More may be on its way.
      if (count > 0) await noteNews(context, { isBusy: true })
    })
    // Whoever waits for news can read them already.
    if (isAsked) texts.catch(() => {})
    else await texts
    return found.added
  }
  await leaveNews(context, place)
  const { fullIn, fullAt, noRoomAt } = await readNews(context)
  const { isFull } = (await readStatus(context)) ?? {}
  // The person may have had another storage until now.
  const times = fullIn === place.id ? [fullAt, noRoomAt] : []
  await leaveTexts(
    context,
    place,
    isFull || times.some((time) => isWithin(context.now(), time, day)),
  )
  return 0
}

/**
 * Looks for the rest of this article, which someone has opened in a browser. For that, only the names in the storage are
 * read, and what is new in the indexes. Returns false where no other device could send it.
 */
export async function lookForRest(context: Context, id: string): Promise<boolean> {
  const place = await readFilePlace(context)
  if (!place || context.host.kind !== 'browser') return false
  await takeTexts(context, place, (await listOnce(context, place)) ?? [], id)
  return true
}

/** Whoever goes through several articles in a moment waits for one list of the storage, and not for one after the other. */
const lists = new Map<string | undefined, ReturnType<typeof listBundles>>()
function listOnce(context: Context, place: FilePlace): ReturnType<typeof listBundles> {
  const running = lists.get(place.id)
  if (running) return running
  const list = listBundles(context, place).finally(() => lists.delete(place.id))
  lists.set(place.id, list)
  return list
}

async function readFilePlace(
  context: Context,
): Promise<Exclude<Place, { kind: 'server' }> | undefined> {
  const place = await readPlace(context)
  if (!place || place.kind === 'server') return undefined
  // A wrong password that is sent again and again gets the account locked, see `syncIfDue`.
  const { signedOut, refusals } = (await readStatus(context)) ?? {}
  return signedOut || refusals ? undefined : place
}
