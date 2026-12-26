import type { Feed, Folder } from '@flugpost/core'
import { expect, test } from 'vitest'
import { sortByFolder } from '../src/feeds.ts'

const folder = (id: string, name: string) => ({ id, name }) as Folder
const feed = (title: string, folderId: string | null) =>
  ({ id: title, title, url: `https://${title.toLowerCase()}.example/feed`, folderId }) as Feed

const data = {
  folders: [folder('w', 'World'), folder('s', 'Science'), folder('e', 'Empty')],
  feeds: [feed('Orbit', 's'), feed('Hafenpost', 'w'), feed('Meridian', 'w'), feed('Worlds', null)],
  unread: 0,
} as unknown as Parameters<typeof sortByFolder>[0]

const names = (words?: string) => {
  const { folders, rest } = sortByFolder(data, words)
  return {
    folders: folders.map(({ folder, feeds }) => [folder.name, ...feeds.map(({ title }) => title)]),
    rest: rest.map(({ title }) => title),
  }
}

test('puts the feeds into their folders, also into one that has none yet', () => {
  expect(names()).toEqual({
    folders: [['World', 'Hafenpost', 'Meridian'], ['Science', 'Orbit'], ['Empty']],
    rest: ['Worlds'],
  })
})

test('finds feeds by their name or address, and all of them by the name of their folder', () => {
  expect(names('hafen')).toEqual({ folders: [['World', 'Hafenpost']], rest: [] })
  expect(names('orbit.example')).toEqual({ folders: [['Science', 'Orbit']], rest: [] })
  expect(names('world')).toEqual({
    folders: [['World', 'Hafenpost', 'Meridian']],
    rest: ['Worlds'],
  })
  expect(names('nothing')).toEqual({ folders: [], rest: [] })
})
