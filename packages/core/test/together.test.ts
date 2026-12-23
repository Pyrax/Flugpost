import { expect, test } from 'vitest'
import { createSession, createUser, login, readSession, setPassword } from '../src/accounts.ts'
import type { Host } from '../src/index.ts'
import { rss, setup } from './setup.ts'

const feed = 'https://alpha.example/feed'
const pages = () => ({
  [feed]: rss('Alpha', [{ title: 'One', text: '<p>First <b>text</b></p>' }, { title: 'Two' }]),
})

/** Folders that several devices share. */
function sharedFiles() {
  const disk = new Map<string, string>()
  const files: Host['files'] = {
    read: async (folder, path) => disk.get(`${folder}/${path}`),
    write: async (folder, path, content) => {
      disk.set(`${folder}/${path}`, content)
    },
    list: async (folder) =>
      [...disk.keys()]
        .filter((path) => path.startsWith(`${folder}/`))
        .map((path) => path.slice(folder.length + 1)),
  }
  return { disk, files }
}

test('two devices end up the same, whatever the order', async () => {
  const { files } = sharedFiles()
  const laptop = await setup(pages(), { files })
  const phone = await setup(pages(), { files })
  await laptop.client.call('feeds.add', { url: feed })
  await laptop.client.call('sync.connect', { kind: 'folder', folder: 'sync' })
  await phone.client.call('sync.connect', { kind: 'folder', folder: 'sync' })
  await phone.engine.tick()

  const [article] = (await phone.client.call('articles.list', {})).articles
  phone.pass(1)
  await phone.client.call('articles.mark', {
    ids: [article?.id ?? ''],
    read: true,
    bookmarked: true,
  })
  await phone.client.call('articles.note', { id: article?.id ?? '', text: 'Remember this' })
  laptop.pass(1)
  await laptop.client.call('settings.update', { theme: 'station' })
  await phone.client.call('sync.now', {})
  await laptop.client.call('sync.now', {})
  await phone.client.call('sync.now', {})

  expect(await laptop.client.call('articles.get', { id: article?.id ?? '' })).toMatchObject({
    read: true,
    bookmarked: true,
    noteText: 'Remember this',
  })
  expect((await phone.client.call('settings.get', {})).theme).toBe('station')
})

test('writes bookmarks and notes into a folder and to a webhook', async () => {
  const { disk, files } = sharedFiles()
  const { client, engine, pages: web, requests, pass } = await setup(pages(), { files })
  web['https://hook.example/in'] = 'ok'
  await client.call('feeds.add', { url: feed })
  await client.call('settings.update', {
    markdown: { folder: 'vault/News', webhook: 'https://hook.example/in' },
    digests: { daily: false },
  })
  const [article] = (await client.call('articles.list', { query: 'One' })).articles
  await client.call('articles.mark', { ids: [article?.id ?? ''], bookmarked: true })
  await client.call('articles.note', { id: article?.id ?? '', text: 'Mine' })
  pass(1)
  await engine.tick()
  expect([...disk.keys()]).toEqual(['vault/News/Articles/2026-12-23 One.md'])
  expect([...disk.values()][0]).toContain('## Note\n\nMine')
  expect([...disk.values()][0]).toContain('First **text**')
  const sent = requests.filter(({ url }) => url === 'https://hook.example/in')
  expect(sent).toHaveLength(1)
  expect(JSON.parse(sent[0]?.body ?? '')).toMatchObject({
    type: 'article',
    path: 'Articles/2026-12-23 One.md',
  })
  pass(1)
  await engine.tick()
  expect(requests.filter(({ url }) => url === 'https://hook.example/in')).toHaveLength(1)
})

test('signs people in and forgets old sessions with a new password', async () => {
  const { engine } = await setup()
  const { system } = engine
  const id = await createUser(system, { name: 'Ada', password: 'correct horse', role: 'owner' })
  expect(await login(system, 'ada', 'correct horse')).toBe(id)
  expect(await login(system, 'ada', 'wrong horse')).toBeUndefined()
  const token = await createSession(system, id, 'web', 'Browser')
  expect(await readSession(system, token)).toMatchObject({ userId: id, name: 'Ada', role: 'owner' })
  await setPassword(system, id, 'another horse')
  expect(await readSession(system, token)).toBeUndefined()
})

test('gives a group its feeds and takes them back', async () => {
  const { engine } = await setup(pages())
  const owner = engine.client(
    await createUser(engine.system, { name: 'Ada', role: 'owner' }),
    'owner',
  )
  const { id } = await owner.call('accounts.invite', { name: 'Ben' })
  const member = engine.client(id, 'member')
  const { id: feedId } = await owner.call('feeds.add', { url: feed })
  const { id: groupId } = await owner.call('groups.save', {
    name: 'Press',
    members: [id],
    feeds: [feedId],
  })

  const given = await member.call('feeds.list', {})
  expect(given.folders[0]?.name).toBe('Press')
  await expect(member.call('feeds.remove', { id: feedId })).rejects.toThrow(
    'comes from the group Press',
  )
  await expect(member.call('accounts.list', {})).rejects.toThrow('Only an administrator')
  await owner.call('groups.save', { id: groupId, name: 'Press', members: [], feeds: [feedId] })
  expect((await member.call('feeds.list', {})).feeds).toHaveLength(0)
})
