import { expect, test } from 'vitest'
import { setKeep } from '../src/store.ts'

setKeep({ read: () => undefined, write: () => {} })
const { placeTitle, storageAddress, storageOf, storages } = await import('../src/sync.ts')
const storage = (id: string) => storages.find((entry) => entry.id === id) as (typeof storages)[0]

test('for Nextcloud, the address of any of its pages is enough', () => {
  for (const page of [
    'https://cloud.example.org',
    'https://cloud.example.org/',
    'https://cloud.example.org/index.php/apps/files/?dir=/',
    'https://cloud.example.org/apps/dashboard/',
    'https://cloud.example.org/settings/user/security',
    'https://cloud.example.org/login?redirect_url=/apps/files',
    'https://cloud.example.org/f/123',
    ' https://cloud.example.org/remote.php/webdav/ ',
  ])
    expect(storageAddress(storage('nextcloud'), page, 'ada')).toBe(
      'https://cloud.example.org/remote.php/webdav',
    )
  expect(
    storageAddress(storage('nextcloud'), 'example.org/nextcloud/settings/user/security', 'ada'),
  ).toBe('example.org/nextcloud/remote.php/webdav')
  expect(storageAddress(storage('other'), 'https://nas.home/files/', 'ada')).toBe(
    'https://nas.home/files',
  )
})

test('a known storage keeps its name after connecting', () => {
  const can = { folder: false, server: true, drive: false, dropbox: false, onedrive: false }
  for (const one of storages) {
    const url = storageAddress(one, 'https://cloud.example.org', 'ada@example.org')
    expect(storageOf(url).id).toBe(one.id)
    expect(placeTitle({ kind: 'webdav', name: 'the host', url, can })).toBe(
      one.address ? one.name : 'the host',
    )
  }
})
