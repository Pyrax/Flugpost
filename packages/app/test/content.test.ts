import { parseContent } from '@flugpost/core'
import { expect, test } from 'vitest'
import { toHtml } from '../../core/src/content/html.ts'
import { withoutImage, wordsBelow } from '../src/content.ts'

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
})

test('says below the first words of a post only what follows them', () => {
  expect(wordsBelow({ title: 'I made soup', excerpt: 'I made soup' })).toBe('')
  expect(wordsBelow({ title: 'I made…', excerpt: 'I made soup' })).toBe('soup')
  expect(wordsBelow({ title: 'Berlin', excerpt: 'Berlin has snow.' })).toBe('Berlin has snow.')
})
