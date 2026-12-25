import { expect, test } from 'vitest'
import { shorten } from '../src/ai/results.ts'
import { parseFeed, placeOf } from '../src/feed/parse.ts'
import { migrations } from '../src/schema.ts'
import type { Snapshot } from '../src/snapshot.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { setup, start } from './setup.ts'

const story = 'https://site.example/story'
const onHackerNews = 'https://news.ycombinator.com/item?id=41'
const onLobsters = 'https://lobste.rs/s/abc123/story'
const onReddit = 'https://www.reddit.com/r/linux/comments/abc/story/'

const a = (href: string, text = href) => `<a href="${href}">${text}</a>`
/** What hnrss.org writes below each text. */
const counts = (page: string, points = 12) =>
  `<p>Comments URL: ${a(page)}</p> <p>Points: ${points}</p> <p># Comments: 5</p>`

interface Item {
  title?: string
  link?: string
  comments?: string
  text?: string
}
const feedOf = (items: Item[], name = 'News') =>
  `<rss version="2.0"><channel><title>${name}</title><link>https://${name.toLowerCase()}.example</link>${items
    .map(
      ({ title = 'Night trains return to Europe', link = story, comments, text = '' }) =>
        `<item><title>${title}</title><link>${link}</link><guid isPermaLink="false">${title}</guid>
        <pubDate>${new Date(start - 3600_000).toUTCString()}</pubDate>${comments ? `<comments>${comments}</comments>` : ''}
        <description><![CDATA[${text}]]></description></item>`,
    )
    .join('')}</channel></rss>`

test('finds where people discuss an article', () => {
  const waysOf = (item: Item) => {
    const [article] = parseFeed(feedOf([item]), 'https://news.example/rss').articles
    return [article?.url, article?.discussion]
  }
  expect(waysOf({ comments: onHackerNews, text: a(onHackerNews, 'Comments') })).toEqual([
    story,
    onHackerNews,
  ])
  // The other formats of hnrss.org only have it in their text.
  const text = `<p>Article URL: ${a(story)}</p> ${counts(onHackerNews)}`
  expect(waysOf({ text })).toEqual([story, onHackerNews])
  // The article itself is what people discuss.
  const question = { link: onHackerNews, comments: onHackerNews }
  expect(waysOf({ ...question, text: `<p>Why?</p><hr>${counts(onHackerNews)}` })).toEqual([
    onHackerNews,
    undefined,
  ])
  // A blog names its own page, and that may even be all it says.
  for (const end of ['#comments', '/#respond', '?utm_source=rss#comments'])
    expect(waysOf({ comments: `http://www.site.example/story${end}` })).toEqual([story, undefined])
  expect(waysOf({ comments: 'https://forum.site.example/t/8' })[1]).toBe(
    'https://forum.site.example/t/8',
  )
  for (const comments of ['javascript:alert(1)', '12'])
    expect(waysOf({ comments })).toEqual([story, undefined])

  const by = 'submitted by &#32; <a href="https://www.reddit.com/user/x"> /u/x </a> <br/>'
  const post = (link: string) => ({
    link: onReddit,
    text: `${by} <span>${a(link, '[link]')}</span> &#32; <span>${a(onReddit, '[comments]')}</span>`,
  })
  expect(waysOf(post(story))).toEqual([story, onReddit])
  for (const own of [onReddit, 'https://i.redd.it/cat.jpg'])
    expect(waysOf(post(own))).toEqual([onReddit, undefined])

  expect([onHackerNews, onReddit, onLobsters, 'https://www.a.example/1'].map(placeOf)).toEqual([
    'Hacker News',
    'Reddit',
    'Lobsters',
    'a.example',
  ])
})

