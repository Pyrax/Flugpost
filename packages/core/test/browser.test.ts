import { expect, test } from 'vitest'
import { ShutOutError } from '../src/index.ts'
import { rss, setup } from './setup.ts'

const day = 24 * 60

/** A page in a browser, where only the websites that are named here let it read them. */
const browser = (pages: Record<string, string> = {}) =>
  setup(pages, { kind: 'browser' }, (url) =>
    url in pages ? undefined : Promise.reject(new ShutOutError(url)),
  )

const closed = 'https://closed.example/feed'

test('follows a feed that lets no page in, for the other devices to read', async () => {
  const { client, engine, requests, pass } = await browser()
  const { id } = await client.call('feeds.add', { url: closed })
  const [feed] = (await client.call('feeds.list', {})).feeds
  expect(feed).toMatchObject({ id, title: 'closed.example', isGone: false })
  expect(feed?.error).toMatch(/lets no page in a browser read it/)

  // Asking again makes no sense, but the website may change its mind.
  requests.length = 0
  pass(60)
  await engine.tick()
  expect(requests).toEqual([])
  pass(day)
  await engine.tick()
  expect(requests.map(({ url }) => url)).toEqual([closed])
})

test('finds feeds behind websites that let no page in', async () => {
  const open = 'https://open.example/'
  const { client } = await browser({
    [open]: '<link rel="alternate" type="application/rss+xml" href="/news"><title>Open</title>',
  })
  const find = async (url: string) =>
    (await client.call('feeds.find', { url })).feeds.map(({ url, title, isClosed }) => [
      url,
      title,
      isClosed,
    ])
  // A page may be open while its feed is not.
  expect(await find(open)).toEqual([[`${open}news`, 'open.example', true]])
  // The catalog knows this one.
  expect(await find('techcrunch.com')).toEqual([
    ['https://techcrunch.com/feed/', 'TechCrunch', true],
  ])
  expect(await find('@ada@social.example').catch(({ message }) => message)).toMatch(
    /^social.example does not let a page in a browser look for its feed/,
  )
  await expect(find('closed.example')).rejects.toThrow('Enter the address of the feed itself')
})

test('says which website lets no page in', async () => {
  const { client } = await browser({
    'https://open.example/feed': rss('Open', [{ title: 'One' }]),
  })
  await client.call('feeds.add', { url: 'https://open.example/feed' })
  const [article] = (await client.call('articles.list', {})).articles
  await expect(client.call('articles.loadFull', { id: article?.id as string })).rejects.toThrow(
    'site.example does not let a page in a browser read it. Flugpost on your phone or computer can.',
  )
  const storage = {
    kind: 'webdav' as const,
    url: 'https://cloud.example',
    user: 'a',
    password: 'b',
  }
  await expect(client.call('sync.connect', storage)).rejects.toThrow(/^cloud.example does not let/)
  expect((await client.call('sync.state', {})).can.server).toBe(false)
})
