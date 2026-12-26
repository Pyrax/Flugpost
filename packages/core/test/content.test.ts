import { expect, test } from 'vitest'
import { quiet } from '../src/connectors/texts.ts'
import { withoutEndless } from '../src/content/endless.ts'
import { extractArticle } from '../src/content/extract.ts'
import { toHtml } from '../src/content/html.ts'
import { firstLine, withoutElements } from '../src/content/markdown.ts'
import { htmlToText } from '../src/content/text.ts'
import { continueTeaser, shownText } from '../src/content/whole.ts'
import { pageMark, parsePage, readFeed } from '../src/feed/page.ts'
import { parseFeed } from '../src/feed/parse.ts'
import { teaserFrom } from '../src/feed/teaser.ts'
import { diffWords, fromMarkdown, parseContent, toMarkdown, toText } from '../src/index.ts'
import { compilePattern } from '../src/pattern.ts'
import { fileName, frontMatter } from '../src/saving.ts'

test('drops everything from article HTML that could run or track', () => {
  const nodes = parseContent(
    `<p onclick="x()">Hi <a href="javascript:alert(1)">you</a><script>alert(1)</script></p>
     <img src="/a.jpg" onerror="x()"><img src="https://t.example/p.gif" width="1">
     <img src="https://t.example/q" width="0" height="0"><img src="https://t.example/r" style="border:0; display:none"><iframe src="javascript:x"></iframe><svg><a href="x">s</a></svg>`,
    'https://site.example/post',
  )
  expect(nodes).toEqual([
    { tag: 'p', children: ['Hi ', { tag: 'a', children: ['you'] }] },
    { tag: 'img', children: [], src: 'https://site.example/a.jpg' },
  ])
  // Next.js writes a size of 0 to photos that fill their place, and other websites hide one until a script loads it.
  const photos = `<img src="/1" width="0" height="0" sizes="100vw" srcset="/1?w=640 640w"><img src="/2" width="0" height="0" style="width:100%;height:auto"><img data-src="/3" style="display:none"><img src="/4" width="0" height="0" data-nimg="1">`
  expect(parseContent(photos, 'https://site.example')).toHaveLength(4)
  // Some feeds cut their text off in the middle of a tag.
  expect(parseContent('Hi <div class="')).toEqual([{ tag: 'p', children: ['Hi '] }])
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

  const poem = parseContent(
    '<p>Roses<br>are <i>red</i> <br>\n- so</p><blockquote>One<br>two</blockquote>',
  )
  expect(toMarkdown(poem)).toBe('Roses  \nare *red*  \n\\- so\n\n> One  \n> two')
  expect(toText(fromMarkdown(toMarkdown(poem)))).toBe('Roses\nare red\n- so\nOne\ntwo')
  // Letters that are only text have rows of signs between their parts. One was a heading, another the start of code.
  const letter = parseContent('<p>News<br>====<br>One</p><p>~~~~</p><p>Two<br>----<br>Three</p>')
  expect(fromMarkdown(toMarkdown(letter))).toEqual(letter)
  // A number alone was an empty list, and a second underscore broke the address.
  const places = parseContent('<p>1.</p><p>https://a.example/a_b_c</p>')
  expect(toText(fromMarkdown(toMarkdown(places)))).toBe(toText(places))
})

test('escapes numbers only where they would begin a list, and so that nobody sees it', () => {
  const html =
    '<p><b>Cologne,</b> 24. December.</p><p>2. Bundesliga: <a href="https://a.example/">3. and</a> 4. place</p><p>1) - one</p>'
  const markdown = toMarkdown(parseContent(html))
  expect(markdown).toMatchInlineSnapshot(`
    "**Cologne,** 24. December.

    2\\. Bundesliga: [3. and](https://a.example/) 4. place

    1\\) - one"
  `)
  expect(toText(fromMarkdown(markdown))).toBe(toText(parseContent(html)))
  expect(toMarkdown(parseContent('<h2>2. Bundesliga<br>today</h2>'))).toBe('## 2. Bundesliga today')
})

