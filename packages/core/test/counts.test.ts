import { expect, test } from 'vitest'
import { rss, setup, start } from './setup.ts'

const feed = 'https://alpha.example/feed'
const other = 'https://beta.example/feed'

test('knows how many articles are unread, whatever happens to articles and marks', async () => {
  const { client, engine } = await setup({
    [feed]: rss('Alpha', [{ title: 'One' }, { title: 'Two' }, { title: 'Three' }]),
    [other]: rss('Beta', [{ title: 'Four' }]),
  })
  const { db } = engine.system
  for (const url of [feed, other]) await client.call('feeds.add', { url })
  const { feeds } = await client.call('feeds.list', {})
  const [alpha, beta] = feeds.map(({ id }) => id) as [string, string]
  const { articles } = await client.call('articles.list', {})
  const idOf = (name: string) => articles.find(({ title }) => title === name)?.id as string
  const [one, two] = [idOf('One'), idOf('Two')]

  const add = `INSERT INTO articles (id, feed_id, guid, title, excerpt, content, published_at, fetched_at, story_id)
    VALUES ('new', ?, '', '', '', '', ?, ?, '')`
  const mark =
    'INSERT INTO marks (user_id, article_id, read, muted, updated_at) VALUES (?, ?, ?, ?, 0)'
  const steps: [sql: string, params: (string | number)[], alpha: number, beta: number][] = [
    [mark, ['local', one, 1, 0], 2, 1],
    ['UPDATE marks SET muted = 1 WHERE article_id = ?', [one], 2, 1],
    ['UPDATE marks SET read = 0 WHERE article_id = ?', [one], 2, 1],
    ['UPDATE marks SET article_id = ? WHERE article_id = ?', [two, one], 2, 1],
    ['UPDATE marks SET muted = 0 WHERE article_id = ?', [two], 3, 1],
    ['UPDATE marks SET read = 1 WHERE article_id = ?', [two], 2, 1],
    ['UPDATE articles SET feed_id = ? WHERE id = ?', [beta, two], 2, 1],
    ['UPDATE articles SET feed_id = ? WHERE id = ?', [alpha, two], 2, 1],
    ['DELETE FROM marks WHERE article_id = ?', [two], 3, 1],
    // Another device may have read it before the feed brings it here.
    [mark, ['local', 'new', 1, 0], 3, 1],
    [add, [alpha, start, start], 3, 1],
    ["DELETE FROM articles WHERE id = 'new'", [], 3, 1],
    ["DELETE FROM marks WHERE article_id = 'new'", [], 3, 1],
    [add, [beta, start, start], 3, 2],
    // What someone else reads changes nothing here.
    [mark, ['ada', 'new', 1, 0], 3, 2],
    ['DELETE FROM articles WHERE feed_id = ?', [beta], 3, 0],
  ]
  for (const [sql, params, ...expected] of steps) {
    await db.run(sql, params)
    const { feeds, unread } = await client.call('feeds.list', {})
    expect([sql, ...feeds.map(({ unread }) => unread)]).toEqual([sql, ...expected])
    const list = await client.call('articles.list', { view: 'unread' })
    expect(list.articles).toHaveLength(unread)
    expect((await client.call('home.get', {})).unread).toBe(unread)
  }

  // A mistake would not stay for longer than a day.
  await db.run('UPDATE feeds SET article_count = 99')
  await db.run('UPDATE read_counts SET count = 99')
  await engine.prune()
  expect((await client.call('feeds.list', {})).unread).toBe(3)
})
