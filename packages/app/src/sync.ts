import type { CloudKind, Input, Output } from '@flugpost/core'
import { useEffect, useState } from 'react'
import { useClient, useData, useRun } from './data.ts'
import { t } from './language.ts'
import { toast } from './toast.ts'

export type { CloudKind } from '@flugpost/core'
export type PlaceKind = Input<'sync.connect'>['kind']
type SyncState = Output<'sync.state'>

const cloudNames: Record<CloudKind, string> = {
  drive: 'Google Drive',
  dropbox: 'Dropbox',
  onedrive: 'OneDrive',
}
const cloudKinds = Object.keys(cloudNames) as CloudKind[]
export const isCloud = (kind: PlaceKind | CloudKind): kind is CloudKind => kind in cloudNames

export const placeNames: Record<PlaceKind | CloudKind, string> = {
  ...cloudNames,
  webdav: 'Nextcloud, pCloud and others',
  folder: 'Folder',
  server: 'Flugpost server',
}

const aboutPlaces: Partial<Record<PlaceKind | CloudKind, string>> = {
  webdav: 'Also MagentaCLOUD, Koofr, HiDrive, GMX, WEB.DE and every other storage with WebDAV',
  folder: 'A folder that another program carries to your other devices, such as Syncthing',
  server: 'Your own server, also used in the browser',
}

/** What to know before choosing a place. */
export function aboutSync({ can }: SyncState): string {
  const names = cloudKinds.filter((kind) => can[kind]).map((kind) => cloudNames[kind])
  return [
    t(
      can.server
        ? 'Feeds, folders, rules, settings, bookmarks, notes and what you have read stay the same on all your devices. AI keys never leave this one.'
        : 'For devices that sync through a cloud and not with this server.',
    ),
    t('Choose the same storage and account on every device.'),
    ...(names.length > 0
      ? [t('Flugpost sees only its own folder in {names}.', { names: names.join(', ') })]
      : []),
  ].join(' ')
}

/**
 * Nobody looks into the settings while all seems well. So this tells when only the person can make syncing work again:
 * at the start, and after each try to sign in, which is once a day. Not where that is shown anyway.
 */
export function useSyncStopped(isShown: boolean, open: () => void) {
  const { at, error, signedOut, isFull } = useData('sync.state').data ?? {}
  // biome-ignore lint/correctness/useExhaustiveDependencies: a full storage is tried every few minutes
  useEffect(() => {
    if (!(signedOut || isFull) || isShown) return
    toast(`${t('Syncing has stopped.')} ${error}`, {
      tone: 'error',
      action: signedOut ? { label: t('Sign in again'), run: open } : undefined,
    })
  }, [signedOut ? at : isFull])
}

/** Where someone can keep a copy that all their devices use. */
export const syncPlaces = ({ can }: SyncState) =>
  [
    ...cloudKinds.filter((kind) => can[kind]),
    'webdav' as const,
    ...(can.folder ? ['folder' as const] : []),
    ...(can.server ? ['server' as const] : []),
  ].map((kind) => ({ kind, name: placeNames[kind], about: aboutPlaces[kind] }))

/** Cloud storages that cannot be used here, because nobody registered this build or this server there. */
export function missingClouds({ can }: SyncState): string {
  const names = cloudKinds.filter((kind) => !can[kind]).map((kind) => cloudNames[kind])
  if (names.length === 0) return ''
  return t(can.server ? 'Not in this build: {names}.' : 'Not set up on this server: {names}.', {
    names: names.join(', '),
  })
}

export const aboutMissing = 'https://github.com/Pyrax/Flugpost/blob/main/docs/sync.md#registration'

/** A storage that speaks WebDAV. Whoever uses a known one does not have to look for its address. */
export interface Storage {
  id: string
  name: string
  /** Missing when only the person knows it. */
  address?: (user: string) => string
  hint: string
}

const mailHint =
  'The user name is your e-mail address. With two-factor sign-in, you need an app password.'

const nextcloud: Storage = {
  id: 'nextcloud',
  name: 'Nextcloud',
  hint: 'Nextcloud creates an app password under Settings, Security.',
}

const otherStorage: Storage = {
  id: 'other',
  name: 'Another one',
  hint: 'Look for WebDAV in the help of your storage. It names the address.',
}

