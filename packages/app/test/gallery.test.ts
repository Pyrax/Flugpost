import { type Article, type Element, parseContent } from '@flugpost/core'
import { expect, test } from 'vitest'
import { toHtml } from '../../core/src/content/html.ts'
import { readParts } from '../src/article.ts'
import { fit, inRows, type Pairs, pairsFor, type Size } from '../src/gallery.ts'

const photo = (name: string, size = '1200x800', more = '') => {
  const [width, height] = size.split('x')
  return `<img src="https://a.example/${name}"${size && ` width="${width}" height="${height}"`}${more}>`
}
const framed = (picture: string, words = '') =>
  `<figure>${picture}${words && `<figcaption>${words}</figcaption>`}</figure>`

/** The rows of the first gallery by the names of its files. In a frame, it is one level deeper. */
function rowsIn(html: string, pairs: Pairs = 'all') {
  const nodes = parseContent(html, 'https://a.example/')
  const [frame] = nodes
  const isFrame = nodes.length === 1 && typeof frame === 'object' && frame.tag === 'figure'
  const blocks = isFrame ? inRows(frame.children, pairs, true) : inRows(nodes, pairs)
  const rows = blocks.find((block) => Array.isArray(block))
  return rows?.map((row) =>
    row.map((one) => toHtml([one]).match(/src="https:\/\/a\.example\/([^".]+)/)?.[1]).join(' '),
  )
}
const size = (width: number, height: number): Size => [width, height]
const four = ['one', 'two', 'three', 'four']
const inARow = (name: (at: string) => string) => four.map((at) => `<p>${name(at)}</p>`).join('\n')

test('puts the photos of a gallery into rows of two, and the odd one alone', () => {
  const all = ['a.jpg', 'b.jpg', 'c.jpg'].map((name) => framed(photo(name)))
  expect(rowsIn(`<figure>${all.join('\n')}<figcaption>A week</figcaption></figure>`)).toEqual([
    'a b',
    'c',
  ])
  // Older ones of WordPress, and most sliders.
  const list = `<ul>${all.map((one) => `<li>${one}</li>`).join('')}</ul>`
  expect(rowsIn(`<p>Words.</p>${list}<p>Words.</p>`)).toEqual(['a b', 'c'])
  expect(rowsIn(`<figure>${list}</figure>`)).toEqual(['a b', 'c'])
  // Nothing is known about these files, but the website shows them as a gallery.
  expect(rowsIn(`<figure>${photo('a', '')}${photo('b', '')}</figure>`)).toEqual(['a b'])
  expect(rowsIn(framed(photo('a.jpg'), 'Alone'))).toBeUndefined()
})

test('four photos after each other are a gallery too, with nothing but captions between them', () => {
  const link = (at: string) => `<a href="https://a.example/large">${photo(`${at}.jpg`, '')}</a>`
  expect(rowsIn(`<p>Words.</p>${inARow(link)}<p>Words.</p>`)).toEqual(['one two', 'three four'])
  const captioned = four.map((at) => framed(photo(`${at}.jpg`), 'In the morning')).join('')
  expect(rowsIn(captioned)).toEqual(['one two', 'three four'])
  // What a gallery of WordPress is in its feed.
  const small = inARow((at) => photo(`${at}-150x150.jpg`, '150x150')).replace(/<\/?p>/g, '')
  expect(rowsIn(small)).toEqual(['one-150x150 two-150x150', 'three-150x150 four-150x150'])
  // All of it stays, in its order.
  const nodes = parseContent(captioned)
  expect(inRows(nodes, 'all').flat(2)).toEqual(nodes)

  const three = four.slice(1).map((at) => photo(`${at}.jpg`))
  expect(rowsIn(three.join(''))).toBeUndefined()
  expect(rowsIn(`${three.join('')}<p>Words.</p>${three.join('')}`)).toBeUndefined()
  expect(rowsIn(inARow(link), 'galleries')).toBeUndefined()
  expect(inRows(nodes, undefined)).toBe(nodes)
})

