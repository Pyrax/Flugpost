import { httpOver, isAtHome, type Limits, ShutOutError } from '@flugpost/core'

/**
 * The network as a page in a browser sees it. It may ask any website, but only reads the answer where the website says
 * that other pages may (CORS). For anything else than a plain question, the browser asks for that beforehand, and most
 * websites do not know what to say then. So a feed is asked for without the marks of the last visit. The browser has its
 * own, and asks with them.
 */
const marks = ['if-none-match', 'if-modified-since']

/** Of a page with https, a browser loads nothing without it. Most websites answer there too. */
const secured = (address: string) =>
  location.protocol === 'https:' && !isAtHome(address)
    ? address.replace(/^http:/, 'https:')
    : address

const ask = (address: string, init: RequestInit) =>
  fetch(address, { ...init, credentials: 'omit', referrerPolicy: 'no-referrer' })

/** Without the wish to read it, every answer is allowed. So none means that nobody is there. */
const isThere = (address: string, signal?: AbortSignal | null) =>
  ask(address, { method: 'HEAD', mode: 'no-cors', cache: 'no-store', signal }).then(
    () => true,
    () => false,
  )

/**
 * What let this page in and what shut it out, by address and website, for half an hour. A website that did so for three
 * of its pages does it for all. Only its feed may still be open.
 */
const opened = new Set<string>()
const closed = new Map<string, Set<string>>()
const enough = 3
setInterval(() => closed.clear(), 30 * 60_000)

function isClosed(url: string): boolean {
  const pages = closed.get(new URL(url).origin)
  return Boolean(pages && !opened.has(url) && (pages.has(url) || pages.size >= enough))
}

async function load(address: string, init: RequestInit): Promise<Response> {
  const url = secured(address)
  if (isClosed(url)) throw new ShutOutError(url)
  try {
    const response = await ask(url, init)
    opened.add(url)
    return response
  } catch (error) {
    if (init.signal?.aborted) throw error
    // Browsers do not say what was wrong, and each of them has other words for that.
    if (!navigator.onLine || !(await isThere(url, init.signal))) throw new Error('fetch failed')
    const { origin } = new URL(url)
    closed.set(origin, (closed.get(origin) ?? new Set()).add(url))
    throw new ShutOutError(url)
  }
}

/** For feeds, websites and storages. */
export const http = httpOver((address: string, init: RequestInit & Limits) => {
  const { method = 'GET', body, signal } = init
  const headers = new Headers(init.headers)
  // The browser says who it is, and some would have to ask first whether they may say anything else.
  for (const name of ['user-agent', ...marks]) headers.delete(name)
  // There is nothing in such a request. Whatever is left may be the key of a service.
  if (method === 'GET') headers.delete('content-type')
  return load(address, { method, body, signal, headers, redirect: 'follow', cache: 'no-cache' })
})

/** For AI and connected services. */
export function fetchHere(address: string, init: RequestInit = {}): Promise<Response> {
  const headers = new Headers(init.headers)
  headers.delete('user-agent')
  // The key belongs to the person at this browser. That is what Anthropic wants to hear before it lets a page in.
  if (new URL(address).hostname === 'api.anthropic.com')
    headers.set('anthropic-dangerous-direct-browser-access', 'true')
  return load(address, { ...init, headers })
}
