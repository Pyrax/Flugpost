import { expect, test } from 'vitest'
import { parsePage } from '../src/feed/page.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { addressAt, sources } from '../src/feed/sources.ts'
import { diffWords, fromMarkdown, parseContent, toMarkdown } from '../src/index.ts'
import { isSafePattern } from '../src/rules.ts'
import { fileName, frontMatter } from '../src/saving.ts'

test('drops everything from article HTML that could run or track', () => {
  const nodes = parseContent(
    `<p onclick="x()">Hi <a href="javascript:alert(1)">you</a><script>alert(1)</script></p>
     <img src="/a.jpg" onerror="x()"><img src="https://t.example/p.gif" width="1"><iframe src="javascript:x"></iframe><svg><a href="x">s</a></svg>`,
    'https://site.example/post',
  )
  expect(nodes).toEqual([
    { tag: 'p', children: ['Hi ', { tag: 'a', children: ['you'] }] },
    { tag: 'img', children: [], src: 'https://site.example/a.jpg' },
  ])
})

test('writes Markdown that reads back the same', () => {
  const html = `<h1>Title</h1><p>Some <b>bold</b> and <i>quiet</i> <a href="https://a.example/x_(1)">link</a> with 2*3*4.</p>
    <ul><li>One<ul><li>Nested</li></ul></li><li>Two</li></ul><blockquote><p>Said</p><p>so</p></blockquote>
    <pre><code>let a = "*"\n  b</code></pre><table><tr><th>A</th><th>B</th></tr><tr><td>1</td><td>x|y</td></tr></table>`
  const markdown = toMarkdown(parseContent(html))
  expect(markdown).toMatchInlineSnapshot(`
    "## Title

    Some **bold** and *quiet* [link](<https://a.example/x_(1)>) with 2\\*3\\*4.

    - One
        - Nested
    - Two

    > Said
    >
    > so

    \`\`\`
    let a = "*"
      b
    \`\`\`

    | A | B |
    | --- | --- |
    | 1 | x\\|y |"
  `)
  expect(toMarkdown(fromMarkdown(markdown))).toBe(markdown)
})

test('makes file names and front matter that every system accepts', () => {
  expect(fileName('What? A/B: "test" #1 [draft]...')).toBe('What A B test 1 draft')
  expect(fileName('???')).toBe('Untitled')
  expect(frontMatter({ title: 'Say "hi": now', tags: ['a', 'b'], empty: '', count: 2 })).toBe(
    '---\ntitle: "Say \\"hi\\": now"\ntags: ["a", "b"]\ncount: 2\n---\n',
  )
})

test('shows a change word by word', () => {
  const changes = diffWords('one two three', 'one four three')
  expect(
    changes
      .filter(({ type }) => type !== 'added')
      .map(({ text }) => text)
      .join(''),
  ).toBe('one two three')
  expect(
    changes
      .filter(({ type }) => type !== 'removed')
      .map(({ text }) => text)
      .join(''),
  ).toBe('one four three')
})

test('refuses patterns that can freeze the app', () => {
  expect(isSafePattern('(a+)+$')).toBe(false)
  expect(isSafePattern('CVE-\\d{4}-\\d+')).toBe(true)
})

test('takes the best picture and a short name from a feed', () => {
  const size = (width: number) =>
    `<media:content width="${width}" url="https://img.example/${width}.jpg"/>`
  const { title, articles } = parseFeed(
    `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel>
      <title>Phys.org - latest science and technology news stories</title><link>https://phys.example</link>
      <item><title>One</title><link>https://phys.example/1</link>${size(140)}${size(1200)}${size(700)}</item></channel></rss>`,
    'https://phys.example/rss',
  )
  expect(title).toBe('Phys.org')
  expect(articles[0]?.imageUrl).toBe('https://img.example/700.jpg')
})

test('finds the address of a feed from a name or a link', () => {
  const at = (id: string, text: string) => {
    const source = sources.find((entry) => entry.id === id)
    return source && addressAt(source, text, 'de')
  }
  expect(at('youtube', '@veritasium')).toBe('https://www.youtube.com/@veritasium')
  expect(at('youtube', 'https://www.youtube.com/channel/UCHnyfMqiRRG1u-2MsSQLbXA/videos')).toBe(
    'https://www.youtube.com/feeds/videos.xml?channel_id=UCHnyfMqiRRG1u-2MsSQLbXA',
  )
  expect(at('youtube', 'https://www.youtube.com/watch?v=abc')).toBeUndefined()
  expect(at('google-news', 'Züge & Nacht')).toBe(
    'https://news.google.com/rss/search?q=Z%C3%BCge%20%26%20Nacht&hl=de&gl=DE&ceid=DE:de',
  )
  expect(at('reddit', 'r/linux')).toBe('https://www.reddit.com/r/linux/.rss')
  expect(at('reddit', 'night trains')).toBe(
    'https://www.reddit.com/search.rss?q=night%20trains&sort=new',
  )
  expect(at('mastodon', '@ada@social.example')).toBe('https://social.example/@ada.rss')
  expect(at('github', 'https://github.com/tauri-apps/tauri/issues?q=1')).toBe(
    'https://github.com/tauri-apps/tauri/releases.atom',
  )
  expect(at('github', 'https://github.com/a/b/commits/main')).toBe(
    'https://github.com/a/b/commits/main.atom',
  )
  expect(at('github', 'torvalds')).toBe('https://github.com/torvalds.atom')
  expect(at('arxiv', 'cs.CL')).toBe('https://rss.arxiv.org/rss/cs.CL')
  expect(at('arxiv', 'language models')).toContain('all:%22language%20models%22')
  expect(at('wikipedia', 'Fliegendes Schiff')).toContain('title=Fliegendes%20Schiff&action')
  expect(at('gitlab', 'https://git.example/team/app/-/tags')).toBe(
    'https://git.example/team/app/-/tags?format=atom&sort=updated_desc',
  )
  for (const source of sources)
    if (source.rules) expect(addressAt(source, source.example), source.id).toMatch(/^https:/)
})

test('reads the list of articles on a page without a feed', () => {
  const card = (n: number) => `<li class="card"><img data-src="/p${n}.jpg">
    <h3><a href="/news/story-${n}?ref=list">Story number ${n} &lt;of&gt; many</a></h3>
    <p>What happened in story number ${n}, told in one long sentence.</p>
    <time datetime="2026-12-0${n}">long ago</time> <a href="/news/story-${n}#comments">12 comments</a></li>`
  const { title, articles } = parsePage(
    `<title>News | The Example Company of Berlin</title><nav><h3><a href="/about-the-company">About the company</a></h3></nav>
     <ul>${[1, 2, 3].map(card).join('')}</ul><footer><a href="/imprint-and-privacy">A very long link about privacy</a></footer>`,
    'https://example.com/news',
  )
  expect(title).toBe('News')
  expect(articles).toHaveLength(3)
  expect(articles[1]).toMatchObject({
    url: 'https://example.com/news/story-2?ref=list',
    title: 'Story number 2 <of> many',
    excerpt: 'What happened in story number 2, told in one long sentence.',
    imageUrl: 'https://example.com/p2.jpg',
    publishedAt: Date.parse('2026-12-02'),
  })
})