test('what has to stay large keeps the whole width', () => {
  const stays = (name: (at: string) => string) => expect(rowsIn(inARow(name))).toBeUndefined()
  // Charts, pictures of a screen, and files of which nobody knows what they are.
  stays((at) => photo(`${at}.png`))
  stays((at) => photo(`${at}.jpg?format=png`))
  stays((at) => photo(at, ''))
  stays((at) => photo(`map-${at}.jpg`))
  stays((at) => photo(`${at}.jpg`, '', ' alt="A chart of the prices"'))
  stays((at) => framed(photo(`${at}.jpg`), 'Auf dieser Landkarte'))
  // What goes on below, lines of a comic, small signs, and photos with a story of their own.
  stays((at) => photo(`${at}.jpg`, '800x2400'))
  stays((at) => photo(`${at}.jpg`, '1200x300'))
  stays((at) => photo(`${at}.jpg`, '120x90'))
  stays((at) => framed(photo(`${at}.jpg`), 'A long story. '.repeat(12)))
  // A gallery with one chart in it may have more of them.
  expect(
    rowsIn(`<figure>${photo('a.jpg')}${photo('b.jpg')}${photo('c.png')}</figure>`),
  ).toBeUndefined()
  // These words only look alike.
  expect(rowsIn(inARow((at) => photo(`${at}.jpg`, '', ' alt="A maple on the planet"')))).toEqual([
    'one two',
    'three four',
  ])
})

test('a photo that would be a mere line beside another one gets a row of its own', () => {
  const shapes = ['1200x800', '3000x1000', '800x1200', '1200x800', '1200x800']
  const all = shapes.map((shape, at) => photo(`${'abcde'[at]}.jpg`, shape))
  expect(rowsIn(all.join(''))).toEqual(['a', 'b', 'c d', 'e'])
  const [one, other] = parseContent(photo('a.jpg', '600x1000') + photo('b.jpg', '1600x700'))
  const pair = [one, other] as Element[]
  expect(fit(pair)).toBe(false)
  // The files have the last word.
  expect(fit(pair, [size(600, 1000), size(1600, 1000)])).toBe(true)
  expect(fit(pair, [size(Number.NaN, Number.NaN), size(1200, 800)])).toBe(true)
})

test('a photo gets a row of its own when its caption would be a tower beside the other one', () => {
  const words = 'The tram stop in front of the station, and behind it the ministry of traffic.'
  const high = framed(photo('a.jpg', '800x1200'), words)
  const wide = framed(photo('b.jpg', '1600x900'), words)
  const all = [high, wide, framed(photo('c.jpg'), words), framed(photo('d.jpg'), words)]
  expect(rowsIn(all.join(''))).toEqual(['a', 'b c', 'd'])
  expect(rowsIn([framed(photo('a.jpg', '800x1200'), 'A tram'), ...all.slice(1)].join(''))).toEqual([
    'a b',
    'c d',
  ])
})

test('comics and emails keep their pictures below each other', () => {
  const article = {
    id: 'a1',
    title: 'A week in Kyoto',
    feedTitle: 'Travels',
    excerpt: '',
    words: 300,
    full: true,
    editedAt: null,
    url: 'https://a.example/1',
    content: `<p>Words of a story.</p>${inARow((at) => photo(`${at}.jpg`))}`,
  } as unknown as Article
  expect(readParts(article).pairs).toBe('all')
  expect(readParts({ ...article, words: 4 }).pairs).toBe('galleries')
  // What the feed sent was only a picture, and the website has words around it.
  expect(readParts({ ...article, teaser: photo('one.jpg') }).pairs).toBe('galleries')
  expect(pairsFor({ ...article, feedTitle: 'Webcomics' }, false)).toBeUndefined()
  expect(pairsFor({ ...article, id: `mail-${'a'.repeat(24)}-1` }, false)).toBeUndefined()
})
