import { pairPrefix } from './accounts.ts'
import { type Context, UserError } from './context.ts'
import { first } from './db.ts'
import { hashId, newId } from './id.ts'
import { applyMutes } from './muting.ts'
import { readValue, writeValue } from './settings.ts'
import { mergeSnapshot, type Snapshot, snapshotSchema, takeSnapshot } from './sync.ts'

/** Where devices meet. Each place holds snapshots and needs no other service from Flugpost. */
export type Place =
  | { kind: 'server'; url: string; token: string }
  | { kind: 'folder'; folder: string }
  | { kind: 'webdav'; url: string; user: string; password: string }
  | { kind: 'drive'; refreshToken: string }

export interface SyncState {
  kind?: Place['kind']
  /** What to show for the place, never a secret. */
  name?: string
  at?: number
  error?: string
}

interface Progress {
  at: number
  error?: string
  /** Fingerprint of what was sent last, so that nothing is sent twice. */
  sent?: string
}

const placeKey = 'secret:sync'
const stateKey = 'device:sync'
const fileName = 'flugpost.json'

export const readPlace = (context: Context) =>
  readValue<Place | null>(context.db, context.userId, placeKey)

export async function writePlace(context: Context, place: Place | null): Promise<void> {
  const time = context.now()
  await context.db.batch([
    writeValue(context.userId, placeKey, place, time),
    writeValue(context.userId, stateKey, null, time),
  ])
  context.changed('settings')
}

export async function syncState(context: Context): Promise<SyncState> {
  const place = await readPlace(context)
  if (!place) return {}
  const progress = await readValue<Progress | null>(context.db, context.userId, stateKey)
  const name =
    place.kind === 'folder'
      ? place.folder
      : place.kind === 'drive'
        ? 'Google Drive'
        : new URL(place.url).host
  return { kind: place.kind, name, at: progress?.at, error: progress?.error }
}

export async function syncNow(context: Context): Promise<SyncState> {
  const { db, userId, now } = context
  const place = await readPlace(context)
  if (!place) return {}
  const before = await readValue<Progress | null>(db, userId, stateKey)
  let next: Progress
  try {
    next = { at: now(), sent: await exchange(context, place, before?.sent) }
  } catch (error) {
    next = {
      at: now(),
      sent: before?.sent,
      error:
        error instanceof UserError
          ? error.message
          : 'url' in place
            ? `${new URL(place.url).host} could not be reached.`
            : 'The place for syncing could not be reached.',
    }
  }
  const { sql, params } = writeValue(userId, stateKey, next, now())
  await db.run(sql, params)
  context.changed('settings')
  return syncState(context)
}

/** A code that a phone scanned works once. This changes it for the key that the phone keeps. */
export async function keyFor(
  context: Context,
  { url, token }: { url: string; token: string },
): Promise<string> {
  if (!token.startsWith(pairPrefix)) return token
  const response = await context
    .http(`${url.replace(/\/+$/, '')}/api/pair`, {
      method: 'POST',
      own: true,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ code: token, name: 'Phone' }),
    })
    .catch(() => {
      throw new UserError(
        `${new URL(url).host} could not be reached. Is this phone in the same network?`,
      )
    })
  if (response.status === 403)
    throw new UserError('This code was used already or is too old. Make a new one on the server.')
  const { key } = (response.ok ? JSON.parse(response.text) : {}) as { key?: string }
  if (!key) throw new UserError(`The server answered with error ${response.status}.`)
  return key
}

export async function syncIfDue(context: Context, every = 5 * 60_000): Promise<void> {
  if (!(await readPlace(context))) return
  const progress = await readValue<Progress | null>(context.db, context.userId, stateKey)
  if (context.now() - (progress?.at ?? 0) >= every) await syncNow(context)
}

