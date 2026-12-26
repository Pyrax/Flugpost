import { expect, test } from 'vitest'
import { placeTitle, serverIn, storageAddress, storageOf, storages } from '../src/sync.ts'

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

test('one address is enough to connect with a server', () => {
  const token = 'once-8sJ2-_kd93jfk20dkfj30fkj3'
  for (const url of ['https://news.example.org/', 'http://192.168.1.4:4400/', 'nas/flugpost/'])
    expect(serverIn(` ${url}#/connect/${token}\n`)).toEqual({ url, token })
  expect(serverIn('https://news.example.org')).toBeUndefined()
  expect(serverIn('https://news.example.org/#/settings/sync')).toBeUndefined()
})

test('a known storage keeps its name after connecting', () => {
  const can = { folder: false, server: true, drive: false, dropbox: false, onedrive: false }
  for (const one of storages) {
    const url = storageAddress(one, 'https://cloud.example.org', 'ada@example.org')
    expect(storageOf(url).id).toBe(one.id)
    expect(placeTitle({ kind: 'webdav', name: 'the host', url, can, host: 'phone' })).toBe(
      one.address ? one.name : 'the host',
    )
  }
})
