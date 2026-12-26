import type { SharedFile } from '../clouds/types.ts'
import type { Context } from '../context.ts'
import { readValue, saveValue } from '../settings.ts'
import { inTurn } from '../turns.ts'

/**
 * Most websites let no page in a browser read their news. So for a Flugpost that runs in a browser without a server, a
 * phone, a computer or a server of the person leaves the news of the last days in their storage, beside the files of
 * exchange.ts:
 *
 * - `flugpost-<device>-<time>.reader` says when a browser that wants news was open last.
 * - `flugpost-<device>-<from>-<to>.news` has the articles that came to a device between these two moments.
 * - `flugpost-<device>-<time>-<part>-<parts>.start` has the newest articles of some feeds at that time, however old they
 *   are. All parts together have every feed, so that a browser has something to begin with.
 *
 * The names say everything that the devices have to know of each other, so nobody has to load a file for that. What a
 * file holds never changes, because it would have another name then. Versions of Flugpost that do not know of them read
 * only .json files.
 */
const pattern =
  /^flugpost-([a-z0-9]+)-(?:([a-z0-9]+)\.reader|([a-z0-9]+)-([a-z0-9]+)\.news|([a-z0-9]+)-(\d+)-(\d+)\.start)$/

const minute = 60_000
export const hour = 60 * minute
export const day = 24 * hour

/** For so many days, news stay in the storage, */
export const newsDays = 7
/** and for so long after a browser was open last, new ones come. */
const patience = 14 * day

/** When a browser was open. */
export interface Flag {
  file: SharedFile
  device: string
  at: number
}

export interface Piece {
  file: SharedFile
  device: string
  from: number
  to: number
}

/** Both of its times are when it was made. */
export interface Start extends Piece {
  part: number
  parts: number
}

export const flagName = (device: string, at: number) =>
  `flugpost-${device}-${at.toString(36)}.reader`
export const pieceName = (device: string, from: number, to: number) =>
  `flugpost-${device}-${from.toString(36)}-${to.toString(36)}.news`
export const startName = (device: string, at: number, part: number, parts: number) =>
  `flugpost-${device}-${at.toString(36)}-${part}-${parts}.start`

export function readNames(files: SharedFile[]) {
  const flags: Flag[] = []
  const pieces: Piece[] = []
  const starts: Start[] = []
  for (const file of files) {
    const [, device = '', seenAt, from = '', to, madeAt, part, parts] =
      pattern.exec(file.name) ?? []
    const at = Number.parseInt(seenAt ?? madeAt ?? '', 36)
    if (seenAt) flags.push({ file, device, at })
    else if (to)
      pieces.push({ file, device, from: Number.parseInt(from, 36), to: Number.parseInt(to, 36) })
    else if (madeAt)
      starts.push({ file, device, from: at, to: at, part: Number(part), parts: Number(parts) })
  }
  return { flags, pieces, starts }
}

/** The app may have been closed before the last part. */
export const isWhole = ({ device, to, parts }: Start, starts: Start[]): boolean =>
  new Set(starts.filter((one) => one.device === device && one.to === to).map(({ part }) => part))
    .size === parts

/** Whether something was so short ago. A time that lies ahead by more than that is from a clock that is wrong. */
export const isWithin = (now: number, at: number | undefined, span: number): boolean =>
  at !== undefined && Math.abs(now - at) < span

export const wantsNews = (now: number, readerAt: number | undefined) =>
  isWithin(now, readerAt, patience)

/** Someone has used a browser once, and not for a long time since. */
export const isForgotten = (now: number, readerAt = 0) => readerAt > 0 && now - readerAt > patience

export const isOld = ({ to }: Piece, now: number) => now - to > (newsDays + 1) * day

const newsKey = 'device:news'

/** What this device knows of all this. */
interface State {
  /** When it last looked into the storage for this. */
  at?: number
  /** When a browser was open last, and whether there are news in the storage. */
  readerAt?: number
  hasPieces?: boolean
  hasStarts?: boolean
  /** Until when all that came here is in the storage, which storage that is, and what was in the last file, see leave.ts. */
  covered?: number
  coveredIn?: string
  told?: string
  /** When the last start was made, and of which feeds, as long as it is from this device. */
  startAt?: number
  started?: string[]
  /** When this device noticed that there is none, and when there was no room for one. */
  missedAt?: number
  noRoomAt?: number
  /** When there was no room in the storage. */
  fullAt?: number
  /** Whether the last look into the storage found something. Then more may be on its way. */
  isBusy?: boolean
  /** The files that are in this database already, each with the feeds that were unknown here. */
  seen?: Record<string, string[]>
  /** The feeds that another device reads for this one, and when it last said so. */
  fed?: string[]
  fedAt?: number
}

export const readNews = async ({ db, userId }: Pick<Context, 'db' | 'userId'>): Promise<State> =>
  (await readValue<State>(db, userId, newsKey)) ?? {}

export const noteNews = (context: Context, change: State): Promise<void> =>
  inTurn(context, 'newsfiles', async () =>
    saveValue(context, newsKey, { ...(await readNews(context)), ...change }),
  )

/** Every round of syncing sees the names, so that whoever has no browser never asks its storage for more. */
export async function noteNames(context: Context, files: SharedFile[]): Promise<void> {
  if (context.host.kind === 'browser') return
  const { flags, pieces, starts } = readNames(files)
  const before = await readNews(context)
  const readerAt = Math.max(0, ...flags.map(({ at }) => at))
  const [hasPieces, hasStarts] = [pieces.length > 0, starts.length > 0]
  if (
    readerAt !== (before.readerAt ?? 0) ||
    hasPieces !== (before.hasPieces ?? false) ||
    hasStarts !== (before.hasStarts ?? false)
  )
    await noteNews(context, { readerAt, hasPieces, hasStarts })
}

/** SQL for whether another device has read a feed for this one lately. It takes the time now and the id of the feed. */
export const isFed = `EXISTS (SELECT 1 FROM settings n, json_each(n.value, '$.fed') j
  WHERE n.key = '${newsKey}' AND abs(? - json_extract(n.value, '$.fedAt')) < ${(newsDays + 1) * day} AND j.value = ?)`
