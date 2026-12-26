import { afterEach, beforeEach, expect, test, vi } from 'vitest'

/** What a page in a browser asks websites and services for. */

const asked: { url: string; method: string; headers: Record<string, string>; mode?: string }[] = []

beforeEach(() => {
  asked.length = 0
  vi.stubGlobal('location', { protocol: 'https:' })
  vi.stubGlobal('navigator', { onLine: true })
  vi.stubGlobal('fetch', async (url: string, { method = 'GET', headers, mode }: RequestInit) => {
    asked.push({ url, method, headers: Object.fromEntries(new Headers(headers)), mode })
    if (url.includes('closed.example') && mode !== 'no-cors') throw new TypeError('Failed to fetch')
    if (url.includes('gone.example')) throw new TypeError('Failed to fetch')
    return new Response('{}')
  })
})
afterEach(() => vi.unstubAllGlobals())

const { http, fetchHere } = await import('../src/client/browser/http.ts')

test('a feed is asked for without anything that needs a permission', async () => {
  const headers = { 'User-Agent': 'Flugpost', 'If-None-Match': '"1"', 'Content-Type': 'text/plain' }
  await http('http://open.example/feed', { headers })
  expect(asked).toMatchObject([{ url: 'https://open.example/feed', headers: {} }])
  expect(asked[0]?.headers).toEqual({})
})

test('the key of a storage or a service stays with its question', async () => {
  const headers = { Authorization: 'Bearer key', 'User-Agent': 'Flugpost' }
  await http('https://storage.example/list', { headers })
  await fetchHere('https://api.anthropic.com/v1/models', { headers: { 'X-Api-Key': 'key' } })
  expect(asked.map(({ headers }) => headers)).toEqual([
    { authorization: 'Bearer key' },
    { 'x-api-key': 'key', 'anthropic-dangerous-direct-browser-access': 'true' },
  ])
})

test('tells a website that shuts this page out from one that is gone', async () => {
  await expect(http('https://closed.example/feed')).rejects.toThrow(
    'does not let a page in a browser',
  )
  await expect(http('https://gone.example/feed')).rejects.toThrow('fetch failed')
  // It is not asked again for a while.
  asked.length = 0
  await expect(http('https://closed.example/feed')).rejects.toThrow(
    'does not let a page in a browser',
  )
  expect(asked).toEqual([])
})
