import { expect, test } from 'vitest'
import { fakePost, password } from './post.ts'
import { createWebdav } from './services.ts'
import { rss, setup, start } from './setup.ts'

const site = (name: string) => `https://${name}.example/feed`
const [alpha, beta] = [site('alpha'), site('beta')]
/** No feed rests for longer than half a day. */
const long = 13 * 60

/** A phone that loads news only on Wi-Fi, and follows these feeds. `answer` comes before their websites. */
async function phoneWith(pages: Record<string, string>, answer = (_: string) => {}) {
  const network = { isOnWifi: true }
  const storage = createWebdav()
  const post = fakePost({
    INBOX: [{ from: 'news@paper.example', name: 'Paper', subject: 'Issue 1', at: start }],
  })
  const host = {
    kind: 'phone',
    isOnWifi: async () => network.isOnWifi,
    openMail: post.openMail,
  } as const
  const app = await setup(pages, host, (url, options) => {
    answer(url)
    return url.startsWith('https://cloud.example/') ? storage.http(url, options) : undefined
  })
  const { client, engine, requests } = app
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  await client.call('settings.update', { wifiOnly: true })
  await engine.tick()
  return {
    ...app,
    network,
    storage,
    post,
    /** What a round asks for by itself after so many minutes. */
    async round(minutes: number, isShort = false) {
      app.pass(minutes)
      requests.length = 0
      await engine.tick(isShort)
      return requests.map(({ url }) => url)
    },
    titles: async () =>
      (await client.call('articles.list', {})).articles.map(({ title }) => title).sort(),
    states: () =>
      engine.system.db.all('SELECT failures, error FROM feeds WHERE mail IS NULL ORDER BY url'),
  }
}

test('news wait for Wi-Fi, and come at once when someone asks for them', async () => {
  const pages = { [alpha]: rss('Alpha', [{ title: 'One' }]) }
  const { client, network, post, round, titles } = await phoneWith(pages)
  const server = 'imap.mail.example'
  const { id } = await client.call('mail.connect', { address: 'me@mail.example', password, server })
  await client.call('mail.follow', { mailbox: id, name: 'Paper' })

  network.isOnWifi = false
  pages[alpha] = rss('Alpha', [{ title: 'Two', age: 0 }, { title: 'One' }])
  pages[beta] = rss('Beta', [{ title: 'Three' }])
  const visits = post.state.connections
  for (const isShort of [false, true]) expect(await round(long, isShort)).toEqual([])
  expect(post.state.connections).toBe(visits)
  expect(await titles()).toEqual(['Issue 1', 'One'])

  await client.call('feeds.add', { url: beta })
  expect(await titles()).toContain('Three')
  await client.call('feeds.refresh', {})
  expect(await titles()).toEqual(['Issue 1', 'One', 'Three', 'Two'])
  expect(post.state.connections).toBeGreaterThan(visits)
  // Nor are their pictures looked up until then.
  expect(await round(0)).toEqual([])
  network.isOnWifi = true
  expect(await round(0)).toContain('https://site.example/Two')

  network.isOnWifi = false
  expect(await round(long)).toEqual([])
  // The feeds are still due, so nobody waits for longer than the next round.
  network.isOnWifi = true
  expect(await round(0)).toContain(alpha)
  network.isOnWifi = false
  await client.call('settings.update', { wifiOnly: false })
  expect(await round(long)).toContain(alpha)
})

test('what someone read goes to their other devices over mobile data too, but not this choice', async () => {
  const { client, network, storage, round } = await phoneWith({
    [alpha]: rss('Alpha', [{ title: 'One' }]),
  })
  await client.call('sync.connect', {
    kind: 'webdav',
    user: 'ada',
    password: 'app password',
    url: 'https://cloud.example/dav',
  })
  network.isOnWifi = false
  await client.call('settings.update', { order: 'oldest' })
  storage.log.length = 0
  const asked = await round(long)
  expect(storage.log.some((line) => line.startsWith('PUT'))).toBe(true)
  expect(asked.filter((url) => !url.startsWith('https://cloud.example/'))).toEqual([])
  const files = [...storage.files.values()].map(({ text }) => text).join()
  const kept = JSON.stringify(await client.call('data.export', {}))
  for (const text of [files, kept]) {
    expect(text).toContain('oldest')
    expect(text).not.toContain('wifiOnly')
  }
})

test('nobody is to blame when someone leaves the Wi-Fi in the middle of a round', async () => {
  const names = Array.from({ length: 20 }, (_, index) => `paper${index}`)
  const pages = Object.fromEntries(
    names.map((name) => [site(name), rss(name, [{ title: `News of ${name}` }])]),
  )
  let left = Number.POSITIVE_INFINITY
  const phone = await phoneWith(pages, () => {
    if (--left < 0) phone.network.isOnWifi = false
    if (left < 0) throw new Error('ENOTFOUND')
  })
  const { client, network, round, states } = phone
  left = 3
  const asked = await round(long)
  // Six are asked at the same time, and the others not any more.
  expect(asked.length).toBeLessThan(10)
  expect(await states()).toEqual(names.map(() => ({ failures: 0, error: null })))

  left = Number.POSITIVE_INFINITY
  network.isOnWifi = true
  const visited = new Set(await round(1))
  expect(names.filter((name) => !visited.has(site(name))).length).toBeLessThanOrEqual(3)
  const { feeds } = await client.call('feeds.list', {})
  expect(new Set(feeds.map(({ fetchedAt }) => fetchedAt)).size).toBeLessThanOrEqual(2)
})

test('feeds that someone checked without a network do not look broken until the next Wi-Fi', async () => {
  let silent: string[] = []
  const pages = { [alpha]: rss('Alpha', [{ title: 'One' }]), [beta]: rss('Beta', []) }
  const { client, network, round, states, pass } = await phoneWith(pages, (url) => {
    if (silent.includes(url)) throw new Error('ENOTFOUND')
  })
  silent = [alpha, beta]
  pass(5)
  network.isOnWifi = false
  const { broken } = await client.call('feeds.refresh', {})
  expect(broken).toHaveLength(2)
  await round(6)
  expect(await states()).toEqual(Array(2).fill({ failures: 0, error: null }))

  // But one that is down while another works is worth a word.
  silent = [beta]
  await client.call('feeds.refresh', {})
  await round(long)
  expect(await states()).toEqual([
    { failures: 0, error: null },
    { failures: 1, error: 'The website could not be found.' },
  ])
})

test('nothing waits where nobody can tell the network', async () => {
  for (const kind of ['server', 'desktop', 'browser'] as const) {
    const { client, engine, requests, pass } = await setup(
      { [alpha]: rss('Alpha', [{ title: 'One' }]) },
      { kind },
    )
    await client.call('feeds.add', { url: alpha })
    await expect(client.call('settings.update', { wifiOnly: true })).rejects.toThrow('on a phone')
    // It would be there after someone copied the database of a phone to a computer.
    await engine.system.db.run(
      "INSERT INTO settings (user_id, key, value, updated_at) VALUES ('local', 'wifiOnly', 'true', 0)",
    )
    pass(long)
    requests.length = 0
    await engine.tick()
    expect(requests.map(({ url }) => url)).toContain(alpha)
    await client.call('settings.update', { wifiOnly: false })
  }
})
