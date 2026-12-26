import type { Context } from '../context.ts'
import { readPlace } from '../places.ts'
import { leaveNews } from './leave.ts'
import { takeNews } from './take.ts'

/**
 * The part of a device in what names.ts tells about. Returns how many new articles a browser got. A server has a web
 * app of its own, so whoever syncs with one needs no files.
 */
export async function shareNews(context: Context, isAsked = false): Promise<number> {
  const place = await readPlace(context)
  if (!place || place.kind === 'server') return 0
  if (context.host.kind === 'browser') return takeNews(context, place, isAsked)
  await leaveNews(context, place)
  return 0
}
