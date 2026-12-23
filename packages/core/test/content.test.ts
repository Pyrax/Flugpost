import { expect, test } from 'vitest'
import { parseFeed } from '../src/feed/parse.ts'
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
