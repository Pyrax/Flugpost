import type { Article, Version } from '@flugpost/core'
import { expect, test } from 'vitest'
import { editsBetween, knownVersion } from '../src/versions.ts'

const article = { url: 'https://site.example/storm', imageUrl: null } as Article
const version = (at: number, content: string, whole: string | null = null, title = 'Storm') =>
  ({ at, title, content, whole }) satisfies Version

const same = '<p>The harbour is closed until tomorrow.</p><p>Trains go again from noon.</p>'
const words = ({ blocks }: ReturnType<typeof editsBetween>) =>
  blocks.map(({ isSame, parts }) => (isSame ? parts.length : parts.map(({ differs }) => differs)))

test('starts with the version that someone has read', () => {
  const versions = [version(30, 'c'), version(20, 'b'), version(10, 'a')]
  const known = (openedAt: number | null) => knownVersion({ versions, openedAt })
  expect([known(12), known(25)]).toEqual([2, 1])
  // Whoever opens it for the first time, or knows the newest one, sees what the last edit was.
  expect([known(null), known(5), known(31)]).toEqual([1, 1, 1])
})

test('puts paragraphs without changes together', () => {
  const [before, after] = ['12 people were injured.', '15 people were injured.'].map(
    (text, index) => version(index, `${same}<p>In the old town, ${text}</p>${same}`),
  ) as [Version, Version]
  const edits = editsBetween(before, after, article)
  expect(words(edits)).toEqual([2, ['words'], 2])
  expect(edits).toMatchObject({ title: undefined, isBeginning: false })
  expect(editsBetween(before, { ...after, title: 'Heavy storm' }, article).title).toBeDefined()
})

test('compares the whole texts, or what the feed sent when only one of them is known', () => {
  const [teaser, news] = ['<p>The storm is here.</p>', '<p>The storm is gone.</p>']
  const whole = editsBetween(
    version(1, teaser, `${teaser}${same}`),
    version(2, news, `${news}${same}`),
    article,
  )
  expect(words(whole)).toEqual([['words'], 2])
  const half = editsBetween(version(1, teaser, `${teaser}${same}`), version(2, news), article)
  expect(words(half)).toEqual([['words']])
  expect(half.isBeginning).toBe(true)
  // Such as a feed that had nothing but titles before.
  expect(words(editsBetween(version(1, ''), version(2, news), article))).toEqual([['all']])
})