test('reads the name of an HTML element in Markdown as a word, and never as that element', () => {
  const read = (markdown: string) => toText(fromMarkdown(markdown))
  for (const name of ['title', 'script', 'STYLE', 'textarea', 'nav', 'svg', 'video', 'audio']) {
    const text = `The <${name}> is short.\nThe end.`
    expect(read(text.replace('\n', '\n\n'))).toBe(text)
    expect(read(text.replace(/^.*$/gm, '<p>$&</p>'))).toBe(text)
    expect(read(`- <${name}>: **short**\n- The end`)).toBe(`<${name}>: short\nThe end`)
  }
  expect(read('Put it between <title> and </title>.')).toBe('Put it between <title> and </title>.')
  // Nor does what is never closed begin an element.
  for (const text of ['Use a <button>, no <div> and no <img>.', 'List<String> or Map<K, Vec<T>>'])
    expect(read(text)).toBe(text)
  expect(read('```html\n<div></div>\n```\n\nA <div> takes a <p>.')).toMatch(
    /A <div> takes a <p>\.$/,
  )
  expect(read('- <li>: for **lists**\n- <p>One')).toBe('<li>: for lists\nOne')
  // Inside of code, and with other signs at its beginning.
  expect(read('The <code><title></code> or <kbd>List<T></kbd>, <b>so</b>')).toBe(
    'The <title> or List<T>, so',
  )
  for (const text of ['<!DOCTYPE html> comes first.\nThe end.', '<?php comes first.\nThe end.'])
    expect(read(text.replace('\n', '\n\n'))).toBe(text)
  expect(read('One <!-- hidden --> two')).toBe('One  two')
  const html =
    '<details>\n<summary>H<sub>2</sub>O</summary>\n\n**Wet**\n\n</details><p>a<br>b<ul><li>c</ul>'
  expect(read(html)).toBe('H2O\nWet\na\nb\nc')

  // In a file, other programs have to read the same.
  expect(withoutElements('- The <dialog> in `<dialog>` at <https://a.example>, <b>so</b>')).toBe(
    '- The &lt;dialog> in `<dialog>` at <https://a.example>, <b>so</b>',
  )

  // A sign beside another kind of sign begins code as well, such as in the name of a folder.
  expect(withoutElements('In `~/.a` a `List<T>`, ~`<b>` and <dialog>')).toBe(
    'In `~/.a` a `List<T>`, ~`<b>` and &lt;dialog>',
  )
  expect(toHtml(fromMarkdown('Edit `~/.a`, press <kbd>R</kbd>, run `b`'))).toBe(
    '<p>Edit <code>~/.a</code>, press <code>R</code>, run <code>b</code></p>',
  )

  expect(
    withoutElements('新**「量子」**は `**「a」**は` **a** と**概要：**x, **「b」** f(**c) g(**d)'),
  ).toBe('新「**量子**」は `**「a」**は` **a** と**概要**：x, **「b」** f(**c) g(**d)')
  // What ends with a source, a link or an element goes without stars, and does not take those of the next one.
  expect(
    withoutElements(
      '**主張[1]**は、**B**です。**<b>c</b>**d **[「x」](https://a.example/)**は **Vrai ?**Oui',
    ),
  ).toBe('主張[1]は、**B**です。<b>c</b>d [「x」](https://a.example/)は **Vrai** ?Oui')

  // It is text then, and nothing that runs.
  const unsafe = `<script>steal()</script>\n\n<div onclick="steal()">a <style>b</style></div>\n
<iframe src="javascript:steal()"></iframe> <scr<script>ipt>steal()</script>
<code><script>steal()</script></code> <pre><b onclick="steal()">c</b></pre>`
  expect(toHtml(fromMarkdown(unsafe))).not.toMatch(/<(script|style|iframe)|onclick/)

  // A film that names its file stays a film.
  const file = 'src="https://a.example/1.mp4"'
  for (const film of [`<video ${file}></video>`, `<video controls><source ${file}></video>`])
    expect(toHtml(fromMarkdown(`${film} More.`))).toBe(`<p><video ${file}></video> More.</p>`)
})

test('writes Markdown in which no sign gets lost and no star shows', () => {
  const written = (html: string) => {
    const [nodes, markdown] = [parseContent(html), toMarkdown(parseContent(html))]
    expect(toText(fromMarkdown(markdown))).toBe(toText(nodes))
    return markdown
  }
  // Other programs read a mark between a sign and a letter as stars, and two side by side too.
  expect(written('<p><b>Note:</b>one, 日本<b>「太字」</b>です, <b>A</b><b>: b</b></p>')).toBe(
    '**Note**:one, 日本「**太字**」です, **A: b**',
  )
  expect(
    written('<p><b><a href="https://a.example/">A (b)</a></b>は, <b><code>x</code></b>s'),
  ).toBe('[A (b)](https://a.example/)は, `x`s')
  expect(written('<p>Look!<a href="https://a.example/">here</a> ~~no~~ &amp;amp;</p>')).toBe(
    'Look\\![here](https://a.example/) \\~\\~no\\~\\~ &amp;amp;',
  )
  expect(written('<p>In <code>a`b``c</code> at https://a.example/_b_(c)</p>')).toBe(
    'In ``` a`b``c ``` at https://a.example/_b_(c)',
  )
  expect(written('<p>&gt; a<br>---<br>=<br>-<br>b - c > d<br>1.<br>#<br>a_b_c</p>')).toBe(
    '\\> a  \n\\---  \n\\=  \n\\-  \nb - c > d  \n1\\.  \n\\#  \na_b_c',
  )
  // Endless lines of signs must not keep the app busy.
  const [dashes, ticks] = ['-'.repeat(200_000), '`a'.repeat(200_000)]
  expect(written(`<p><b>${dashes}a</b>x <code>${ticks}</code></p>`)).toContain('-a**x `` `a`a')
  for (const sign of ['`', '~', '**', '**「', '* ', '<'])
    expect(withoutElements(sign.repeat(50_000))).toBe(sign.repeat(50_000))
})

test('reads bold text that ends with a sign directly before a letter, as in Japanese', () => {
  const bold = (markdown: string) =>
    /<p>(.*)<\/p>/.exec(toHtml(fromMarkdown(markdown)))?.[1]?.replace(/<(\/?)strong>/g, '<$1b>')
  expect(bold('新しい**「量子」**は、**`x`**の**A（新）**と**概要：**内容')).toBe(
    '新しい<b>「量子」</b>は、<b><code>x</code></b>の<b>A（新）</b>と<b>概要：</b>内容',
  )
  expect(bold('**Note *1*:**this, x**“b”** and **c [1]**d')).toBe(
    '<b>Note <em>1</em>:</b>this, x<b>“b”</b> and <b>c [1]</b>d',
  )
  // Stars that stand in code or between numbers mean something else.
  const code = 'Call f(**kw) or g(**kw), int **a, **b, 2 ** 3 ** 4 and x **= 2, y **= 3'
  expect(bold(code)).toBe(code)
})

test('loses nothing in quotes, lists and tables', () => {
  const markdown = (html: string) => toMarkdown(parseContent(html))
  const video = '<video src="https://a.example/1.mp4"></video>'
  const link = '[Video](https://a.example/1.mp4)'
  expect(markdown(`<ul><li>${video}</li></ul>`)).toBe(`- ${link}`)
  expect(markdown(`<blockquote>${video}</blockquote>`)).toBe(`> ${link}`)
  const cell = '<td><p>One</p><p>two</p><ul><li>three</li><li>four</li></ul>five<br>six</td>'
  expect(markdown(`<table><tr><th>A</th></tr><tr>${cell}</tr></table>`)).toBe(
    '| A |\n| --- |\n| One two three four five six |',
  )
  // Names that every object in JavaScript knows are no tags.
  expect(markdown('<p>One <constructor>two</constructor></p>')).toBe('One two')
})

