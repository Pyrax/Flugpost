import { generateOpml, type Opml, parseOpml } from 'feedsmith'
import { completeUrl } from './feed/discover.ts'

export interface OpmlFeed {
  url: string
  title?: string
  siteUrl?: string
  folder?: string
}

/** Reads the feeds of an OPML file. Nested folders are joined, because Flugpost has one level of folders. */
export function readOpml(source: string): OpmlFeed[] {
  const feeds = new Map<string, OpmlFeed>()
  const walk = (outlines: Opml.Outline<string>[], path: string[]) => {
    for (const outline of outlines) {
      const name = outline.title || outline.text
      const url = outline.xmlUrl && completeUrl(outline.xmlUrl)
      // Some readers list a feed at the top and in a folder. The folder says more.
      if (url && (path.length > 0 || !feeds.has(url)))
        feeds.set(url, {
          url,
          title: name,
          siteUrl: outline.htmlUrl,
          folder: path.join(' / ') || undefined,
        })
      if (outline.outlines) walk(outline.outlines, name && !url ? [...path, name] : path)
    }
  }
  walk(parseOpml(source).body?.outlines ?? [], [])
  return [...feeds.values()]
}

export function writeOpml(feeds: OpmlFeed[], now: Date): string {
  const outline = (feed: OpmlFeed) => ({
    text: feed.title ?? feed.url,
    title: feed.title,
    type: 'rss',
    xmlUrl: feed.url,
    htmlUrl: feed.siteUrl,
  })
  const folders = Map.groupBy(feeds, ({ folder }) => folder || '')
  const loose = folders.get('') ?? []
  folders.delete('')
  return generateOpml({
    head: { title: 'Flugpost', dateCreated: now },
    body: {
      outlines: [
        ...[...folders].map(([folder, inside]) => ({
          text: folder,
          title: folder,
          outlines: inside.map(outline),
        })),
        ...loose.map(outline),
      ],
    },
  })
}