async function exchange(
  context: Context,
  place: Place,
  sent?: string,
): Promise<string | undefined> {
  if (place.kind === 'server') {
    const snapshot = await takeSnapshot(context.db, context.userId, context.now())
    const response = await context.http(`${place.url.replace(/\/+$/, '')}/api/call/sync.exchange`, {
      method: 'POST',
      own: true,
      maxBytes: 60_000_000,
      timeout: 60_000,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${place.token}` },
      body: JSON.stringify({ data: snapshot }),
    })
    if (response.status === 401)
      throw new UserError('The server no longer accepts this device. Connect it again.')
    if (!response.ok) throw new UserError(`The server answered with error ${response.status}.`)
    await take(context, response.text)
    return undefined
  }
  const store =
    place.kind === 'folder'
      ? await folderStore(context, place)
      : place.kind === 'webdav'
        ? webdavStore(context, place)
        : await driveStore(context, place)
  for (const text of await store.read()) await take(context, text)
  const snapshot = await takeSnapshot(context.db, context.userId, context.now())
  const fingerprint = hashId(JSON.stringify({ ...snapshot, savedAt: 0 }))
  if (fingerprint !== sent) await store.write(JSON.stringify(snapshot))
  return fingerprint
}

/** Takes over what changed elsewhere. New mute rules then also count for the articles that are here. */
export async function bringIn(
  context: Context,
  snapshot: Snapshot,
  restores = false,
): Promise<void> {
  const { db, userId, host, changed } = context
  const rules = () =>
    first<{ state: string }>(
      db,
      "SELECT count(*) || ' ' || total(updated_at) AS state FROM rules WHERE user_id = ?",
      [userId],
    )
  const before = await rules()
  if (!(await mergeSnapshot(context, snapshot, { isShared: host.kind === 'server', restores })))
    return
  const after = await rules()
  if (before?.state !== after?.state) await applyMutes(context)
  changed('feeds', 'articles', 'settings', 'rules', 'summaries')
}

async function take(context: Context, text: string): Promise<void> {
  let data: unknown
  try {
    data = JSON.parse(text)
  } catch {
    return // Another device is still writing this file.
  }
  const parsed = snapshotSchema.safeParse(data)
  if (!parsed.success)
    throw new UserError(
      'The synced data comes from a newer version of Flugpost. Update this device.',
    )
  await bringIn(context, parsed.data)
}

interface Store {
  read(): Promise<string[]>
  write(text: string): Promise<void>
}

/** Every device writes its own file, so a folder synced by Dropbox, Syncthing or Drive never gets conflicts. */
async function folderStore(
  context: Context,
  { folder }: Extract<Place, { kind: 'folder' }>,
): Promise<Store> {
  const { files } = context.host
  if (!files) throw new UserError('This device cannot sync with a folder.')
  let device = await readValue<string>(context.db, context.userId, 'device:id')
  if (!device) {
    device = newId(context.now())
    const { sql, params } = writeValue(context.userId, 'device:id', device, context.now())
    await context.db.run(sql, params)
  }
  const own = `flugpost-${device}.json`
  return {
    async read() {
      const names = (await files.list(folder)).filter(
        (name) => /^flugpost-[a-z0-9]+\.json$/.test(name) && name !== own,
      )
      const texts = await Promise.all(names.map((name) => files.read(folder, name)))
      return texts.filter((text) => text !== undefined)
    },
    write: (text) => files.write(folder, own, text),
  }
}

function webdavStore(
  { http }: Context,
  { url, user, password }: Extract<Place, { kind: 'webdav' }>,
): Store {
  const file = `${url.replace(/\/+$/, '')}/${fileName}`
  const headers = {
    Authorization: `Basic ${btoa(String.fromCharCode(...new TextEncoder().encode(`${user}:${password}`)))}`,
  }
  let version: string | null = null
  const check = (status: number) => {
    if (status === 401 || status === 403)
      throw new UserError('The storage did not accept the name or password.')
    if (status === 404 || status === 409)
      throw new UserError('This folder does not exist in the storage.')
    if (status >= 400 && status !== 412)
      throw new UserError(`The storage answered with error ${status}.`)
  }
  return {
    async read() {
      const response = await http(file, { headers, own: true, maxBytes: 60_000_000 })
      if (response.status === 404) return []
      check(response.status)
      version = response.headers.get('etag')
      return [response.text]
    },
    async write(text) {
      // 412 means another device was faster. The next round merges its changes first.
      const response = await http(file, {
        method: 'PUT',
        own: true,
        body: text,
        timeout: 60_000,
        headers: {
          ...headers,
          'Content-Type': 'application/json',
          ...(version ? { 'If-Match': version } : {}),
        },
      })
      check(response.status)
    },
  }
}

const drive = 'https://www.googleapis.com/drive/v3/files'

/** The hidden folder that Google Drive gives every app. Flugpost cannot see any other file. */
async function driveStore(
  context: Context,
  { refreshToken }: Extract<Place, { kind: 'drive' }>,
): Promise<Store> {
  const { access_token: token } = await googleToken(context, {
    grant_type: 'refresh_token',
    refresh_token: refreshToken,
  })
  if (!token) throw new UserError('Google Drive no longer accepts this device. Connect it again.')
  const headers = { Authorization: `Bearer ${token}` }
  let id: string | undefined
  return {
    async read() {
      const list = await context.http(
        `${drive}?spaces=appDataFolder&fields=files(id)&q=${encodeURIComponent(`name='${fileName}'`)}`,
        { headers },
      )
      if (!list.ok) throw new UserError(`Google Drive answered with error ${list.status}.`)
      id = (JSON.parse(list.text) as { files: { id: string }[] }).files[0]?.id
      if (!id) return []
      const file = await context.http(`${drive}/${id}?alt=media`, { headers, maxBytes: 60_000_000 })
      return file.ok ? [file.text] : []
    },
    async write(text) {
      if (!id) {
        const created = await context.http(drive, {
          method: 'POST',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: JSON.stringify({ name: fileName, parents: ['appDataFolder'] }),
        })
        id = (JSON.parse(created.text) as { id: string }).id
      }
      const saved = await context.http(
        `${drive.replace('/drive/', '/upload/drive/')}/${id}?uploadType=media`,
        {
          method: 'PATCH',
          headers: { ...headers, 'Content-Type': 'application/json' },
          body: text,
          timeout: 60_000,
        },
      )
      if (!saved.ok) throw new UserError(`Google Drive answered with error ${saved.status}.`)
    },
  }
}

export interface GoogleAnswer {
  access_token?: string
  refresh_token?: string
  error?: string
  device_code?: string
  user_code?: string
  verification_url?: string
  interval?: number
}

const form = (values: Record<string, string>) =>
  Object.entries(values)
    .map(([key, value]) => `${key}=${encodeURIComponent(value)}`)
    .join('&')

async function google(
  context: Context,
  path: string,
  values: Record<string, string>,
): Promise<GoogleAnswer> {
  const client = context.host.google
  if (!client) throw new UserError('This version of Flugpost was built without Google Drive.')
  const response = await context.http(`https://oauth2.googleapis.com/${path}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form({
      client_id: client.id,
      ...(path === 'token' ? { client_secret: client.secret } : {}),
      ...values,
    }),
  })
  return JSON.parse(response.text) as GoogleAnswer
}

const googleToken = (context: Context, values: Record<string, string>) =>
  google(context, 'token', values)

/** Signing in with a short code works the same on computers, phones and servers, without a redirect address. */
export const startDrive = (context: Context) =>
  google(context, 'device/code', { scope: 'https://www.googleapis.com/auth/drive.appdata' })

export const finishDrive = (context: Context, deviceCode: string) =>
  googleToken(context, {
    grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
    device_code: deviceCode,
  })

export async function receive(context: Context, data: unknown): Promise<Snapshot> {
  const parsed = snapshotSchema.safeParse(data)
  if (!parsed.success)
    throw new UserError('This device uses another version of Flugpost. Update both.')
  await bringIn(context, parsed.data)
  return takeSnapshot(context.db, context.userId, context.now())
}
