import { fromMarkdown, type Node, parseContent, toText } from '@flugpost/core'
import { expect, test } from 'vitest'
import { compareLines, compareTexts, type Part } from '../src/changes.ts'

/** The first word of each paragraph, so that a pair is easy to read here. */
const first = (nodes: Node[]) =>
  toText(nodes)
    .split('\n')
    .map((line) => line.split(/[\s、]/)[0])
    .join(' ')
const pairs = (parts: Part[]) =>
  parts.map(({ before, after }) => `${first(after)} < ${first(before)}`)

/** The text with the marked words in brackets. */
const marked = (nodes: Node[]): string =>
  nodes
    .map((node) => {
      if (typeof node === 'string') return node
      const inside = marked(node.children)
      return node.tag === 'mark' ? `[${inside}]` : inside
    })
    .join('')

const trains = parseContent(`
  <p>From March, sleeper trains will connect eleven cities again, among them Berlin, Paris, Vienna and Milan.</p>
  <figure><img src="https://a.example/x.jpg"></figure>
  <p>Beds in a shared compartment start at 49 euros, private ones at 139 euros. Sales open on 12 January.</p>
  <h2>Used cars first</h2>
  <p>The railways bought 78 used cars and are refitting them in two workshops. New ones will not arrive before 2029.</p>
  <blockquote>“People do not ask for luxury. They ask for a door that locks.”</blockquote>
  <p>Whether the lines last depends on track fees. Three countries have lowered them, two have not decided yet.</p>
  <p>In the first year the railways expect 640,000 passengers, which is what they need to break even.</p>`)

test('finds what was left out, and marks new words where most of a paragraph stayed', () => {
  const parts = compareTexts(
    trains,
    fromMarkdown(`From March, **night trains** will connect eleven cities again. Beds start at 49 euros, private ones at 139.

## Used cars

The railways bought 78 used cars. New ones will not arrive before 2029.

Three countries have lowered their track fees, two have not decided yet. The railways need 640,000 passengers in the first year.`),
  )
  expect(pairs(parts)).toEqual([
    'From < From Beds',
    'Used < Used',
    'The < The',
    ' < “People',
    'Three < Whether In',
  ])
  expect(marked(parts[0]?.after ?? [])).toBe(
    'From March, [night] trains will connect eleven cities again. Beds start at 49 euros, private ones at 139.',
  )
  // The look of the text stays.
  expect(JSON.stringify(parts[0]?.after)).toContain('{"tag":"strong","children":[{"tag":"mark"')
})

test('finds where each main point comes from, in any order', () => {
  const points = fromMarkdown(`- The railways need 640,000 passengers to break even.
- Night trains connect eleven cities again from March.
- Two countries have not decided about track fees.`)
  const parts = compareTexts(trains, points)
  expect(pairs(parts)).toEqual(['The < In', 'Night < From', 'Two < Whether'])
  expect(parts.every(({ after }) => (after[0] as { tag: string }).tag === 'ul')).toBe(true)
})

test('puts a translation beside its original, by names, numbers, order and length', () => {
  const german = parseContent(`
    <p>Das BSI warnt vor einer Schwachstelle in der Bibliothek libpixel. Angreifer nutzen sie bereits aus.</p>
    <p>Betroffen sind alle Versionen vor 4.2.1. Das Update steht seit Montag bereit.</p>
    <h2>Wer ist betroffen?</h2>
    <p>Besonders gefährdet sind Server, die hochgeladene Bilder automatisch verkleinern, etwa in Shops und Foren.</p>
    <p>Rund 12.000 Programme enthalten libpixel, darunter Browser, Messenger und viele Apps für Fotos.</p>
    <p>Drei Ehrenamtliche pflegen das Projekt. „Wir haben alle noch einen Hauptberuf“, schreibt Tom Aldridge.</p>`)
  const parts = compareTexts(
    german,
    fromMarkdown(`Germany’s BSI warns of a flaw in the libpixel library that attackers already exploit. All versions before 4.2.1 are affected, and an update has been out since Monday.

## Who is affected?

Servers that resize uploaded images on their own are most at risk, for example in shops and forums.

Around 12,000 programs contain libpixel, among them browsers, messengers and many photo apps.

Three volunteers look after the project. “We all still have day jobs,” writes Tom Aldridge.`),
  )
  expect(pairs(parts)).toEqual([
    'Germany’s < Das Betroffen',
    'Who < Wer',
    'Servers < Besonders',
    'Around < Rund',
    'Three < Drei',
  ])
  expect(parts.every(({ differs }) => differs === 'all')).toBe(true)
})

test('shows a text whole when it cannot be taken apart, and keeps the numbers of a list', () => {
  const [whole, ...none] = compareTexts(
    parseContent('<p>京都市は来年四月から予約制を始める。</p><p>市民は無料で入場できる。</p>'),
    fromMarkdown('- Kyoto starts bookings in April.\n- Locals enter for free.'),
  )
  expect(none).toEqual([])
  expect(first(whole?.after ?? [])).toBe('Kyoto Locals')

  const list = '<ol><li>Open the lid</li><li>Pour the water</li><li>Wait five minutes</li></ol>'
  const parts = compareTexts(parseContent(list), parseContent(list.replace('five', 'six')))
  expect(parts.map(({ differs }) => differs)).toEqual(['not', 'not', 'words'])
  expect(parts[2]?.after).toMatchObject([{ tag: 'ol', start: 3 }])
})

test('compares two lines, whatever they say', () => {
  const line = compareLines(
    'Shock: THIS line will be closed for weeks',
    'Line 4 will be closed for six weeks',
  )
  expect(marked(line.after)).toBe('Line [4] will be closed for [six] weeks')
  expect(compareLines('You won’t believe this', 'Update drains laptops').differs).toBe('all')
  expect(compareLines('', 'A summary').before).toEqual([])
  const japanese = compareLines('京都の寺院で入場を制限', '京都の寺院で入場を大幅に制限')
  expect(marked(japanese.after)).toBe('京都の寺院で入場を[大幅に]制限')
})
