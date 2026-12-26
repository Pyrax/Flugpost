import { pairPrefix } from './accounts.ts'
import { clouds, registrationOf, SignedOutError } from './clouds/index.ts'
import type { CloudKind, Invitation, SharedFolder } from './clouds/types.ts'
import { type Context, UserError } from './context.ts'
import type { Db } from './db.ts'
import { exchange, type FilePlace, keepProgress, openFolder } from './exchange.ts'
import { isUntrusted, noTrust } from './http.ts'
import { onlineSince } from './online.ts'
import { partPush } from './phone-push.ts'
import {
  arrive,
  isCurrent,
  type Place,
  readPlace,
  readProgress,
  readStatus,
  type SyncState,
  syncState,
  whoAnswers,
  writePlace,
} from './places.ts'
import { keyIn } from './server.ts'
import { readValue, saveValue } from './settings.ts'
import { inTurn } from './turns.ts'

const openKey = 'secret:sync-open'

/**
 * The new place counts as soon as it was reached. Until then the old one stays. A first round can take hundreds of
 * requests, and what got lost on the way comes with the next one. Settings say so until then.
 */
export async function connect(context: Context, chosen: Place): Promise<SyncState> {
  const place = await arrive(context, chosen)
  const progress = await exchange({ context, place, before: { at: 0 }, isWanted: async () => true })
  const { error, signedOut, isReached } = progress
  if (error && (signedOut || !isReached)) throw new (signedOut ? SignedOutError : UserError)(error)
  await partPush(context, place)
  await writePlace(context, place, progress)
  return syncState(context)
}

/** Only one at a time uses a place. Whoever did so before may have brought new tokens. */
export const inRound = <Result>(
  context: Context,
  id: string | undefined,
  run: (place: Place) => Promise<Result>,
): Promise<Result | undefined> =>
  inTurn(context, `round ${id}`, async () => {
    const place = await readPlace(context)
    // Otherwise the person chose another one.
    return place && place.id === id ? run(place) : undefined
  })

/** Works in the folder where the devices meet, in turn with all the rounds. */
export const inFolder = <Result>(
  context: Context,
  { id }: FilePlace,
  run: (folder: SharedFolder) => Promise<Result>,
): Promise<Result | undefined> =>
  inRound(context, id, async (place) => run(await openFolder(context, place as FilePlace)))

/** `isAsked` when a person wants it, and `met` when someone else answers there now. See `Round` for both. */
export async function syncNow(context: Context, isAsked = true, met?: string): Promise<SyncState> {
  await inRound(context, (await readPlace(context))?.id, async (place) => {
    const before = (await readProgress(context)) ?? { at: 0 }
    // On Android, the background may have done a round of its own while the window slept in the middle of this one.
    const isWanted = async () =>
      (await isCurrent(context, place)) && ((await readStatus(context))?.at ?? 0) === before.at
    const round = { context, place, before, isWanted, isAsked, met }
    await keepProgress(round, await exchange(round))
    // Not the settings, because then everything that is open would be loaded again every five minutes.
    context.changed('connections')
  })
  return syncState(context)
}

/** The last code and its key, until a first round has worked. The network may fail in between. */
const paired = new WeakMap<Db, { code: string; key: string }>()

/** Connects with the key of a server, or with a code that a phone scanned. That works once, and brings the key. */
export async function connectServer(
  context: Context,
  { url, token }: { url: string; token: string },
): Promise<SyncState> {
  const { db } = context
  const known = paired.get(db)
  const key = known?.code === token ? known.key : await keyFor(context, { url, token })
  if (key !== token) paired.set(db, { code: token, key })
  try {
    const state = await connect(context, { kind: 'server', url, token: key })
    paired.delete(db)
    return state
  } catch (error) {
    if (error instanceof SignedOutError) paired.delete(db)
    throw error
  }
}

async function keyFor(
  context: Context,
  { url, token }: { url: string; token: string },
): Promise<string> {
  if (!token.startsWith(pairPrefix)) return token
  const device = context.host.kind === 'phone' ? 'Phone' : 'Computer'
  const response = await context
    .http(`${url.replace(/\/+$/, '')}/api/pair`, {
      method: 'POST',
      own: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: token, name: device }),
    })
    .catch((error) => {
      const { host } = new URL(url)
      throw new UserError(
        isUntrusted(error)
          ? noTrust(host)
          : `${host} could not be reached. Is this ${device.toLowerCase()} in the same network?`,
      )
    })
  if (response.status === 403)
    throw new UserError('This code was used already or is too old. Make a new one on the server.')
  return keyIn(context, url, response)
}

const minute = 60_000
const day = 24 * 60 * minute

/** When each place was last asked who answers there. */
const looks = new Map<string | undefined, number>()

