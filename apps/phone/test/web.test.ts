import { describe, expect, test } from 'vitest'
import patterns from '../build/patterns.mjs'
import { unicode } from '../build/unicode.ts'
import { EnglishDates, writeDate, writeNumber } from '../src/web/dates.ts'
import { Answer, HeaderList, Parts } from '../src/web/fetch.ts'
import { teach } from '../src/web/patterns.ts'
import { Decoder, Encoder, fromBase64, toBase64 } from '../src/web/text.ts'
import { Address, SearchParams } from '../src/web/url.ts'

// The phone has to come to the same results as a browser, so Node's own versions are the measure.

describe('addresses', () => {
  const addresses: [string, string?][] = [
    ['https://example.com'],
    ['HTTPS://Example.COM:443/a/../b/./c/?x=1#top'],
    ['http://example.com:8080/a//b'],
    ['https://user:pass@example.com/path'],
    ['https://example.com/ü ö/%20?q=ü&r=%26 x#ä'],
    ['  https://example.com/new\nline  '],
    ['/feed.xml', 'https://example.com/blog/post?x=1'],
    ['feed.xml', 'https://example.com/blog/post?x=1#y'],
    ['../img/a.png', 'https://example.com/blog/2024/post/'],
    ['../../../../a.png', 'https://example.com/blog/'],
    ['?page=2', 'https://example.com/blog/post?x=1'],
    ['#part', 'https://example.com/blog/post?x=1'],
    ['', 'https://example.com/blog/post?x=1#y'],
    ['//cdn.example.com/a.js', 'https://example.com/'],
    ['https:a.png', 'https://example.com/b/c'],
    ['https:/example.org/x', 'http://example.com/b/c'],
    ['http://192.168.1.4:3000/api'],
    ['http://[::1]:11434/v1'],
    ['mailto:someone@example.com'],
    ['javascript:alert(1)'],
    ['data:text/plain,hello'],
    ['.', 'https://example.com/a/b/c'],
    ['..', 'https://example.com/a/b/c'],
    ['a?b/../c', 'https://example.com/x/y'],
    ['https://example.com/a"b<c>d{e}'],
    ['https://example.com?utm=1'],
    ['https://example.com/a?b=c?d'],
  ]
  test.each(addresses)('%s from %s', (input, base) => {
    const real = new URL(input, base)
    const own = new Address(input, base)
    for (const part of [
      'href',
      'origin',
      'host',
      'hostname',
      'port',
      'pathname',
      'search',
      'hash',
      'protocol',
    ] as const)
      expect([part, own[part]]).toEqual([part, real[part]])
  })
  test.each(['', 'example.com', '/feed', 'https://', 'http://a b/', 'https://exa<mple.com'])(
    'refuses %s',
    (input) => {
      expect(URL.canParse(input)).toBe(false)
      expect(Address.canParse(input)).toBe(false)
    },
  )
  test('changes', () => {
    const [own, real] = [new Address('https://a.example/x?b=1'), new URL('https://a.example/x?b=1')]
    for (const url of [own, real]) {
      url.searchParams.set('q', 'two words & more')
      url.searchParams.delete('b')
      url.pathname = '/y/../z'
      url.hash = 'end'
    }
    expect(own.href).toBe(real.href)
    expect(new SearchParams({ a: "it's (1)", b: 'ü' }).toString()).toBe(
      new URLSearchParams({ a: "it's (1)", b: 'ü' }).toString(),
    )
  })
})

test('text and bytes', () => {
  const text = 'Grüße, 京都 🚂 ﻿done \ud800'
  const bytes = new Encoder().encode(text)
  expect([...bytes]).toEqual([...new TextEncoder().encode(text)])
  expect(new Decoder().decode(bytes)).toBe(new TextDecoder().decode(bytes))
  const parts = new Decoder()
  let joined = ''
  for (const byte of bytes) joined += parts.decode(Uint8Array.of(byte), { stream: true })
  expect(joined + parts.decode()).toBe(new TextDecoder().decode(bytes))
  for (const plain of ['', 'a', 'ab', 'abc', 'user:pass'])
    expect(fromBase64(toBase64(plain))).toBe(plain)
  expect(toBase64('user:pass')).toBe(btoa('user:pass'))
})

test('answers in parts', async () => {
  const parts = new Parts(() => {})
  parts.push('{"a":')
  setTimeout(() => {
    parts.push('"ü"}')
    parts.end()
  }, 5)
  const answer = new Answer(parts, { status: 201, headers: { 'Content-Type': 'text/plain' } })
  expect(answer.ok && answer.headers.get('content-type')).toBe('text/plain')
  expect(await answer.json()).toEqual({ a: 'ü' })
  expect([...new HeaderList({ A: '1', b: '2' })]).toEqual([
    ['a', '1'],
    ['b', '2'],
  ])
})

test('dates and numbers', () => {
  const time = new Date(2026, 11, 3, 9, 5).getTime()
  expect(writeDate("EEEE, d 'of' MMMM", time)).toBe('Thursday, 3 of December')
  expect(writeDate('h:mm a', time)).toBe('9:05 am')
  expect(writeDate('d.M.yy', time)).toBe('3.12.26')
  for (const options of [
    { hour: '2-digit', minute: '2-digit' },
    { dateStyle: 'short' },
    { day: 'numeric', month: 'long' },
    { month: 'long', year: 'numeric' },
  ] as const) {
    const locale = 'dateStyle' in options ? 'en-CA' : 'en-GB'
    expect(new EnglishDates(locale, options, 'UTC').format(time)).toBe(
      new Intl.DateTimeFormat(locale, options).format(time),
    )
  }
  expect([950, 1234, 1234567, 1234.5678].map((value) => writeNumber(value))).toEqual([
    '950',
    '1,234',
    '1,234,567',
    '1,234.5678',
  ])
})

test('characters by class', () => {
  const Taught = teach(RegExp, unicode())
  const text = 'Grüße 京都 x٣ - „Ja“ 🚂 é, 2 €'
  for (const source of [
    '\\p{L}+',
    '[\\p{L}\\p{N}]+',
    '[^\\s\\p{L}\\p{N}]',
    '(?<!\\p{L})\\p{L}',
    '\\P{L}+',
  ])
    expect(text.match(new Taught(source, 'gu'))).toEqual(text.match(new RegExp(source, 'gu')))
  const copy = new Taught(`${new Taught('\\p{L}', 'u').source}$`, 'iu')
  expect(copy.test('aÜ') && copy instanceof RegExp).toBe(true)
  expect(patterns('const a = /[\\p{L}/]+/gu, b = 4 / 2 / 1')).toBe(
    'const a = RegExp("[\\\\p{L}/]+", "gu"), b = 4 / 2 / 1',
  )
})
