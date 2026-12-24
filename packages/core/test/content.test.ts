import { expect, test } from 'vitest'
import { extractArticle } from '../src/content/extract.ts'
import { toHtml } from '../src/content/html.ts'
import { continueTeaser } from '../src/content/whole.ts'
import { pageMark, parsePage, readFeed } from '../src/feed/page.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { addressAt, sources } from '../src/feed/sources.ts'
import { diffWords, fromMarkdown, parseContent, toMarkdown } from '../src/index.ts'
import { compilePattern } from '../src/pattern.ts'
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

test('finds patterns in the time it takes to read the text once', () => {
  const cases: [pattern: string, yes: string[], no: string[]][] = [
    ['CVE-\\d{4}-\\d+', ['see cve-2026-12345.'], ['CVE-26-1']],
    [
      '^(iPhone|Pixel) \\d+( Pro)?$',
      ['iPhone 19', 'pixel 12 pro'],
      ['New iPhone 19', 'Pixel 12 XL'],
    ],
    ['\\b(rust|go)\\b', ['Rust 2.0', 'Learn go'], ['Trust', 'gone']],
    ['[^a-z\\]]{2,3}x', ['12x', '1234x'], ['1x', '1]x']],
    ['colou?r|gr[ae]y', ['color', 'GREY'], ['colr']],
    ['\\p{Lu}\\.\\s*\\u{1F600}', ['A. \u{1F600}'], ['A \u{1F600}']],
    ['(?:ab){2,}c{0}d', ['ababababd'], ['abd', 'ababcd']],
  ]
  for (const [pattern, yes, no] of cases) {
    const { test } = compilePattern(pattern) ?? { test: () => undefined }
    expect([pattern, ...yes.map(test)]).toEqual([pattern, ...yes.map(() => true)])
    expect([pattern, ...no.map(test)]).toEqual([pattern, ...no.map(() => false)])
  }
  // JavaScript would need longer than the universe is old for the first three.
  const long = 'a'.repeat(20_000)
  for (const pattern of ['(a+)+$b', '^(a|a)*b', 'a*a*a*a*a*b', '(((a*)*)*)*b'])
    expect(compilePattern(pattern)?.test(long)).toBe(false)
  for (const pattern of ['(', 'a(?=b)', '(a)\\1', '(((a{99}){99}){99})'])
    expect(compilePattern(pattern)).toBeUndefined()
})

test('gives articles back as harmless HTML that still says the same', () => {
  const html = `<div onclick="x()"><h1>Big</h1><p>One &lt;b&gt; <a href="/two" onclick="x()">two</a><br>three</p>
    <script>steal()</script><ul><li>A<li><p>B</p></ul><pre>a\n\n  b</pre><img src=x.jpg onerror=steal() alt='"q"'>
    <iframe src="https://video.example/1"></iframe><table><tr><td>1</td></tr></table></div>`
  const nodes = parseContent(html, 'https://news.example/')
  const clean = toHtml(nodes)
  expect(clean).not.toMatch(/script|steal|onclick|onerror/)
  expect(clean).toContain('<a href="https://news.example/two">two</a>')
  expect(parseContent(clean)).toEqual(nodes)
})

test('keeps the size of pictures, so that their place is there before they are', () => {
  const html = '<img src="https://a.example/a.jpg" width="800" height="450">'
  const [image] = parseContent(html)
  expect(image).toMatchObject({ width: '800', height: '450' })
  expect(toHtml([image as never])).toContain('width="800" height="450"')
  expect(parseContent('<img src="https://a.example/a.jpg" width="100%" height="">')).toEqual([
    { tag: 'img', children: [], src: 'https://a.example/a.jpg' },
  ])
})

test('goes on where a teaser stopped, or keeps a summary above the article', () => {
  const read = (html: string) => parseContent(html, 'https://a.example/')
  const whole = read(
    '<figure><img src="/big.jpg"></figure><p>The council met on <a href="/m">Monday</a> and agreed on a plan for the old harbour.</p><p>Work begins in spring.</p>',
  )
  const cut = continueTeaser(
    read('The council met on Monday and agreed on a plan … <a href="/x">Read more</a>'),
    whole,
  )
  expect(cut.goesOn).toBe(true)
  // The line someone has read stays the first one, and the picture above it moves below.
  expect(toHtml(cut.start)).toMatch(/^<p>The council met on .* harbour\.<\/p>$/)
  expect(toHtml(cut.rest)).toMatch(/^<figure>.*<\/figure><p>Work begins in spring\.<\/p>$/)

  const summary = read('<p>After years of argument there is a decision about the harbour.</p>')
  expect(continueTeaser(summary, whole)).toEqual({ start: summary, rest: whole, goesOn: false })

  // The same first words are not yet the same text.
  const other = read(
    '<p>The council met on Tuesday for the first time since summer, and this time the mayor came with a list of everything that has to change until Easter.</p>',
  )
  expect(continueTeaser(other, whole).goesOn).toBe(false)
  expect(continueTeaser([], whole)).toEqual({ start: [], rest: whole, goesOn: true })
})

