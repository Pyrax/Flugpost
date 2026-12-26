import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'
import { beforeEach, expect, test } from 'vitest'

/** The worker that keeps the files of the page, with a network and a cache that exist only here. */

const scope = 'https://here.example/app/'
const code = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')

/** What the website has at the moment. Without a text, the connection breaks. */
let website: Record<string, string | undefined>
let kept: Map<string, Response>
const handlers: Record<string, (event: unknown) => void> = {}

const keyOf = (request: Request | string) => (typeof request === 'string' ? request : request.url)
const cache = {
  match: async (request: Request) => kept.get(keyOf(request))?.clone(),
  put: async (request: Request, response: Response) => void kept.set(keyOf(request), response),
  delete: async (request: Request) => kept.delete(keyOf(request)),
  keys: async () => [...kept.keys()].map((url) => new Request(url)),
}

beforeEach(() => {
  kept = new Map()
  runInNewContext(code, {
    URL,
    Request,
    Response,
    registration: { scope },
    caches: { open: async () => cache },
    self: {
      addEventListener: (name: string, handler: (event: unknown) => void) => {
        handlers[name] = handler
      },
    },
    fetch: async (request: Request | string) => {
      const path = keyOf(request).slice(scope.length)
      if (!(path in website)) return new Response('', { status: 404 })
      const text = website[path]
      if (text === undefined) throw new TypeError('Failed to fetch')
      const type = path.endsWith('.json') ? 'application/json' : 'text/html'
      return new Response(text, { headers: { 'Content-Type': type } })
    },
  })
})

/** Loads a file as the browser does it for a page, and waits until the worker has done the rest too. */
async function load(path = '', mode = 'navigate'): Promise<string> {
  const rest: Promise<unknown>[] = []
  let answer: Promise<Response> | undefined
  handlers.fetch?.({
    request: { url: scope + path, method: 'GET', headers: new Headers(), mode },
    respondWith: (response: Promise<Response>) => {
      answer = response
    },
    waitUntil: (work: Promise<unknown>) => rest.push(work),
  })
  const text = await (await answer)?.text()
  await Promise.all(rest)
  return text ?? ''
}

const version = (name: string) => ({
  '': `<script src="./assets/main-${name}.js"></script>`,
  'files.json': JSON.stringify([`./assets/main-${name}.js`, `./assets/later-${name}.js`]),
  [`assets/main-${name}.js`]: name,
  [`assets/later-${name}.js`]: `later ${name}`,
  'assets/font.woff2': 'font',
})
const files = () => [...kept.keys()].map((url) => url.slice(scope.length)).sort()
const offline = () => {
  website = Object.fromEntries(Object.keys(website).map((path) => [path, undefined]))
}

test('a new version replaces the old one once all of it is there', async () => {
  website = version('a')
  await load()
  await load('assets/font.woff2', 'cors')
  expect(files()).toEqual(['', 'assets/font.woff2', 'assets/later-a.js', 'assets/main-a.js'])
  website = version('b')
  expect(await load()).toContain('main-b')
  expect(files()).toEqual(['', 'assets/font.woff2', 'assets/later-b.js', 'assets/main-b.js'])
  offline()
  expect(await load()).toContain('main-b')
  expect(await load('assets/later-b.js', 'cors')).toBe('later b')
})

test('the old version still opens when the connection breaks during an update', async () => {
  website = version('a')
  await load()
  // Only the page arrives.
  website = { ...version('b'), 'assets/main-b.js': undefined }
  expect(await load()).toContain('main-a')
  expect(await load('assets/main-a.js', 'cors')).toBe('a')
  // The page starts, and something that it needs later is missing.
  website = { ...version('b'), 'assets/later-b.js': undefined }
  expect(await load()).toContain('main-b')
  offline()
  expect(await load()).toContain('main-a')
  expect(await load('assets/later-a.js', 'cors')).toBe('later a')
})

test('whoever opens a schema of the website still has the app without a connection', async () => {
  website = { ...version('a'), 'schemas/plugin.schema.json': '{}' }
  await load()
  const before = files()
  expect(await load('schemas/plugin.schema.json')).toBe('')
  expect(files()).toEqual(before)
  offline()
  expect(await load()).toContain('main-a')
})

test('without a list of files, what a page needs later comes when somebody needs it', async () => {
  const { 'files.json': _, ...before } = version('a')
  website = before
  await load()
  await load('assets/later-a.js', 'cors')
  const { 'files.json': __, ...after } = version('b')
  website = after
  expect(await load()).toContain('main-b')
  expect(files()).toEqual(['', 'assets/main-b.js'])
})
