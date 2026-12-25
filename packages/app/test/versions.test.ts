import type { Article, ArticleRow, Client, Version } from '@flugpost/core'
import { expect, test, vi } from 'vitest'
import { queries } from '../src/data.ts'
import { isOriginal, preferOriginal, showVersion } from '../src/original.ts'
import { translated } from '../src/translation.ts'
import { editsBetween, knownVersion } from '../src/versions.ts'

const url = 'https://site.example/storm'
const version = (at: number, content: string, whole: string | null = null, title = 'Storm') =>
  ({ at, title, content, whole }) satisfies Version

const same = '<p>The harbour is closed until tomorrow.</p><p>Trains go again from noon.</p>'
const words = ({ blocks }: ReturnType<typeof editsBetween>) =>
  blocks.map(({ isSame, parts }) => (isSame ? parts.length : parts.map(({ differs }) => differs)))

test('starts with the version that someone has read', () => {
  const versions = [version(30, 'c'), version(20, 'b'), version(10, 'a')]
  const known = (knownAt: number | null) => {
    const { index, isRead } = knownVersion({ versions, knownAt, isBehind: false })
    return isRead ? index : 'last'
  }
  expect([known(5), known(12), known(25)]).toEqual([2, 2, 1])
  // Whoever opens it for the first time, or knows the newest one, sees what the last edit was.
  expect([known(null), known(31)]).toEqual(['last', 'last'])
})

test('puts paragraphs without changes together', () => {
  const [before, after] = ['12 people were injured.', '15 people were injured.'].map(
    (text, index) => version(index, `${same}<p>In the old town, ${text}</p>${same}`),
  ) as [Version, Version]
  const edits = editsBetween(before, after, url)
  expect(words(edits)).toEqual([2, ['words'], 2])
  expect(edits).toMatchObject({ title: undefined, isFeed: undefined })
  expect(editsBetween(before, { ...after, title: 'Heavy storm' }, url).title).toBeDefined()
})

test('finds the paragraphs that stayed, also when they look much alike', () => {
  const rows = Array.from({ length: 9 }, (_, index) => `<p>Row ${index} of the table is full.</p>`)
  const later = [...rows.slice(0, 3), '<p>The hall has been closed since.</p>', ...rows.slice(4)]
  const edits = editsBetween(version(1, rows.join('')), version(2, later.join('')), url)
  expect(words(edits)).toEqual([3, ['all'], 5])
  const longer = [...rows, '<p>That is all.</p>'].join('')
  expect(words(editsBetween(version(1, rows.join('')), version(2, longer), url))).toEqual([
    9,
    ['all'],
  ])
})

test('tells a new paragraph and a new point apart from one with other words', () => {
  const before = `${same}<p>The police count 12 injured people, two of them badly.</p><ul><li>No ferries.</li>
    <li>Trains go as far as Bremen.</li><li>No school.</li></ul>`
  const after = `${same}<p>The police count 15 injured people, three of them badly.</p><p>In the north, a dike broke.</p>
    <ul><li>No ferries.</li><li>Trains go as far as Hanover.</li><li>No school.</li><li>Listen to the radio.</li></ul>`
  const edits = editsBetween(version(1, before), version(2, after), url)
  expect(words(edits)).toEqual([2, ['words', 'all'], 1, ['words'], 1, ['all']])
  expect(edits.blocks[1]?.parts[1]?.before).toEqual([])
})

test('compares the whole texts, or what the feed sent when only one of them is known', () => {
  const [teaser, news] = ['<p>The storm is here.</p>', '<p>The storm is gone.</p>']
  const whole = editsBetween(
    version(1, teaser, `${teaser}${same}`),
    version(2, news, `${news}${same}`),
    url,
  )
  expect(words(whole)).toEqual([['words'], 2])
  const half = editsBetween(version(1, teaser, `${teaser}${same}`), version(2, news), url)
  expect(words(half)).toEqual([['words']])
  expect(half.isFeed).toBe('unknown')
  // The website has only a new summary.
  const summary = editsBetween(version(1, teaser, same), version(2, news, same), url)
  expect(words(summary)).toEqual([['words']])
  expect(summary.isFeed).toBe('same')
  // Such as a feed that had nothing but titles before.
  expect(words(editsBetween(version(1, ''), version(2, news), url))).toEqual([['all']])
})

test('an article that got another title has it in the lists, too', async () => {
  vi.stubGlobal('document', Object.assign(new EventTarget(), { hidden: false }))
  const list = ['articles.list', { view: 'unread' }]
  const title = () =>
    queries.getQueryData<{ pages: { articles: ArticleRow[] }[] }>(list)?.pages[0]?.articles[0]
      ?.title
  const open = {
    id: 'pool',
    title: 'Pool closes',
    excerpt: 'For long.',
    translateInto: 'German',
  } as Article
  const change = {
    title: 'Schwimmbad schließt',
    originalTitle: 'Pool closes',
    excerpt: null,
    originalExcerpt: 'For long.',
    content: 'Für lange Zeit.',
    hidden: false,
  }
  const done = { ...open, title: change.title, translateInto: undefined, change } as Article
  const client = { call: async () => done, subscribe: () => () => {} } as unknown as Client
  queries.setQueryData(list, { pages: [{ articles: [open] }], pageParams: [undefined] })
  await translated(client, open, new AbortController())
  expect(title()).toBe('Schwimmbad schließt')
  showVersion(done, true)
  expect(title()).toBe('Pool closes')

  // Someone chose the original on another device, before there was a translation here.
  Object.assign(done, { title: 'Pool closes', original: true })
  done.change = { ...done.change, hidden: true } as Article['change']
  await translated(client, { ...open, original: true }, new AbortController())
  expect(title()).toBe('Pool closes')
  vi.unstubAllGlobals()
})

test('a choice counts at once here, and after that the last one of any device', () => {
  const article = (original?: boolean) => {
    const now = { id: 'storm', title: 'Storm', original } as Article
    queries.setQueryData(['articles.get', { id: 'storm' }], now)
    return now
  }
  expect(isOriginal(article())).toBe(false)
  preferOriginal('storm', true)
  expect([isOriginal(article()), isOriginal(article(false))]).toEqual([true, true])
  // The engine knows it by now, and then the computer takes it back.
  preferOriginal('storm')
  expect([isOriginal(article(true)), isOriginal(article(false))]).toEqual([true, false])
  // Whoever has only the id, such as for a copy as Markdown, gets the same.
  article(true)
  expect(isOriginal({ id: 'storm' })).toBe(true)
})
