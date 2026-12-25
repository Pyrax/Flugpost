import { fromMarkdown, type Node, parseContent, toText } from '@flugpost/core'
import { expect, test } from 'vitest'
import { compareLines, compareTexts, type Part } from '../src/changes.ts'

/** The text of the newer version alone. */
const withoutGone = (nodes: Node[]): Node[] =>
  nodes.flatMap((node): Node[] =>
    typeof node === 'string'
      ? [node]
      : node.tag === 's'
        ? []
        : [{ ...node, children: withoutGone(node.children) }],
  )

/** The first word of each paragraph, so that a pair is easy to read here. */
const first = (nodes: Node[]) =>
  toText(withoutGone(nodes))
    .trim()
    .split('\n')
    .map((line) => line.split(/[\s、]/)[0])
    .join(' ')
const pairs = (parts: Part[]) =>
  parts.map(({ before, after }) => `${first(after)} < ${first(before)}`)

/** The text with new words in square brackets, and those that went in curly ones. */
const marked = (nodes: Node[]): string =>
  nodes
    .map((node) => {
      if (typeof node === 'string') return node
      const inside = marked(node.children)
      if (node.tag === 's') return `{${inside}}`
      return node.tag === 'mark' && !inside.startsWith('{') ? `[${inside}]` : inside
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

test('finds what was left out, and marks what differs where most of a paragraph stayed', () => {
  const parts = compareTexts(
    trains,
    fromMarkdown(`From March, **night trains** will connect eleven cities again. Beds start at 49 euros, private ones at 139.

## Used cars

The railways bought 78 used cars and are refitting them. **New trains** will not arrive before 2029.

Three countries have lowered their track fees, two have not decided yet. The railways need 640,000 passengers in the first year.`),
  )
  expect(pairs(parts)).toEqual([
    'From < From Beds',
    'Used < Used',
    'The < The',
    ' < “People',
    'Three < Whether In',
  ])
  // What the AI only made shorter is one text with the original, also where much of that is gone.
  expect(parts.map(({ differs }) => differs)).toEqual(['words', 'words', 'words', 'all', 'all'])
  expect(marked(parts[2]?.after ?? [])).toBe(
    'The railways bought 78 used cars and are refitting them {in two workshops. New ones}. [New trains] will not arrive before 2029.',
  )
  expect(marked(parts[2]?.before ?? [])).toBe(
    'The railways bought 78 used cars and are refitting them in two workshops. New ones will not arrive before 2029.',
  )
  // The look of the text stays.
  expect(JSON.stringify(parts[2]?.after)).toContain(
    '{"tag":"strong","children":[{"tag":"mark","children":["New trains"]}]}',
  )
})

test('finds the source of a paragraph that the AI has moved, and takes what is left out in a row as one', () => {
  const parts = compareTexts(
    trains,
    fromMarkdown(`## What it costs

Beds in a shared compartment start at 49 euros, private ones at 139 euros.

In the first year the railways expect 640,000 passengers.

From March, sleeper trains will connect eleven cities again, among them Berlin and Paris.`),
  )
  expect(pairs(parts)).toEqual([
    'What Beds < Beds',
    ' < Used The “People Whether',
    'In < In',
    'From < From',
  ])
})

test('finds where each main point comes from, in any order', () => {
  const points = fromMarkdown(`- The railways need 640,000 passengers to break even.
- Night trains connect eleven cities again from March.
- Two countries have not decided about track fees.`)
  const parts = compareTexts(trains, points)
  expect(pairs(parts)).toEqual([
    'The < In',
    'Night < From',
    'Two < Whether',
    ' < Beds Used The “People',
  ])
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

  const list = `1. Open the lid
2. Pour the cold water
3. Wait five minutes`
  const items = compareTexts(fromMarkdown(list), fromMarkdown(list.replace('five', 'six')))
  expect(items.map(({ differs }) => differs)).toEqual(['not', 'not', 'words'])
  const starts = (parts: typeof items) =>
    parts.map(({ after }) => (after[0] as { start?: number }).start)
  expect(starts(items)).toEqual([1, 2, 3])
  const down = parseContent('<ol reversed><li>Kyoto</li><li>Nara</li><li>Osaka</li></ol>')
  expect(starts(compareTexts(down, down))).toEqual([3, 2, 1])
})

test('marks whole words in items that stand together, and leaves code as it is', () => {
  const text = 'Open the lid of the machine and then pour the cold water slowly.'
  const [steps] = compareTexts(
    parseContent(`<p>${text}</p>`),
    fromMarkdown('- Open the lid of the machine.\n- Then pour the warm water slowly.'),
  )
  expect(marked(steps?.after ?? [])).toBe(
    'Open the lid of the machine {and}.Then pour the {cold} [warm] water slowly.',
  )
  const code = (word: string) =>
    parseContent(`<ul><li>${word} it:<pre>if x:\n  go()</pre></li></ul>`)
  const [step] = compareTexts(code('Try'), code('Test'))
  expect(step?.differs).toBe('all')
  expect(JSON.stringify(step?.after)).toContain('if x:\\n  go()')
})

test('compares two lines, whatever they say', () => {
  const line = compareLines(
    'Shock: THIS line will be closed for weeks',
    'Line 4 will be closed for six weeks',
  )
  expect(marked(line.after)).toBe('{Shock: THIS} Line [4] will be closed for [six] weeks')
  expect(compareLines('You won’t believe this', 'Update drains laptops').differs).toBe('all')
  expect(compareLines('', 'A summary').before).toEqual([])
  expect(compareLines('“It’s 5 %…”', '"It\'s 5 %..."').differs).toBe('not')
  const price = compareLines('A bed for $49.50 a night', 'A bed for €49.90 a night')
  expect(marked(price.after)).toBe('A bed for {$49.50} [€49.90] a night')
  const japanese = compareLines('京都の寺院で入場を制限', '京都の寺院で入場を大幅に制限')
  expect(marked(japanese.after)).toBe('京都の寺院で入場を[大幅に]制限')
})

test('keeps every word that went, wherever it was', () => {
  const inOne = (before: string, after: string) =>
    marked(compareTexts(parseContent(before), parseContent(after))[0]?.after ?? [])
  const start = '<p>The museum by the river opens again in spring.'
  expect(inOne(`${start} Tickets cost ten euros.</p>`, `${start}</p>`)).toBe(
    'The museum by the river opens again in spring. {Tickets cost ten euros.}',
  )
  expect(inOne(`<p>At last! ${start.slice(3)}</p>`, `${start}</p>`)).toBe(
    '{At last!} The museum by the river opens again in spring.',
  )
  // Between two items of a list, too.
  const rest = 'Visitors book a time on the website before they come.'
  expect(
    inOne(
      `${start} It was closed for years. ${rest}</p>`,
      `<ul><li>${start}</li><li>${rest}</li></ul>`,
    ),
  ).toBe(`The museum by the river opens again in spring. {It was closed for years.} ${rest}`)
  // There are never two signs in a row.
  const line = compareLines(
    'It opens in March after ten years. Tickets are free for all.',
    'It opens in March, tickets are free for all.',
  )
  expect(marked(line.after)).toBe('It opens in March {after ten years}, tickets are free for all.')
  // Languages without spaces get none.
  expect(
    marked(compareLines('京都の寺院で入場を大幅に制限', '京都の寺院で入場を少し制限').after),
  ).toBe('京都の寺院で入場を{大幅に}[少し]制限')
})

test('puts what went in its own place, and not into a heading, code or small letters', () => {
  /** With the elements that are not blocks. */
  const shown = (nodes: Node[]): string =>
    nodes
      .map((node) => {
        if (typeof node === 'string') return node
        const inside = shown(node.children)
        if (node.tag === 's') return `{${inside}}`
        if (node.tag === 'mark') return inside.startsWith('{') ? inside : `[${inside}]`
        return node.tag === 'p' ? inside : `<${node.tag}>${inside}</${node.tag}>`
      })
      .join('')
  const inOne = (before: string, after: string) =>
    compareTexts(parseContent(before), parseContent(after))
      .map((part) => shown(part.after))
      .join('')
  const rest = 'The council expects 14 million euros, half of which the state pays.'
  const old = `<p>As so often, nobody knows for sure. ${rest}</p>`
  expect(inOne(old, `<h2>Costs</h2><p>${rest}</p>`)).toBe(
    `<h2>[Costs]</h2>{As so often, nobody knows for sure.} ${rest}`,
  )
  expect(inOne(`<h2>What it will cost</h2>${old}`, `<h2>Costs</h2><p>${rest}</p>`)).toBe(
    `<h2>{What it will cost} [Costs]</h2>{As so often, nobody knows for sure.} ${rest}`,
  )
  expect(inOne(`<h2>Costs</h2>${old}`, `<p>${rest}</p>`)).toBe(
    `<h2>{Costs}</h2>{As so often, nobody knows for sure.} ${rest}`,
  )
  expect(
    inOne(
      '<p>The city cut its CO<sub>2</sub> emissions from cars by half since 1990<sup>1</sup>.</p>',
      '<p>The city cut its CO<sub>2</sub> by half since 1990<sup>2</sup>.</p>',
    ),
  ).toBe(
    'The city cut its CO<sub>2</sub> {emissions from cars} by half since {1990<sup>1</sup>} [1990]<sup>[2]</sup>.',
  )
  const quote = (second: string) =>
    `<blockquote><p>We will close the pool for good.</p><p>${second}</p></blockquote>`
  expect(inOne(quote('As I said, the city has no money.'), quote('The city has no money.'))).toBe(
    '<blockquote>We will close the pool for good.{As I said,} The city has no money.</blockquote>',
  )
})

test('shows a sign that says something, and no other quotation marks', () => {
  const line = (before: string, after: string) => marked(compareLines(before, after).after)
  expect(line('It will be -5 degrees on Friday', 'It will be 5 degrees on Friday')).toBe(
    'It will be {-5} [5] degrees on Friday',
  )
  expect(line('Bank rated A by agency', 'Bank rated A+ by agency')).toBe(
    'Bank rated {A} [A+] by agency',
  )
  expect(line('Mayor of Freiburg resigns?', 'Mayor of Freiburg resigns')).toBe(
    'Mayor of Freiburg resigns{?}',
  )
  // Where nothing else changed, the word beside it helps to see it.
  expect(line('We eat, grandpa and all of us', 'We eat grandpa and all of us')).toBe(
    'We {eat,} [eat] grandpa and all of us',
  )
  expect(
    line('“We’re closing the pool,” said Weber on Friday', '"We\'re closing the pool," said Weber'),
  ).toBe('"We\'re closing the pool," said Weber {on Friday}')
  // A vowel sign is a part of its word.
  expect(
    line('नई सड़क का उद्घाटन किया और काम पूरा हो गया है', 'नई सड़कें का उद्घाटन किया और काम पूरा हो गया है'),
  ).toBe('नई {सड़क} [सड़कें] का उद्घाटन किया और काम पूरा हो गया है')
})

test('leaves a formula as it is, because browsers show no other words within one', () => {
  const energy = (part: number) =>
    parseContent(
      `<p>The energy of a body is <math><mfrac><mn>1</mn><mn>${part}</mn></mfrac><mi>m</mi></math> times the square of its speed.</p>`,
    )
  expect(compareTexts(energy(2), energy(3))).toEqual([
    { before: energy(2), after: energy(3), differs: 'all' },
  ])
})