export const storages: Storage[] = [
  nextcloud,
  {
    id: 'pcloud-eu',
    name: 'pCloud, Europe',
    address: () => 'https://ewebdav.pcloud.com',
    hint: 'pCloud allows this in paid plans, and only without two-factor sign-in.',
  },
  {
    id: 'pcloud-us',
    name: 'pCloud, USA',
    address: () => 'https://webdav.pcloud.com',
    hint: 'pCloud allows this in paid plans, and only without two-factor sign-in.',
  },
  {
    id: 'magentacloud',
    name: 'MagentaCLOUD',
    address: () => 'https://magentacloud.de/remote.php/webdav',
    hint: 'MagentaCLOUD wants a password of its own for WebDAV. You create it in its settings.',
  },
  {
    id: 'koofr',
    name: 'Koofr',
    address: () => 'https://app.koofr.net/dav/Koofr',
    hint: 'The user name is your e-mail address. Koofr creates an app password in its settings.',
  },
  {
    id: 'hidrive',
    name: 'STRATO HiDrive',
    address: (user) =>
      `https://webdav.hidrive.strato.com/users/${encodeURIComponent(user.trim().toLowerCase())}`,
    hint: 'Turn on WebDAV in HiDrive first. The user name is in small letters.',
  },
  {
    id: 'gmx',
    name: 'GMX',
    address: () => 'https://webdav.mc.gmx.net',
    hint: mailHint,
  },
  {
    id: 'webde',
    name: 'WEB.DE',
    address: () => 'https://webdav.smartdrive.web.de',
    hint: mailHint,
  },
  otherStorage,
]

/** The WebDAV address behind what someone typed. For Nextcloud, the address of any of its pages is enough. */
export function storageAddress(storage: Storage, typed: string, user: string): string {
  if (storage.address) return storage.address(user)
  const address = typed
    .trim()
    .replace(/[?#].*$/, '')
    .replace(/\/+$/, '')
  return storage.id !== 'nextcloud' || /\/remote\.php\//.test(address)
    ? address
    : `${address.replace(/\/(index\.php|apps|login|settings|f|s)(\/.*)?$/, '')}/remote.php/webdav`
}

/** The storage behind an address that was saved. */
export const storageOf = (url: string): Storage =>
  storages.find(({ address }) => address && hostOf(address('')) === hostOf(url)) ??
  (/\/remote\.php\/webdav$/.test(url) ? nextcloud : otherStorage)

const hostOf = (url: string) => url.split('/')[2]

/** What to call the place that is in use. Android has addresses for folders, which nobody can read. */
export function placeTitle(
  { kind, name = '', url = '' }: SyncState,
  nameFolder = (folder: string) => folder,
): string {
  if (!kind) return ''
  if (isCloud(kind)) return cloudNames[kind]
  if (kind === 'folder') return `${t(placeNames.folder)}: ${nameFolder(name)}`
  if (kind !== 'webdav') return `${t(placeNames[kind])}: ${name}`
  const storage = storageOf(url)
  return storage.address ? t(storage.name) : name
}

/**
 * Signing in at a cloud storage, on the page of its provider. Google and Microsoft want a code from here and are asked
 * until the person has typed it in. Dropbox shows a code there, which `finish` takes. `busy` is the first round, which
 * can take a while. `onDone` may come when the person has left the screen already.
 */
export function useCloud(kind: CloudKind, onDone: () => void) {
  const run = useRun()
  const client = useClient()
  const [invitation, setInvitation] = useState<Output<'sync.startCloud'>>()
  const [busy, setBusy] = useState(false)
  const sync = async () => {
    setBusy(true)
    await run('sync.now', {})
    setBusy(false)
    onDone()
  }
  // biome-ignore lint/correctness/useExhaustiveDependencies: one sign-in for each time this opens
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let isGone = false
    void run('sync.startCloud', { kind }).then((invitation) => {
      if (isGone) return
      if (!invitation) return onDone()
      setInvitation(invitation)
      if (!invitation.code) return
      let seconds = invitation.interval
      const wait = () => {
        timer = setTimeout(ask, seconds * 1000)
      }
      const ask = async () => {
        const result = await run('sync.finishCloud', { kind })
        if (result && result.state === 'done') return sync()
        if (isGone) return
        if (!result) return onDone()
        if (result.state === 'slower') seconds += 5
        wait()
      }
      wait()
    })
    return () => {
      isGone = true
      clearTimeout(timer)
    }
  }, [client])
  const finish = async (code: string) => {
    setBusy(true)
    const result = await run('sync.finishCloud', { kind, code })
    if (result && result.state === 'done') await sync()
    else setBusy(false)
  }
  return { invitation, busy, finish }
}
