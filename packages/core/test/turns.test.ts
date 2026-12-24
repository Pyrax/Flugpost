import { expect, test } from 'vitest'
import { openNodeDb } from '../src/sqlite-node.ts'
import { rss, setup } from './setup.ts'

const alpha = 'https://alpha.example/feed'
const beta = 'https://beta.example/feed'

/** Writes as slowly as on a phone, and counts how many feeds do so at the same time. */
function slowDb() {
  const db = openNodeDb(':memory:')
  const writing = { now: 0, most: 0 }
  const batch: typeof db.batch = async (statements) => {
    writing.most = Math.max(writing.most, ++writing.now)
    await new Promise((resolve) => setTimeout(resolve, 30))
    await db.batch(statements).finally(() => writing.now--)
  }
  return { db: { ...db, batch }, writing }
}

test('feeds do not wait until others are written, but still know their stories and alerts', async () => {
  const { db, writing } = slowDb()
  const web = {
    [alpha]: rss('Alpha', [{ title: 'Start' }]),
    [beta]: rss('Beta', [{ title: 'Begin' }]),
  }
  const { client, engine, pass } = await setup(web, { kind: 'phone' }, undefined, db)
  for (const url of [alpha, beta]) await client.call('feeds.add', { url })
  const visit = async (first: string, second: string) => {
    web[alpha] = rss('Alpha', [{ title: first }])
    web[beta] = rss('Beta', [{ title: second }])
    writing.most = 0
    pass(60)
    await engine.tick()
  }

  await visit('Volcano erupts near Grindavik in Iceland', 'Iceland: volcano erupts near Grindavik')
  expect(writing.most).toBe(2)
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ others }) => others.length)).toContain(1)

  const spec = { terms: ['/CVE-\\d+/'], maxPerDay: 1 }
  await client.call('rules.save', { kind: 'alert', name: 'CVEs', spec })
  await visit('CVE-1 found', 'CVE-2 found')
  const alerts = (await client.call('notices.list', {})).filter(({ kind }) => kind === 'alert')
  expect(alerts.map(({ status }) => status).sort()).toEqual(['held', 'new'])
})

test('a feed is loaded once to follow it, and nobody waits for its icon', async () => {
  const web = { [alpha]: rss('Alpha', [{ title: 'Start' }]) }
  let answer = () => {}
  const website = new Promise<never>((_, refuse) => {
    answer = () => refuse(new Error('No website'))
  })
  const { client, engine, pass, requests } = await setup(web, {}, (url) =>
    url === alpha ? undefined : website,
  )
  const { feeds } = await client.call('feeds.find', { url: alpha })
  await client.call('feeds.add', { url: feeds[0]?.url ?? '' })
  // It is also asked whether it is still there, because the other website gives no answer.
  const loaded = () => requests.filter(({ url, isGlance }) => url === alpha && !isGlance).length
  expect(loaded()).toBe(1)
  expect((await client.call('articles.list', {})).articles).toHaveLength(1)

  // The next visit asks again.
  answer()
  web[alpha] = rss('Alpha', [{ title: 'Start' }, { title: 'News' }])
  pass(60)
  await engine.tick()
  expect(loaded()).toBe(2)
  expect((await client.call('articles.list', {})).articles).toHaveLength(2)
})

test('two engines can open a database that is still to be set up', async () => {
  const db = openNodeDb(':memory:')
  const engines = await Promise.all([setup({}, {}, undefined, db), setup({}, {}, undefined, db)])
  for (const { client } of engines)
    expect((await client.call('feeds.list', {})).feeds).toHaveLength(0)
})
