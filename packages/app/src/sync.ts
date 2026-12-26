import type { CloudKind, Input, Output } from '@flugpost/core'
import { useEffect, useState } from 'react'
import { useClient, useRun } from './data.ts'
import { t } from './language.ts'
import { useVisit } from './lists.ts'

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
export function aboutSync({ can, host }: SyncState): string {
  const names = cloudKinds.filter((kind) => can[kind]).map((kind) => cloudNames[kind])
  return [
    t(
      host !== 'server'
        ? 'Feeds, folders, alerts, filters, settings, bookmarks, notes, summaries and what you have read stay the same on all your devices. AI keys never leave this one.'
        : 'For devices that sync through a cloud and not with this server.',
    ),
    t('Choose the same storage and account on every device.'),
    ...(names.length > 0
      ? [t('Flugpost sees only its own folder in {names}.', { names: names.join(', ') })]
      : []),
  ].join(' ')
}

/** Where someone can keep a copy that all their devices use. */
export const syncPlaces = ({ can, host }: SyncState) =>
  [
    ...cloudKinds.filter((kind) => can[kind]),
    'webdav' as const,
    ...(can.folder ? ['folder' as const] : []),
    ...(can.server ? ['server' as const] : []),
  ].map((kind) => ({
    kind,
    name: placeNames[kind],
    about:
      kind === 'webdav' && host === 'browser'
        ? 'Only a storage that lets pages of others in, which most do not'
        : aboutPlaces[kind],
  }))

/** Cloud storages that cannot be used here, because nobody registered this build or this server there. */
export function missingClouds({ can, host }: SyncState): string {
  const names = cloudKinds.filter((kind) => !can[kind]).map((kind) => cloudNames[kind])
  if (names.length === 0) return ''
  const list = { names: names.join(', ') }
  if (host === 'server') return t('Not set up on this server: {names}.', list)
  // Only programs can sign in to the others.
  if (host === 'browser') return t('Only in the apps: {names}.', list)
  return t('Not in this version of Flugpost: {names}.', list)
}

export const aboutMissing = ({ host }: SyncState) =>
  `https://github.com/Pyrax/Flugpost/blob/main/docs/${host === 'browser' ? 'browser.md#set-it-up' : 'sync.md#registration'}`

/** A storage that speaks WebDAV. Whoever uses a known one does not have to look for its address. */
interface Storage {
  id: string
  name: string
  /** Missing when only the person knows it. */
  address?: (user: string) => string
  /** Where to find an address that has to be typed. */
  addressHint?: string
  /** What to know about the name and password. */
  hint?: string
}

const mailHint =
  'The user name is your email address. With two-factor sign-in, you need an app password.'

const pcloudHint = 'pCloud allows this in paid plans, and only without two-factor sign-in.'

const nextcloud: Storage = {
  id: 'nextcloud',
  name: 'Nextcloud',
  addressHint: 'The address in your browser while your Nextcloud is open.',
  hint: 'Best is an app password, which Nextcloud makes under Settings, Security.',
}

const otherStorage: Storage = {
  id: 'other',
  name: 'Another one',
  addressHint: 'Look for WebDAV in the help of your storage. It names the address.',
}

export const storages: Storage[] = [
  nextcloud,
  {
    id: 'pcloud-eu',
    name: 'pCloud, Europe',
    address: () => 'https://ewebdav.pcloud.com',
    hint: pcloudHint,
  },
  {
    id: 'pcloud-us',
    name: 'pCloud, USA',
    address: () => 'https://webdav.pcloud.com',
    hint: pcloudHint,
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
    hint: 'The user name is your email address. Koofr creates an app password in its settings.',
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

export const storageCalled = (id: string): Storage =>
  storages.find((storage) => storage.id === id) ?? nextcloud

/** What an address holds that a Flugpost server shows for its apps, such as https://server/#/connect/CODE. */
export function serverIn(typed: string): { url: string; token: string } | undefined {
  const [, url, token] = /^(.+)#\/connect\/([\w-]{20,})$/.exec(typed.trim()) ?? []
  return url && token ? { url, token } : undefined
}

/** The storage behind an address that was saved. */
export const storageOf = (url: string): Storage =>
  storages.find(({ address }) => address && hostOf(address('')) === hostOf(url)) ??
  (/\/remote\.php\/webdav$/.test(url) ? nextcloud : otherStorage)

const hostOf = (url: string) => url.split('/')[2]

/** What to call the place that is in use. */
export function placeTitle({ kind, name = '', url = '' }: SyncState): string {
  if (!kind) return ''
  if (isCloud(kind)) return cloudNames[kind]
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
  const visit = useVisit()
  const client = useClient()
  const [invitation, setInvitation] = useState<Output<'sync.startCloud'>>()
  const [busy, setBusy] = useState(false)
  const sync = async () => {
    setBusy(true)
    const isSynced = await run('sync.now', {})
    setBusy(false)
    // The feeds are here now, but not yet their articles.
    if (isSynced) void visit()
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
