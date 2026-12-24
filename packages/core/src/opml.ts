import { generateOpml, parseOpml as parse } from 'feedsmith'
import { completeUrl } from './feed/discover.ts'

export interface OpmlFeed {
  url: string
  title?: string
  siteUrl?: string
  folder?: string
}

interface Outline {
  text?: string
  title?: string
  xmlUrl?: string
  htmlUrl?: string
  outlines?: Outline[]
}

/** Reads the feeds of an OPML file. Nested folders are joined, because Flugpost has one level of folders. */
export function readOpml(source: string): OpmlFeed[] {
  const document = parse(source) as { body?: { outlines?: Outline[] } }
  const feeds = new Map<string, OpmlFeed>()
  const walk = (outlines: Outline[], path: string[]) => {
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
  walk(document.body?.outlines ?? [], [])
  return [...feeds.values()]
}

export function writeOpml(feeds: OpmlFeed[], now = new Date()): string {
  const outline = (feed: OpmlFeed): Outline & { text: string; type: string } => ({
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
  }) as string
}