test('makes file names and front matter that every system accepts', () => {
  expect(fileName('What? A/B: "test" #1 [draft]...')).toBe('What A B test 1 draft')
  expect(fileName('???')).toBe('Untitled')
  expect(fileName('...a.b...')).toBe('a.b')
  // Titles come from anywhere, and a server writes these names for everyone.
  const begin = performance.now()
  expect(fileName(`a${'.'.repeat(100_000)}b`)).toHaveLength(100)
  expect(fileName('😀'.repeat(50_000))).toBe('😀'.repeat(37))
  expect(performance.now() - begin).toBeLessThan(500)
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

test('takes out invisible signs only where they do not mean anything', () => {
  expect(htmlToText('<p>Fuß&shy;ball\u200bspiel in Mu\u0308nchen</p>')).toBe(
    'Fußballspiel in München',
  )
  // Persian, Khmer, Hindi, a family, and a name in its own writing.
  for (const text of ['می\u200cخواهم', 'ភាសា\u200bខ្មែរ', '\u0958ीमत', '👩\u200d👧', '\ufa19'])
    expect(htmlToText(`<p>${text}</p>`)).toBe(text)
  // To sort so many accents on one letter would take minutes.
  const stack = `a${'\u0345'.repeat(200_000)}${'\u0316'.repeat(200_000)}`
  expect(htmlToText(`<p>${stack}</p>`)).toHaveLength(stack.length)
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

test('reads what was made to keep the app busy at once', () => {
  // Each of these copies once looked through everything above it, which took a quarter of a minute.
  const copies = `<p>${'<b>a</b>'.repeat(40_000)}${'<i class="katex-html">a</i>'.repeat(20_000)}</p>`
  expect(toText(parseContent(copies))).toHaveLength(60_000)
  const signs = '<a href="#a"><img src="https://a.example/a.png"></a>'.repeat(20_000)
  expect(parseContent(`<h2>${signs}</h2>`)).toHaveLength(1)
  // Looking for the end of these began again at each sign.
  const code = `<pre>${'\n'.repeat(200_000)}so</pre><p>${'~'.repeat(200_000)}</p>`
  expect(toText(fromMarkdown(toMarkdown(parseContent(code))))).toContain('so')
  expect(quiet('`'.repeat(300_000))).toHaveLength(300_000)
  const line = '<p>The council met on Monday and agreed on a plan for the harbour.</p>'
  const dots = parseContent(`<p>${'.'.repeat(200_000)}so</p>${line}`)
  expect(continueTeaser(parseContent(line), dots).rest).toEqual([])
  const accents = parseContent(`<h2>1 a${'\u0301\u0323'.repeat(100_000)}</h2>${line}`)
  expect(continueTeaser(parseContent(line), accents).rest).toHaveLength(1)
  // An AI that gets stuck repeats itself until its answer is full.
  expect(toText(fromMarkdown(`${'- '.repeat(5000)}so`))).toMatch(/^- .* so$/)
  // Each list looked through all those in it to find out where the line below belongs.
  for (const signs of ['- ', '* - ', '> - ', '12. '])
    expect(toText(fromMarkdown(`${signs.repeat(5000)}so\nThe end.`))).toMatch(/ so The end\.$/)
  expect(toHtml(fromMarkdown('- '.repeat(5000)))).toBe('<hr>')
  // In code, such a line stays as it is.
  const banner = `${'>'.repeat(30)} BUILD ${'+ '.repeat(30)}|`
  for (const code of [`~~~\n${banner}\n~~~`, `- ~~~\n  ${banner}\n  ~~~`, `So:\n\n    ${banner}`])
    expect(toText(fromMarkdown(code))).toContain(banner)
  for (const signs of ['- ', '1. ', '**a **a x', '：-'])
    expect(toText(fromMarkdown(withoutEndless(`- ${signs.repeat(100_000)}\n\nThe end.`)))).toMatch(
      /The end\.$/,
    )
  // A pattern once tried every way to cut the number into pieces, and the app stood still for minutes or for good.
  const title = 'v2.0.0-dev20261225abcdef0123456789 for testers'
  const feed = `<rss version="2.0"><channel><title>Rocket</title><item><title>${title}</title></item></channel></rss>`
  expect(parseFeed(feed, 'https://a.example/feed').articles[0]?.title).toBe(title)
})

test('keeps only the beginning of an endless row of the same signs', () => {
  // Nobody misses anything in a long line, a table without words, or a text that says the same again later.
  const words = Array.from({ length: 900 }, (_, index) => `Word ${index} `).join('')
  for (const text of ['-'.repeat(2000), `|${' --- |'.repeat(300)}`, words, `${words}\n${words}`])
    expect(withoutEndless(text)).toBe(text)
  // The signs that repeat stay whole, and so does what stands around them.
  const said = `One. ${'😀😁 '.repeat(5000)}😀 Two. ${'| a |\n'.repeat(5000)}Three.`
  const short = `One. ${'😀😁 '.repeat(400)}😀 Two. ${'| a |\n'.repeat(334)}Three.`
  expect(withoutEndless(said)).toBe(short)
  // These two emoji end alike, and in JSON an odd backslash would take the end of the text away.
  expect(withoutEndless(`🤥${'🔥'.repeat(5000)}`)).toBe(`🤥${'🔥'.repeat(1000)}`)
  for (const count of [3000, 3001]) {
    const json = JSON.stringify([`${'\\'.repeat(count)}" and on`])
    expect(JSON.parse(withoutEndless(json))[0]).toMatch(/^\\{1000,1001}" and on$/)
  }
  // While it is written, nothing goes away again.
  let before = ''
  for (let length = 0; length <= said.length; length += 97) {
    const now = withoutEndless(said.slice(0, length))
    expect(now.startsWith(before) && short.startsWith(now)).toBe(true)
    before = now
  }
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

test('finds the file of a film in the tag inside of it', () => {
  const html = `<video controls><source src="/1.webm" type="video/webm"><source src="/1.mp4">No film here</video>
    <picture><source srcset="/2.webp"><img src="/2.jpg"></picture><audio><source src="/3.mp3"></audio>`
  expect(parseContent(html, 'https://a.example/')).toMatchObject([
    { tag: 'video', src: 'https://a.example/1.webm' },
    { tag: 'img', src: 'https://a.example/2.jpg' },
    { tag: 'audio', src: 'https://a.example/3.mp3' },
  ])
  expect(toText(parseContent(html))).toBe('')
  // WordPress also adds the files in a text as enclosures.
  const { articles } = parseFeed(
    `<rss version="2.0"><channel><title>A</title>${[
      '<![CDATA[<audio><source src="https://a.example/3.mp3?_=1"></audio>]]>',
      'Words',
    ]
      .map(
        (text, at) =>
          `<item><guid>${at}</guid><description>${text}</description><enclosure url="https://a.example/3.mp3" type="audio/mpeg"/></item>`,
      )
      .join('')}</channel></rss>`,
    'https://a.example/rss',
  )
  expect(articles.map(({ content }) => content.match(/<audio/g)?.length)).toEqual([1, 1])
  const isPublic = (url: string) => !url.includes('//192.168.')
  expect(
    parseContent('<audio><source src="http://192.168.0.1/x"></audio>', null, isPublic),
  ).toEqual([])
})

test('shows a formula once and as a formula', () => {
  const half = '<math><mfrac><mn>1</mn><mrow><mn>2</mn><mi>a</mi></mrow></mfrac></math>'
  const source = '<annotation encoding="application/x-tex">\\frac{1}{2a}</annotation>'
  const katex = half
    .replace('<math>', '<span class="katex-mathml"><math display="block"><semantics>')
    .replace('</math>', `${source}</semantics></math></span><span class="katex-html">2a1</span>`)
  expect(toHtml(parseContent(`<p>Take ${half}.</p>`))).toBe(`<p>Take ${half}.</p>`)
  expect(toHtml(parseContent(`<p>Take ${katex}.</p>`))).toBe(
    `<p>Take ${half.replace('<math>', '<math><mrow>').replace('</math>', '</mrow></math>')}.</p>`,
  )
  // A line of text has no room for a fraction, and without its line it is another number.
  const nodes = parseContent(
    `<p>Take ${half} or ${half.replace(/<mrow>.*<.mrow>/, '<mn>2</mn>')}.</p>`,
  )
  expect([toText(nodes), toMarkdown(nodes)]).toEqual(Array(2).fill('Take 1/(2a) or 1/2.'))
  // The copy is better than nothing.
  expect(toText(parseContent('<p>So <span class="katex-html">E=mc</span>.</p>'))).toBe('So E=mc.')
  const choose = '<math><mfrac linethickness="0"><mi>n</mi><mi>k</mi></mfrac></math>'
  expect(toHtml(parseContent(choose))).toBe(`<p>${choose}</p>`)
  expect(toText(parseContent(choose))).toBe('n k')
})

test('keeps a small picture in its line, and never puts it above an article', () => {
  const icon = '<img src="https://a.example/icon.png" width="16" height="16">'
  const photo = '<img src="https://a.example/photo.jpg" width="800" height="450">'
  const html = `${icon} Sunny until ${icon} Friday${photo}`
  expect(toHtml(parseContent(html))).toMatch(/^<p><img.*> Sunny until <img.*> Friday<img.*><\/p>$/)
  const { articles } = parseFeed(
    `<rss version="2.0"><channel><title>A</title><item><guid>1</guid><description><![CDATA[${html}]]></description></item></channel></rss>`,
    'https://a.example/rss',
  )
  expect(articles[0]?.imageUrl).toBe('https://a.example/photo.jpg')
})

test('goes on counting where a list goes on below a picture', () => {
  const nodes = parseContent(
    '<ol><li>Peel</li></ol><hr><ol start="2"><li>Cut</li><li>Fry</li></ol>',
  )
  expect(toHtml(nodes)).toContain('<ol start="2"><li>Cut</li>')
  const markdown = '1. Peel\n\n---\n\n2. Cut\n3. Fry'
  expect(toMarkdown(nodes)).toBe(markdown)
  expect(toMarkdown(fromMarkdown(markdown))).toBe(markdown)
  // The ten best of something are often told from the last to the first.
  const down = parseContent(
    '<ol reversed start="10"><li>D</li><li>C</li></ol><hr><ol reversed><li>B</li> <li>A</li></ol>',
  )
  expect(parseContent(toHtml(down))).toEqual(down)
  expect(toMarkdown(down)).toBe('10. D\n9. C\n\n---\n\n2. B\n1. A')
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
  expect(continueTeaser(summary, whole)).toMatchObject({
    start: summary,
    rest: whole,
    goesOn: false,
  })

  // The same first words are not yet the same text.
  const other = read(
    '<p>The council met on Tuesday for the first time since summer, and this time the mayor came with a list of everything that has to change until Easter.</p>',
  )
  expect(continueTeaser(other, whole).goesOn).toBe(false)
  expect(continueTeaser([], whole)).toMatchObject({ start: [], rest: whole, goesOn: true })

  // Many websites begin with the place or the date, which no feed has.
  const line = '<p>The council met on Monday and agreed on a plan for the old harbour.</p>'
  const goOn = (lead: string) => {
    const { start, rest, goesOn } = continueTeaser(read(line), read(`${lead}${line}<p>So.</p>`))
    return [toHtml(start) === line, goesOn, toHtml(rest)]
  }
  expect(goOn('<p>New York CNN —</p><p>Updated 10:14</p>')).toEqual([true, true, '<p>So.</p>'])
  const note = '<p>Correction: an earlier version had a wrong date</p>'
  const points = '<ul><li>No ships</li><li>No new mayor</li></ul>'
  for (const lead of ['<p>It rained.</p>', '<pre>npm install cranes</pre>', points, note])
    expect(goOn(lead)).toEqual([true, true, `${lead}<p>So.</p>`])
})

test('keeps a short subheading and key points above the first line, but no date or topic', () => {
  const read = (html: string) => parseContent(html, 'https://a.example/1')
  const line = '<p>The council met on Monday and agreed on a plan for the old harbour.</p>'
  const restBelow = (lead: string) => {
    const { start, rest } = continueTeaser(read(line), read(`${lead}${line}<p>So.</p>`))
    expect(toHtml(start)).toBe(line)
    return toHtml(rest).replace(/<p>So\.<\/p>$/, '')
  }
  const points = '<ul><li>No ships</li><li>No mayor</li></ul>'
  for (const lead of [
    '<h2>What happened</h2>',
    '<h3>Monday</h3>',
    '<h2>2026</h2>',
    '<h2>Top 10</h2>',
    '<h2>港の計画</h2>',
    '<h2>Q4 2026</h2>',
    '<h2><a href="https://a.example/1#plan">The plan</a></h2>',
    '<h2><a>The plan</a></h2>',
    '<p><strong>What happened</strong></p>',
    '<p>🔑 <strong>What happened</strong>:</p>',
    '<p>何が起きた？</p>',
    '<p>ماذا حدث؟</p>',
    points,
    '<ol><li>No ships</li></ol>',
    `<h2>Key points</h2>${points}`,
    `<p>Key points</p>${points}`,
  ])
    expect(restBelow(lead)).toBe(lead)
  for (const lead of [
    '<p>Politics</p>',
    '<p>What happened</p>',
    '<p><strong>LONDON —</strong></p>',
    '<h2>Thursday, December 24, 2026</h2>',
    '<h3>24.12.2026</h3>',
    '<p><strong>10:14pm</strong></p>',
    '<p><strong>By</strong> Ada Example</p>',
    '<h3><a href="https://a.example/politics">Politics</a></h3>',
    '<ul><li><a href="https://a.example/politics">Politics</a></li><li><a href="https://a.example/ports">Ports</a></li></ul>',
    '<ul><li>24 December 2026</li></ul>',
  ])
    expect(restBelow(lead)).toBe('')
  // A date names no list.
  expect(restBelow(`<p>24 December 2026</p>${points}`)).toBe(points)
})

test('shows a corrected teaser above the old text, also when both begin alike', () => {
  const wall = (end: string) =>
    `<p>The wall of the old harbour fell on Monday and killed ${end}.</p>`
  const more = '<p>It was built in 1910.</p>'
  const article = { content: wall('twelve people') + more, editedAt: 1, url: null }
  const shown = (teaser: string, full = false) => shownText({ ...article, teaser, full })
  const line = '<hr><p>The whole article, from before the edit:</p>'
  expect(shown(wall('nobody'))).toBe(`${wall('nobody')}${line}${wall('twelve people')}${more}`)
  // Only the title was corrected.
  expect(shown(wall('twelve people'))).toBe(`${wall('twelve people')}${line}${more}`)
  expect(shown(wall('nobody'), true)).toBe(article.content)
})

test('keeps a picture that a website shows above the first line of an article', () => {
  const read = (html: string) => parseContent(html, 'https://a.example/')
  const line = '<p>The harbour of the town was closed on Tuesday after a storm.</p>'
  const picture = '<img src="https://a.example/1.jpg">'
  const { start, rest } = continueTeaser(
    read(line),
    read(`<p>Berlin, 24 December</p><p>${picture}</p>${line}<p>It opens again soon.</p>`),
  )
  const all = toHtml([...start, ...rest])
  expect(all).toContain(picture)
  expect(all).not.toContain('Berlin')
})

test('keeps the player of a feed, and shows its table once', () => {
  const read = (html: string) => parseContent(html, 'https://a.example/')
  const join = (teaser: string, whole: string) => {
    const { start, rest } = continueTeaser(read(teaser), read(whole))
    return [toHtml(start), toHtml(rest)]
  }
  const talk = '<p>Ada Example talks about ferries.</p>'
  const more = '<p>She has steered one for years.</p>'
  const sound = (file: string) => `<audio src="https://a.example/${file}"></audio>`
  expect(join(sound('1.mp3?from=feed') + talk, talk + more)).toEqual([
    sound('1.mp3?from=feed') + talk,
    more,
  ])
  expect(join(`${talk}<p>${sound('1.mp3')}</p>`, talk + more)).toEqual([
    talk,
    sound('1.mp3') + more,
  ])
  // It may play already, so the one of the website is left out.
  const film = '<img src="https://a.example/1.jpg">'
  for (const start of ['', film])
    expect(join(start + sound('1.mp3?from=feed'), `<p>${sound('1.mp3')}</p>${talk}`)).toEqual([
      sound('1.mp3?from=feed'),
      talk,
    ])
  expect(join(sound('1.mp3') + talk, talk + sound('1.mp3') + sound('2.mp3') + more)).toEqual([
    sound('1.mp3') + talk + sound('2.mp3'),
    more,
  ])

  const table = `<table>${'<tr><td>Hamburg to Helgoland</td><td>every hour</td></tr>'.repeat(5)}</table>`
  expect(join(talk + table + more, talk + table + more + talk)).toEqual([talk + table + more, talk])
})

test('does not repeat the title above a whole article, in any writing', () => {
  const page = (title: string, text: string) =>
    `<html><head><title>${title} | Post</title></head><body><article><h1>${title}</h1>${`<p>${text}</p>`.repeat(9)}</article></body></html>`
  for (const [title, text] of [
    ['Night trains return', 'From March they connect eleven cities again.'],
    ['Мост через гавань закрыт', 'Мэр говорит, что ремонт займёт целый год.'],
    ['東京で大雪、交通に影響', '鉄道と空の便に遅れが出ている。長い文章は途中で改行されるべきだ。'],
  ] as const)
    expect(extractArticle(page(title, text), 'https://news.example/')?.html).not.toContain(title)
})

test('does not try to read a page that would take forever', () => {
  const text = `<p>${'word '.repeat(80)}</p>`.repeat(5)
  const nested = (depth: number) => `${'<div>'.repeat(depth)}${text}${'</div>'.repeat(depth)}`
  expect(extractArticle(nested(40), 'https://news.example/')?.words).toBe(400)
  expect(extractArticle(nested(5000), 'https://news.example/')).toBeUndefined()
  // Short code in a script looks like tags, and most large websites have some of it.
  const code = `<script>${'for(;i<e.length&&n<t.size;)i++;'.repeat(200)}</script>`
  expect(extractArticle(code + nested(40), 'https://news.example/')?.words).toBe(400)
  expect(extractArticle(`<!-- <script> -->${nested(5000)}`, 'https://a.example/')).toBeUndefined()
})

test('leaves out what blogs put around headings and code, and finds captions', () => {
  const read = (html: string) => toHtml(parseContent(html, 'https://a.example/post/'))
  const heading = '<h2>Why<a class="anchor" id="why" href="#why">#</a></h2>'
  expect(read(`${heading}<p><a href="#why">Up</a></p>`)).toBe(
    '<h2 id="why">Why</h2><p><a href="https://a.example/post/#why">Up</a></p>',
  )
  expect(read('<h2><a href="#why">Why</a> C#</h2>')).toContain('Why</a> C#')
  const sign = '<a href="#why"><img src="https://a.example/link.svg"></a>'
  expect(read(`<h2>${sign}Why</h2>`)).toBe('<h2>Why</h2>')
  expect(read(`<h2>${sign}</h2>`)).toContain('<img')
  const numbered = (code: string) =>
    `<table><tr>\n<td><pre>1\n2\n</pre></td>\n<td><pre><code>${code}</code></pre></td></tr></table>`
  expect(read(numbered('a\nb'))).toBe('<pre><code>a\nb</code></pre>')
  const sum = '<table><tr><td>1</td><td>2</td></tr></table>'
  expect(read(sum)).toBe(sum)
  const photo = '<img src="https://a.example/1.jpg">'
  expect(read(`<figure><div>${photo}</div><div>A rover <a href="/n">NASA</a></div></figure>`)).toBe(
    `<figure>${photo}<figcaption>A rover <a href="https://a.example/n">NASA</a></figcaption></figure>`,
  )
  expect(read(`<figure>${photo}<div>A rover<br>NASA</div></figure>`)).toBe(
    `<figure>${photo}<figcaption>A rover<br>NASA</figcaption></figure>`,
  )
  const framed = `<figure>${photo}<span>Reuters</span><figcaption>A rover</figcaption></figure>`
  expect(read(framed)).toBe(`<figure>${photo}<figcaption>A rover Reuters</figcaption></figure>`)
  const share =
    '<div class="sharedaddy sd-sharing-enabled"><h3>Share this:</h3><img src="/x"></div><div class="kg-bookmark-metadata"><img src="/icon"><span>Org</span></div>'
  expect(read(`<p>One</p>${share}<p>Two</p>`)).toBe('<p>One</p><p>Two</p>')
})

test('reads paragraphs out of the cells and paragraphs that websites put around them', () => {
  const read = (html: string) => toHtml(parseContent(html))
  expect(read('<tr><td><p>One</p><p>Two</p></td></tr>')).toBe('<p>One</p><p>Two</p>')
  expect(read('<p><span>December<p>One</p><p>Two</p></span></p>')).toBe(
    '<p>December</p><p>One</p><p>Two</p>',
  )
  const words = 'The old page of a man who writes about work and life. '.repeat(20)
  const page = `<html><body><table><tr><td><font>December<br><br>${words}<br><br>${words}</font></td></tr></table></body></html>`
  const { html = '' } = extractArticle(page, 'https://a.example/') ?? {}
  expect(parseContent(html).map((node) => typeof node !== 'string' && node.tag)).toEqual([
    'p',
    'p',
    'p',
  ])
})

test('begins a teaser with the article, and not with what programs write around it', () => {
  const teaserOf = (text: string, title = 'One') =>
    parseFeed(
      `<rss version="2.0"><channel><title>A</title><link>https://a.example</link><item><title>${title}</title>
        <link>https://a.example/1</link><description><![CDATA[${text}]]></description></item></channel></rss>`,
      'https://a.example/rss',
    ).articles[0]
  const by = 'submitted by &#32; <a href="https://www.reddit.com/user/x"> /u/x </a> <br/>'
  const links = '<span><a href="https://b.example">[link]</a></span> &#32; <span>[comments]</span>'
  expect(teaserOf(`<p>I tried it.</p> &#32; ${by} ${links}`)?.excerpt).toBe('I tried it.')
  expect(teaserOf(`<table><tr><td>${by} ${links}</td></tr></table>`)?.excerpt).toBe('')
  const own = '<table><tr><td>Ada</td><td>3</td></tr></table>'
  const picture = `<a href="https://www.reddit.com/r/x/1"> <img src="https://a.example/1.jpg"> </a>`
  const framed = `<table> <tr><td> ${picture} </td><td> <p>So far:</p>${own}${by}</td></tr></table>`
  const { content = '', excerpt } = teaserOf(framed) ?? {}
  expect(excerpt).toBe('So far:')
  // The table of the post stays, and only that of Reddit goes.
  expect(toHtml(parseContent(content))).toMatch(/^<p><a.*<p>So far:<\/p><table>.*<\/table><p>/)
  const counts = '<p>Article URL: https://b.example/1</p><p>Points: 3</p><p># Comments: 4</p>'
  expect(teaserOf(counts)?.excerpt).toBe('')
  const post =
    '<p>It began in a [&#8230;]</p><p>The post <a>One</a> appeared first on <a>A</a>.</p>'
  expect(teaserOf(post)?.excerpt).toBe('It began in a…')
  expect(teaserOf('<h3>One</h3><pre>a = 1</pre><p>Words. Read more »</p>')?.excerpt).toBe('Words.')
  expect(teaserOf('<p>We can read more books.</p>')?.excerpt).toBe('We can read more books.')
  expect(teaserOf('<h2>Only this</h2>')?.excerpt).toBe('Only this')
  expect(
    teaserOf('<p>Winds reached 90mph</p><p>Get our daily email</p><p>The storm began.</p>')
      ?.excerpt,
  ).toBe('Winds reached 90mph. The storm began.')
  const small = '<a><img src="https://a.example/1.jpg" width="148" height="84"></a> Words.'
  expect(teaserOf(small)).toMatchObject({ imageUrl: 'https://a.example/1.jpg', isImageSmall: true })
  expect(teaserOf(small.replace('148', '300'))).toMatchObject({ isImageSmall: false })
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

test('keeps all pictures and videos of a post on Mastodon', () => {
  const file = (name: string, type: string, about = '') =>
    `<media:content url="https://files.example/${name}" type="${type}" fileSize="9" medium="${type.split('/')[0]}">
      <media:rating scheme="urn:simple">nonadult</media:rating>
      ${about && `<media:description type="plain">${about}</media:description>`}</media:content>`
  const post = (id: number, text: string, files: string) =>
    `<item><guid isPermaLink="true">https://social.example/@ada/${id}</guid><link>https://social.example/@ada/${id}</link>
      ${text && `<description>&lt;p&gt;${text}&lt;/p&gt;</description>`}${files}</item>`
  const { articles } = parseFeed(
    `<rss version="2.0" xmlns:media="http://search.yahoo.com/mrss/"><channel><title>Ada</title><link>https://social.example/@ada</link>
      ${post(1, 'Two photos', file('1.jpg', 'image/jpeg', 'A "red" boat') + file('2.jpg', 'image/jpeg'))}
      ${post(2, 'A film', file('3.mp4', 'video/mp4'))}
      ${post(3, '', file('4.mp4', 'video/mp4', 'Waves at night'))}
      ${post(4, 'One photo', file('5.jpg', 'image/jpeg'))}</channel></rss>`,
    'https://social.example/@ada.rss',
  )
  const image = (name: string, about = '') =>
    `<p><img src="https://files.example/${name}" alt="${about}"></p>`
  expect(articles).toMatchObject([
    {
      title: 'Two photos',
      imageUrl: 'https://files.example/1.jpg',
      content: `<p>Two photos</p>${image('1.jpg', 'A &quot;red&quot; boat')}${image('2.jpg')}`,
    },
    { title: 'A film', content: '<video src="https://files.example/3.mp4"></video><p>A film</p>' },
    { title: 'Waves at night', content: '<video src="https://files.example/4.mp4"></video>' },
    { content: '<p>One photo</p>', imageUrl: 'https://files.example/5.jpg' },
  ])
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
  const wordless = readFeed(
    `<div data-post="alpha/3"><a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn.example/3.jpg')"></a>
       <a class="tgme_widget_message_photo_wrap" style="background-image:url('https://cdn.example/4.jpg')"></a>
       <a class="tgme_widget_message_reply"><div class="tgme_widget_message_text">Old words</div></a></div>
     <div data-post="alpha/5"><a class="tgme_widget_message_video_player"><i class="tgme_widget_message_video_thumb" style="background-image:url('https://cdn.example/5.jpg')"></i></a></div>
     <div data-post="alpha/6"><div class="tgme_widget_message_poll_question">Tea or coffee?</div></div>
     <div data-post="alpha/7"><div class="tgme_widget_message_text">See <a href="?q=%23news">#news</a></div></div>`,
    `https://t.me/s/alpha${pageMark}`,
  )
  expect(wordless.articles).toMatchObject([
    { content: expect.stringContaining('href="https://t.me/s/alpha?q=%23news"') },
    { title: 'Tea or coffee?' },
    { title: 'Video', imageUrl: 'https://cdn.example/5.jpg' },
    { title: 'Photo', content: expect.stringContaining('https://cdn.example/4.jpg') },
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

test('takes what a text by an AI begins with as its preview, without marks and source numbers', () => {
  const starts = [
    '',
    '# The day\n\n',
    '**The day**\n\n',
    '---\n\n',
    '| a |\n| - |\n\n',
    '```\n',
    '> ',
    '- ',
    '1. ',
  ]
  for (const start of starts)
    expect(
      firstLine(`${start}**The ECB** cuts rates [3][7]. Shares rose [4, 5], says X [6-8].`),
    ).toBe('The ECB cuts rates. Shares rose, says X.')
  expect(firstLine('See [the notes](https://a.example/b) [1](article:x).')).toBe('See the notes.')
  // A text of nothing but one bold line is no heading.
  expect(firstLine('![](https://a.example/b.png)\n\n![B](https://a.example/b.png) So.')).toBe('So.')
  expect(firstLine('**Trains**')).toBe('Trains')
  expect(firstLine('')).toBe('')
  expect(firstLine('word '.repeat(80))).toMatch(/^(word )+word…$/)
})

test('keeps the names of places to which a link in the same article leads', () => {
  const url = 'https://a.example/post?from=feed'
  const read = (html: string) => parseContent(html, url)
  const html = `<p id="top">Words<sup id="ref:1"><a href="#fn:1">1</a></sup>, <a href="https://b.example/post#fn:1">more</a></p>
    <div id="note-2"><p>Two <a href="https://a.example/post/#ref:1">back</a> <a href="#gone">gone</a></p></div>
    <ol><li><p id="fn:1">One <a href="#note-2">two</a> <a href="#%C3%BCber">three</a></p></li></ol><p><span id="über">Three</span></p>`
  const nodes = read(html)
  const clean = toHtml(nodes)
  expect(clean).toContain(
    '<p>Words<sup id="ref:1"><a href="https://a.example/post?from=feed#fn:1">',
  )
  // A tag that is not kept leaves its name to what comes next.
  expect(clean).toContain('<p id="note-2">Two')
  expect(clean).toContain('<li id="fn:1">One')
  expect(clean).toContain('<p><a id="über"></a>Three</p>')
  expect(read(clean)).toEqual(nodes)
  // The website may lead from the address in the feed to another one.
  const long = `<html><body>${html}${`<p>${'word '.repeat(80)}</p>`.repeat(5)}</body></html>`
  const page = extractArticle(long, 'https://a.example/9')
  expect(toHtml(read(page?.html ?? ''))).toContain('from=feed#fn:1">')
  expect(JSON.stringify(nodes).match(/"goal":"[^"]+"/g)).toEqual(
    ['fn:1', 'ref:1', 'gone', 'note-2', 'über'].map((goal) => `"goal":"${goal}"`),
  )
})

test('begins a teaser with the first words of the article, also when they look like those of a program', () => {
  const read = (html: string) => teaserFrom(parseContent(html))
  for (const start of [
    'The post office on Main Street first appeared on maps in 1884. It has been closed since the war ended in the south.',
    'Continue reading aloud to children after they learn to read, teachers say.',
    'Mehr lesen, weniger scrollen: So klappt der Vorsatz im neuen Jahr.',
  ])
    expect(read(`<p>${start}</p><p>More.</p>`)).toMatch(start)
  expect(read('<p>I made soup.</p><p>The post Soup appeared first on Alpha.</p>')).toBe(
    'I made soup.',
  )
  const said = 'The post that led to his dismissal first appeared on Instagram.'
  expect(read(`<p>${said}</p>${'<p>The club has not said a word yet.</p>'.repeat(9)}`)).toMatch(
    said,
  )
  expect(read('<p>Der Präsident der<br>Bundesrepublik sprach.</p>')).toBe(
    'Der Präsident der Bundesrepublik sprach.',
  )
  // Newsletters hold all of their text in a table.
  const letter = `<table><tr><td>The council voted. ${'It took a while. '.repeat(70)}</td></tr></table>`
  expect(read(`${letter}<p>Settings</p>`)).toMatch('The council voted.')
  const part = (html: string) => `<table>\n<tbody><tr>\n<td>${html}</td></tr></tbody></table>`
  const parts = part('<h1>The week</h1>') + part('<p>The council voted.</p>')
  expect(read(`${parts}<p>Settings</p>`)).toBe('The week. The council voted. Settings')
  const row = '<tr><td>The week</td><td>24 December</td></tr>'
  const small = `<table>${row}<tr><td colspan="2"><p>The council voted.</p></td></tr></table>`
  expect(read(`${small}<p>Settings</p>`)).toBe('The week 24 December The council voted. Settings')
  expect(read(`${small}<p>${'It took a while. '.repeat(9)}</p>`)).toMatch(/^It took/)
  const files =
    '<table><tr><th>File</th><th>Size</th></tr><tr><td>app.apk</td><td>30.1 MB</td></tr></table>'
  expect(read(`${files}<p>It no longer stops.</p>`)).toBe('It no longer stops.')
  const story = 'The council voted on Friday to close the old bridge. <a href="/1">Read more</a>'
  expect(read(`${part(`<p>${story}</p>`)}<p>Settings</p>`)).toMatch(/^The council voted/)
  // Headlines are no sentences, but a line of a program below them says even less.
  const headlines = ['港の祭りは六月に移る', 'Council closes the bridge', 'First snow falls early']
    .map((one) => part(one))
    .join('')
  expect(read(`${headlines}<p>Kill the Newsletter! feed settings</p>`)).toMatch(/^港の祭り/)
  // Blogs from Google have such a table for each photo and its caption.
  const photo =
    '<table><tr><td><img src="https://a.example/1.jpg"></td></tr><tr><td>City archive</td></tr></table>'
  expect(read(`${photo}<p>The council voted.</p>`)).toBe('The council voted.')
})

test('keeps numbers in tables that do not count the lines of code', () => {
  const read = (html: string) => toHtml(parseContent(html))
  const cells = (first: string, second = 'let a = 1\nlet b = 2\n\n') =>
    read(`<table><tr><td><pre>${first}</pre></td><td><pre>${second}</pre></td></tr></table>`)
  expect(cells('404')).toContain('404')
  expect(cells('5\n1 2 3')).toContain('1 2 3')
  expect(cells('7\n8\n9')).not.toContain('8')
  expect(cells('7<br>8<br>')).not.toContain('8')
  const boxes = (...lines: string[]) => lines.map((line) => `<div>${line}</div>`).join('')
  expect(cells(boxes('7', '8', '9'), boxes('let a = 1', '', 'let b = 2'))).not.toContain('8')
  // What a program reads and writes.
  expect(cells('1 2', 'sum: 3')).toContain('1 2')
  expect(cells('1\n2\n3', '1\n4\n9')).toContain('2')
  expect(cells('1\n2\n3\n4', 'sum: 10')).toContain('2')
})
