import { hashId } from './id.ts'

/** A Markdown file for a notes app. The path has no leading slash. */
export interface MarkdownFile {
  path: string
  /** Used when another item already has the first path. */
  otherPath: string
  content: string
  /** The article or summary it was made from. */
  source: { kind: 'article' | 'summary'; id: string }
}

/** Remembers which file belongs to which article, and what was written into it. */
export interface FileLog {
  find(id: string): Promise<{ path: string; hash: string } | undefined>
  keep(id: string, path: string, hash: string): Promise<void>
}

export interface Disk {
  read(path: string): Promise<string | undefined>
  write(path: string, content: string): Promise<void>
}

/** Only the beginning of this very text is there, because the app was ended while it wrote. */
const isCutOff = (there: string, content: string) =>
  there !== content && content.startsWith(there.replace(/\ufffd+$/, ''))

/**
 * Writes a file without ever touching the work of a person. A file that was changed, moved or deleted since Flugpost
 * wrote it belongs to them now, and so does a file that was there before. Tells whether something was written.
 */
export async function writeCarefully(
  disk: Disk,
  log: FileLog,
  { source, path, otherPath, content }: MarkdownFile,
): Promise<boolean> {
  const write = async (path: string) => {
    await disk.write(path, content)
    await log.keep(source.id, path, hashId(content))
    return true
  }
  const known = await log.find(source.id)
  if (known) {
    const there = await disk.read(known.path)
    // Android may have ended the app while it wrote. Then the file is empty.
    const isOurs = there === '' || (there !== undefined && hashId(there) === known.hash)
    return isOurs && there !== content ? write(known.path) : false
  }
  // Another device may have written this article or summary into the same vault. Of a summary, a file from an older
  // version only tells the kind.
  const lineOf = (name: string, text: string) => new RegExp(`^${name}: .+$`, 'm').exec(text)?.[0]
  const withoutDay = (text: string) => text.replace(/^saved: .+$/m, '')
  const isSame = (there: string) => {
    const kind = lineOf('flugpost', there) ? 'flugpost' : 'kind'
    const mark = lineOf(source.kind === 'article' ? 'source' : kind, content)
    // An episode of a podcast may have no address, and the next one often has the same title. A test of a connection
    // has no day either. Everyone who asks for one looks for a new file.
    if (mark === undefined)
      return lineOf('saved', content) !== undefined && withoutDay(there) === withoutDay(content)
    return there.includes(mark)
  }
  for (const place of [path, otherPath]) {
    const there = await disk.read(place)
    if (there === undefined || isCutOff(there, content)) return write(place)
    if (isSame(there)) {
      await log.keep(source.id, place, there === content ? hashId(content) : '')
      return false
    }
  }
  return false
}
