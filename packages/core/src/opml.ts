import { generateOpml, type Opml, parseOpml } from 'feedsmith'
import { completeUrl } from './feed/discover.ts'
import { openFeed } from './feed/parse.ts'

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

/**
 * The file of a feed itself, such as one that a browser has saved. Many name the address that they come from. One like
 * "/feed.xml" does not say on which website.
 */
export function readOwnFeed(source: string): OpmlFeed[] {
  const self = openFeed(source, 'https://file.invalid/').links?.self
  const url = self && /^https?:/i.test(self) && completeUrl(self)
  return url ? [{ url }] : []
}

export function writeOpml(feeds: OpmlFeed[], now: Date): string {
  const outline = (feed: OpmlFeed) => ({
    text: feed.title ?? feed.url,
    title: feed.title,
    type: 'rss',
    xmlUrl: feed.url,
    htmlUrl: feed.siteUrl,
  })
  const folders = [...new Set(feeds.flatMap((feed) => (feed.folder ? [feed.folder] : [])))]
  return generateOpml({
    head: { title: 'Flugpost', dateCreated: now },
    body: {
      outlines: [
        ...folders.map((folder) => ({
          text: folder,
          title: folder,
          outlines: feeds.filter((feed) => feed.folder === folder).map(outline),
        })),
        ...feeds.filter((feed) => !feed.folder).map(outline),
      ],
    },
  })
}
