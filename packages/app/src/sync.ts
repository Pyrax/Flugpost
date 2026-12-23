import type { Input, Output } from '@flugpost/core'
import { useEffect, useState } from 'react'
import { useClient, useRun } from './data.ts'

export type PlaceKind = Input<'sync.connect'>['kind']

export const placeNames: Record<PlaceKind | 'drive', string> = {
  server: 'Flugpost server',
  folder: 'Folder',
  webdav: 'WebDAV',
  drive: 'Google Drive',
}

/** Where someone can keep a copy that all their devices use. */
export const syncPlaces = ({ can }: Output<'sync.state'>) =>
  [
    {
      kind: 'folder' as const,
      about: 'A folder that another program syncs, such as Dropbox, Syncthing or iCloud',
      possible: can.folder,
    },
    {
      kind: 'drive' as const,
      about: 'A hidden app folder in your Google Drive. Flugpost sees nothing else there.',
      possible: can.drive,
    },
    {
      kind: 'webdav' as const,
      about: 'Nextcloud, ownCloud and many hard drives in home networks',
      possible: true,
    },
    {
      kind: 'server' as const,
      about: 'Your own server, also used in the browser',
      possible: true,
    },
  ].filter(({ possible }) => possible)

/** Asks Google for a code and waits until the person has typed it in on Google's own page. */
export function useDriveCode(onDone: () => void) {
  const run = useRun()
  const client = useClient()
  const [code, setCode] = useState<Output<'sync.startDrive'>>()
  // biome-ignore lint/correctness/useExhaustiveDependencies: one code for each time this opens
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>
    let isGone = false
    void run('sync.startDrive', {}).then((code) => {
      if (isGone) return
      if (!code) return onDone()
      setCode(code)
      const ask = async () => {
        const result = await client
          .call('sync.finishDrive', { deviceCode: code.deviceCode })
          .catch(() => undefined)
        if (isGone) return
        if (!result || result.done) return onDone()
        timer = setTimeout(ask, code.interval * 1000)
      }
      timer = setTimeout(ask, code.interval * 1000)
    })
    return () => {
      isGone = true
      clearTimeout(timer)
    }
  }, [])
  return code
}
