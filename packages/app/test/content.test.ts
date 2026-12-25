import { type Article, parseContent } from '@flugpost/core'
import { expect, test } from 'vitest'
import { toHtml } from '../../core/src/content/html.ts'
import { isComic, readParts } from '../src/article.ts'
import { wordsBelow } from '../src/content.ts'
import { comicOf, withoutImage } from '../src/photo.ts'

test('shows the photo above the title only once, and keeps the words beside it', () => {
  const photo = 'https://img.example/16x9-big/minister-100.jpg'
  const img = `<img src="${photo}">`
  const left = (html: string) => toHtml(withoutImage(parseContent(html), photo))
  expect(left(`<p><a href="https://a.example/">${img}</a> <br/> <br/>Words.</p>`)).toBe(
    '<p>Words.</p>',
  )
  expect(left(`<p>${img}Words of the first paragraph.</p><p>More.</p>`)).toBe(
    '<p>Words of the first paragraph.</p><p>More.</p>',
  )
  const resized = `<img src="https://cdn.example/w_1456/${encodeURIComponent(photo)}">`
  const framed = `<figure><a href="${photo}"><div>${resized}</div><div></div></a>\n<figcaption>A minister</figcaption></figure>`
  expect(left(`<p>One</p>${framed}<p>Two</p>`)).toBe('<p>One</p><p>Two</p>')
  expect(left(`<p>${img}</p><p>Words.</p>`)).toBe('<p>Words.</p>')
  const second = '<img src="https://img.example/second-photo.jpg">'
  const gallery = `<figure>\n<figure>${img}</figure>\n<figure>${second}</figure>\n</figure>`
  expect(left(gallery)).toBe(`<figure><figure>${second}</figure></figure>`)
  // Someone wrote one caption for both.
  expect(
    left(`<figure>${img}${second}<figcaption>Before and after</figcaption></figure>`),
  ).toContain(img)
  expect(left(`<figure>${img}${resized}</figure>`)).toBe('')
  expect(left(`<p><a href="https://a.example/">${img}<br>A sentence.</a></p>`)).toContain('<br>A')
  const tiny = '<img src="https://img.example/tiny.jpg" width="140" height="140">'
  expect(left(`${tiny}Words of a teaser.`)).toBe('<p>Words of a teaser.</p>')
  expect(left(`${tiny.replaceAll('140', '640')}Words.`)).toContain('<img')
  // Further down, a small picture belongs to the text.
  expect(left(`<p>One</p><p>${tiny} Two</p>`)).toContain('<img')
  // And so does the first one of a gallery.
  for (const html of [`<figure>${tiny}</figure>\n`.repeat(2), `<p>${tiny} ${tiny}</p>`])
    expect(left(html).match(/<img/g)).toHaveLength(2)
})

test('says below the first words of a post only what follows them', () => {
  expect(wordsBelow({ title: 'I made soup', excerpt: 'I made soup' })).toBe('')
  expect(wordsBelow({ title: 'I made…', excerpt: 'I made soup' })).toBe('soup')
  expect(wordsBelow({ title: 'Berlin', excerpt: 'Berlin has snow.' })).toBe('Berlin has snow.')
})

test('knows a comic, and writes what stands in the title of its picture below it', () => {
  const comic =
    '<img src="https://xkcd.com/1.png" title="Ask for the seat next to the map." alt="Ask">'
  const read = (html: string) => comicOf(parseContent(html))
  expect(toHtml(read(comic) ?? [])).toMatch(/^<img .*><p>Ask for the seat next to the map\.<\/p>$/)
  expect(read(comic.replace(/title="[^"]+"/, 'title="IMG_2034"'))).toHaveLength(1)
  expect(read(`${comic}<p>And a text.</p>`)).toBeUndefined()
  expect(read('')).toBeUndefined()
})

test('keeps a picture where it is when the website has a text for it', () => {
  const picture = '<img src="https://a.example/harbour.jpg">'
  const line = '<p>The harbour of the town was closed on Tuesday after a storm.</p>'
  const article = {
    title: 'Closed',
    url: 'https://a.example/1',
    imageUrl: 'https://a.example/harbour.jpg',
    excerpt: 'The harbour of the town was closed on Tuesday after a storm.',
    teaser: picture,
    content: `<p>${picture}</p>${line}<p>It opens again soon.</p>`,
    full: true,
    editedAt: null,
  } as unknown as Article
  expect(isComic(article)).toBe(true)
  const { start, rest } = readParts(article)
  expect(toHtml([...start, ...rest])).toBe(`${picture}${line}<p>It opens again soon.</p>`)
})

test('keeps the words of the feed below a picture when an AI has written a summary', () => {
  const picture = '<img src="https://a.example/harbour.jpg">'
  const article = {
    title: 'Closed',
    url: 'https://a.example/1',
    excerpt: 'Storm closes harbour.',
    change: { excerpt: 'Storm closes harbour.', originalExcerpt: 'The harbour was closed.' },
    content: picture,
  } as unknown as Article
  expect(toHtml(readParts(article).start)).toBe(`${picture}<p>The harbour was closed.</p>`)
})

test('does not say the title again when a website has it below the date', () => {
  const line = '<p>The council met on Monday and agreed on a plan for the old harbour.</p>'
  const article = {
    title: 'Harbour plan agreed',
    url: 'https://a.example/1',
    excerpt: 'The council met on Monday.',
    teaser: line,
    content: `<p>Politics</p><h2>Harbour plan agreed</h2><h2>What happened</h2>${line}<p>So.</p>`,
    full: true,
    editedAt: null,
  } as unknown as Article
  expect(toHtml(readParts(article).rest)).toBe('<h2>What happened</h2><p>So.</p>')
})
