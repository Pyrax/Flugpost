import type { System } from './context.ts'
import type { ParsedFeed } from './feed/parse.ts'
import { findIcon } from './feed/previews.ts'
import { mayOpen } from './http.ts'
import { waitsForWifi } from './wifi.ts'

/** Looks for the icon of a feed that names none. */
export async function saveIcon(
  system: System,
  feed: { id: string; url: string },
  { siteUrl, logoUrl }: Pick<ParsedFeed, 'siteUrl' | 'logoUrl'>,
): Promise<void> {
  // Without an icon, the next visit looks for it again.
  if (await waitsForWifi(system)) return
  const { db, http, emit } = system
  const isOpen = siteUrl && mayOpen(siteUrl, feed.url)
  const icon = isOpen ? await findIcon(http, siteUrl, logoUrl) : logoUrl
  if (!icon) return
  await db.run('UPDATE feeds SET icon_url = ? WHERE id = ? AND icon_url IS NULL', [icon, feed.id])
  emit({ type: 'changed', topics: ['feeds'] })
}