test('names the discussion once, and hands it on with the article', async () => {
  const hackerNews = 'https://hnrss.org/newest'
  const text = `<p>Article URL: ${a(story)}</p> ${counts(onHackerNews)}`
  const question = 'Ask HN: Which night train?'
  const pages = {
    [hackerNews]: feedOf([
      { comments: onHackerNews, text },
      {
        title: question,
        link: `${onHackerNews}2`,
        comments: `${onHackerNews}2`,
        text: `<p>I look for one.</p><p>Points: to the west</p><hr>${counts(`${onHackerNews}2`)}`,
      },
    ]),
    'https://paper.example/rss': feedOf([{ text: '<p>They are back.</p>' }], 'Paper'),
  }
  const { client, engine } = await setup(pages)
  for (const url of Object.keys(pages)) await client.call('feeds.add', { url })
  const { articles } = await client.call('articles.list', {})
  const find = (feed: string, title = 'Night') =>
    articles.find((row) => row.feedTitle === feed && row.title.startsWith(title))?.id ?? ''
  const all = await engine.system.db.all<{ id: string; title: string; url: string }>(
    "SELECT a.id, a.title, f.url FROM articles a JOIN feeds f ON f.id = a.feed_id WHERE a.title LIKE 'Night%'",
  )
  const [own = '', other = ''] = [hackerNews, 'https://paper.example/rss'].map(
    (feed) => all.find(({ url }) => url === feed)?.id,
  )
  const article = await client.call('articles.get', { id: own })
  expect(article).toMatchObject({ url: story, discussion: onHackerNews, content: '' })
  expect(shorten('articles.get', article, String)).toContain(`"discussion":"${onHackerNews}"`)
  // Of a question, only its text is left. Its page has the answers.
  expect(await client.call('articles.get', { id: find('News', 'Ask') })).toMatchObject({
    url: `${onHackerNews}2`,
    discussion: null,
    content: '<p>I look for one.</p><p>Points: to the west</p>',
  })
  // The same story from a newspaper, which knows nothing about it.
  expect(await client.call('articles.get', { id: other })).toMatchObject({
    discussion: onHackerNews,
    content: '<p>They are back.</p>',
  })
  expect(articles.filter(({ title }) => title.startsWith('Night'))).toEqual([
    expect.objectContaining({ discussion: onHackerNews }),
  ])

  await client.call('articles.mark', { ids: [own], bookmarked: true })
  const { content } = await client.call('markdown.get', { articleId: own })
  expect(content).toContain(`\ndiscussion: "${onHackerNews}"\n`)
  expect(content).toContain(`\n\n[Discussion on Hacker News](${onHackerNews})\n`)

  const data = (await client.call('data.export', {})) as Snapshot
  expect(data.bookmarks).toMatchObject([{ discussion: onHackerNews }])
  // An older version leaves it out, and someone may have written into the file.
  const kept = async (change: object) => {
    const bookmarks = data.bookmarks.map((one) => ({ ...one, ...change }))
    const { client } = await setup()
    await client.call('data.import', { data: { ...data, bookmarks } })
    return (await client.call('articles.list', { view: 'bookmarks' })).articles[0]?.discussion
  }
  expect(await kept({})).toBe(onHackerNews)
  expect(await kept({ discussion: undefined })).toBe(onHackerNews)
  expect(await kept({ discussion: 'javascript:alert(1)', content: '' })).toBe(null)
})

test('an update finds the discussions of articles that are here already', async () => {
  const db = openNodeDb(':memory:')
  const step = migrations.findIndex((statements) => statements.join().includes('discussion'))
  for (const sql of migrations.slice(0, step).flat()) await db.run(sql)
  await db.run('CREATE TABLE schema_version (version INTEGER NOT NULL)')
  await db.run('INSERT INTO schema_version (version) VALUES (?)', [step])
  const feeds = ['https://hnrss.org/newest', 'https://lobste.rs/rss', 'https://golem.example/rss']
  const texts = [
    `<p>Article URL: ${a(story)}</p> ${counts(onHackerNews)}`,
    `<p>${a(onLobsters, 'Comments')}</p>`,
    `<p>${a(onLobsters, 'Someone else')} writes about it.</p>`,
  ]
  for (const [index, url] of feeds.entries()) {
    await db.run('INSERT INTO feeds (id, url, fetch_url, title) VALUES (?, ?, ?, ?)', [
      url,
      url,
      url,
      'News',
    ])
    await db.run(
      `INSERT INTO articles (id, feed_id, guid, url, title, excerpt, content, published_at, fetched_at, story_id)
        VALUES (?, ?, 'x', ?, 'One', '', ?, 1, 1, ?)`,
      [`${index}`, url, story, texts[index] ?? '', `${index}`],
    )
  }
  await setup({}, {}, undefined, db)
  expect(await db.all('SELECT discussion FROM articles ORDER BY id')).toEqual(
    [onHackerNews, onLobsters, null].map((discussion) => ({ discussion })),
  )
})

test('learns about a discussion later, without an edit or a new article', async () => {
  const feed = 'https://news.example/rss'
  const text = '<p>They are back.</p>'
  const { client, engine, pages, pass } = await setup({ [feed]: feedOf([{ text }]) })
  await client.call('feeds.add', { url: feed })
  const [row] = (await client.call('articles.list', {})).articles
  const ids = [row?.id ?? '']
  await client.call('articles.mark', { ids, read: true })
  pages[feed] = feedOf([{ text, comments: onLobsters }])
  pass(120)
  await engine.tick()
  expect((await client.call('articles.list', {})).articles).toMatchObject([
    { id: ids[0], url: story, discussion: onLobsters, read: true, editedAt: null },
  ])
})