test('does not try to read a page that would take forever', () => {
  const text = `<p>${'word '.repeat(80)}</p>`.repeat(5)
  const nested = (depth: number) => `${'<div>'.repeat(depth)}${text}${'</div>'.repeat(depth)}`
  expect(extractArticle(nested(40), 'https://news.example/')?.words).toBe(400)
  expect(extractArticle(nested(5000), 'https://news.example/')).toBeUndefined()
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
  expect(at('arxiv', 'transformers')).toContain('all:%22transformers%22')
  expect(at('biorxiv', 'Plant Biology')).toBe(
    'https://connect.biorxiv.org/biorxiv_xml.php?subject=plant_biology',
  )
  expect(at('biorxiv', 'med: Epidemiology')).toBe(
    'https://connect.medrxiv.org/medrxiv_xml.php?subject=epidemiology',
  )
  expect(at('reddit', 'https://www.reddit.com/r/linux/top/?t=week')).toBe(
    'https://www.reddit.com/r/linux/top/.rss?t=week',
  )
  expect(at('stack-overflow', 'c#')).toBe(
    'https://stackoverflow.com/feeds/tag?tagnames=c%23&sort=newest',
  )
  expect(at('stack-overflow', 'https://unix.stackexchange.com/questions/tagged/bash')).toBe(
    'https://unix.stackexchange.com/feeds/tag?tagnames=bash&sort=newest',
  )
  expect(at('mailing-lists', 'Full Disclosure')).toBe('https://seclists.org/rss/fulldisclosure.rss')
  expect(at('substack', 'https://open.substack.com/pub/ada/p/one')).toBe(
    'https://ada.substack.com/feed',
  )
  expect(at('substack', 'https://substack.com/@ada')).toBe('https://ada.substack.com/feed')
  expect(at('tumblr', 'https://ada.tumblr.com/post/123/one')).toBe('https://ada.tumblr.com/rss')
  expect(at('status-page', 'GitHub')).toBe('https://www.githubstatus.com/history.atom')
  expect(at('status-page', 'https://status.example.com/')).toBe(
    'https://status.example.com/history.atom',
  )
  expect(at('shares', 'aapl, sap.de')).toContain('s=AAPL%2CSAP.DE&')
  expect(at('wikipedia', 'Fliegendes Schiff')).toContain('title=Fliegendes%20Schiff&action')
  expect(at('gitlab', 'https://git.example/team/app/-/tags')).toBe(
    'https://git.example/team/app/-/tags?format=atom&sort=updated_desc',
  )
  for (const source of sources)
    if (source.rules) expect(addressAt(source, source.example), source.id).toMatch(/^https:/)
})

test('reads the posts of a Telegram channel', () => {
  const post = (id: number, html: string) => `<div class="tgme_widget_message_wrap">
    <div class="tgme_widget_message" data-post="alpha/${id}">
      <a class="tgme_widget_message_photo_wrap" style="width:800px;background-image:url('https://cdn.example/${id}.jpg')"></a>
      <div class="tgme_widget_message_text js-message_text" dir="auto">${html}</div>
      <a class="tgme_widget_message_date" href="https://t.me/alpha/${id}"><time datetime="2026-12-0${id}T10:00:00+00:00">10:00</time></a>
    </div></div>`
  const { title, articles } = readFeed(
    `<div class="tgme_channel_info_header_title"><span dir="auto">Alpha News</span></div>
     ${post(1, '<b>Trains run at night</b><br/><br/>From March, they <a href="https://a.example">run</a>.')}
     ${post(2, 'Only one line')}`,
    `https://t.me/s/alpha${pageMark}`,
  )
  expect(title).toBe('Alpha News')
  expect(articles).toMatchObject([
    { title: 'Only one line', url: 'https://t.me/alpha/2' },
    {
      title: 'Trains run at night',
      guid: 'alpha/1',
      imageUrl: 'https://cdn.example/1.jpg',
      publishedAt: Date.parse('2026-12-01T10:00:00Z'),
    },
  ])
  expect(() => readFeed('<p>Preview</p>', `https://t.me/s/alpha${pageMark}`)).toThrow(
    'shows no posts',
  )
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