/**
 * Who answers now, when that is someone who has not refused the password in the last day. So the device may be at home
 * again, after another one refused it in a strange network.
 */
async function meet(
  context: Context,
  place: Place,
  pause: number,
  refusals: Record<string, number> = {},
): Promise<string | undefined> {
  const now = context.now()
  if (Math.abs(now - (looks.get(place.id) ?? 0)) < pause) return undefined
  looks.set(place.id, now)
  const who = await whoAnswers(context, place)
  return who && Math.abs(now - (refusals[who] ?? 0)) >= day ? who : undefined
}

export async function syncIfDue(context: Context, pause = 5 * minute): Promise<void> {
  // Whoever said yes and then closed the screen with the code is waiting for this.
  const open = await readOpen(context)
  if (open?.code && context.now() < open.until)
    await finishCloud(context, open.kind, undefined, true).catch(() => {})
  // In turn, so that a pull to refresh does not send a password again that is being refused at this moment.
  await inTurn(context, 'due', async () => {
    const place = await readPlace(context)
    if (!place) return
    const status = await readStatus(context)
    const { at = 0, error, signedOut, refusals, limitedUntil = 0 } = status ?? {}
    const isRefused = signedOut || refusals
    const isLimited = context.now() < limitedUntil
    // An error from before the network was back says nothing now. A later time is from a clock that was ahead.
    const back = onlineSince.get(context.db) ?? 0
    const isOver = error && at < back && back <= context.now()
    // A wrong password that is sent again and again gets the account locked. But some storages refuse by mistake.
    const least = isLimited ? 60 * minute : pause
    const every = isRefused ? day : isOver && !isLimited ? 0 : least
    // A time that lies ahead is from a clock that was wrong for a moment.
    if (Math.abs(context.now() - at) >= every) return syncNow(context, false)
    const met = isRefused && (await meet(context, place, least, refusals))
    if (met) return syncNow(context, true, met)
  })
}

/** A sign-in that is not finished yet. */
type Open = Invitation & { kind: CloudKind }

const readOpen = ({ db, userId }: Context) => readValue<Open | null>(db, userId, openKey)

const writeOpen = (context: Context, open: Open | null) => saveValue(context, openKey, open)

/**
 * Begins to sign in at a cloud storage. The answer tells what to show. Someone who comes back from the page of the
 * provider finds the same code again, also when Android ended the app in the meantime.
 */
export const startCloud = (
  context: Context,
  kind: CloudKind,
): Promise<Pick<Invitation, 'code' | 'url' | 'interval'>> =>
  inTurn(context, 'sign-in', async () => {
    const registration = registrationOf(context, kind)
    let open = await readOpen(context)
    if (open?.kind !== kind || open.until < context.now() + minute) {
      try {
        open = { kind, ...(await clouds[kind].start(context, registration)) }
      } catch (error) {
        throw reachable(error, context, kind)
      }
      await writeOpen(context, open)
    }
    const { code, url, interval } = open
    return { code, url, interval }
  })

/**
 * Asks whether the person said yes. The first round comes after that, with sync.now or the next time one is due. In the
 * background, `isQuiet` leaves a no for the screen, which tells the person about it.
 */
export const finishCloud = (
  context: Context,
  kind: CloudKind,
  code?: string,
  isQuiet = false,
): Promise<'done' | 'waiting' | 'slower'> =>
  inTurn(context, 'sign-in', async () => {
    const registration = registrationOf(context, kind)
    const open = await readOpen(context)
    if (open?.kind !== kind) {
      const state = await syncState(context)
      // Another window was faster.
      if (state.kind === kind && !state.signedOut) return 'done'
      throw new UserError('This code is too old. Start again.')
    }
    let tokens: Awaited<ReturnType<(typeof clouds)[CloudKind]['finish']>>
    try {
      tokens = await clouds[kind].finish(context, registration, { key: open.key, code })
    } catch (error) {
      const problem = reachable(error, context, kind)
      // The next question follows anyway, so a short break in the connection does not matter.
      if (problem.status === 503 && !code && context.now() < open.until) return 'waiting'
      // Someone who brought a wrong code may bring the right one next.
      if (!code && !isQuiet) await writeOpen(context, null)
      throw problem
    }
    if (typeof tokens === 'string') return tokens
    await partPush(context, { kind, tokens })
    await writePlace(context, await arrive(context, { kind, tokens }))
    await writeOpen(context, null)
    return 'done'
  })

const reachable = (error: unknown, { host }: Context, kind: CloudKind) =>
  error instanceof UserError
    ? error
    : new UserError(
        `${clouds[kind].name} could not be reached.${host.kind === 'server' ? '' : ' Check your connection.'}`,
        503,
      )
