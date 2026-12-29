import { UserError } from './context.ts'

export interface HttpResponse {
  ok: boolean
  status: number
  /** The address after redirects. */
  url: string
  /** Set when every redirect was permanent, so the new address can be remembered. */
  movedTo?: string
  /** Set when a redirect turned a request with content into one without, so what was sent did not get there. */
  turnedToGet?: boolean
  text: string
  headers: { get(name: string): string | null }
}

export interface HttpOptions {
  method?: 'GET' | 'HEAD' | 'POST' | 'PUT' | 'PATCH' | 'DELETE' | 'PROPFIND' | 'MKCOL'
  headers?: Record<string, string>
  body?: string
  maxBytes?: number
  /** Reads the first `maxBytes` and leaves the rest, instead of refusing a page that is larger. */
  onlyStart?: boolean
  /** Milliseconds until the request is given up. */
  timeout?: number
  /** The person typed this address in their settings, so it may be on their own network. */
  own?: boolean
}

/** The website is there, but lets no page in a browser read what it sends (CORS). Only an app or a server can read it. */
export class ShutOutError extends UserError {
  readonly host: string
  constructor(url: string) {
    const { host } = new URL(url)
    super(
      `${host} does not let a page in a browser read it. Flugpost on your phone or computer can.`,
    )
    this.host = host
  }
}

/** Fetches pages, feeds and APIs. Each host provides one: the server blocks private networks, the apps bypass CORS. */
export type Http = (url: string, options?: HttpOptions) => Promise<HttpResponse>

export const userAgent = 'Flugpost/0.1 (+https://github.com/Pyrax/Flugpost)'

/** This one wants no two requests at a time. */
export const isOpenRss = (url: string) => url.startsWith('https://openrss.org/')

/**
 * Open RSS only hands out feeds to programs that ask for one by its type. Nobody else is asked this way: Forgejo and
 * Gitea would send the commits of a project instead of its page or the feed at the address.
 */
export const wantsFeed = (url: string): Record<string, string> =>
  isOpenRss(url)
    ? { Accept: 'application/atom+xml, application/rss+xml, application/xml;q=0.9, */*;q=0.7' }
    : {}

/** Whether an address names this device or the network at home. */
export function isAtHome(url: string): boolean {
  // Anyone can write an email.
  if (url.startsWith('mail:')) return false
  const host = (/^\w+:\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)/.exec(url)?.[1] ?? '')
    .toLowerCase()
    .replace(/\.$/, '')
  if (host.startsWith('[')) return /^\[(::1?\]|::ffff:|f[cd]|fe[89ab])/.test(host)
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host))
    return /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(
      host,
    )
  // Any other number, such as 127.1 or 0x7f000001, is a trick to hide one of these.
  if (/^[\dx][\da-fx.]*$/.test(host) && !/\.[a-z][a-z-]+$/.test(host)) return true
  return (
    !host.includes('.') ||
    /\.(local|localhost|lan|internal|home|home\.arpa)$/.test(host) ||
    /(^|\.)fritz\.box$/.test(host)
  )
}

/** A feed from the web must not make the app open pages at home. A feed at home may. */
export const mayOpen = (url: string, feed: string) => !isAtHome(url) || isAtHome(feed)

/** The same for a picture or a sound in an article. One that came inside of an email has only a number. */
export const mayShow = (url: string, feed: string, { pictures }: { pictures?: string }) =>
  mayOpen(url, feed) ||
  (feed.startsWith('mail:') && url.startsWith('cid:')) ||
  Boolean(pictures && url.startsWith(pictures))

/** Decodes a body with the charset from the header, the byte order mark or the XML declaration. */
function decodeBody(bytes: Uint8Array, contentType?: string | null): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return new TextDecoder('utf-16le').decode(bytes)
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return new TextDecoder('utf-16be').decode(bytes)
  if (bytes[0] === 0xef && bytes[1] === 0xbb && bytes[2] === 0xbf)
    return new TextDecoder().decode(bytes)
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  // Programs for .NET often say UTF-16 and write UTF-8. What can be read here is not UTF-16.
  const declared =
    /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1] ??
    /<\?xml[^>]*encoding=["'](?!utf-?16)([\w-]+)/i.exec(head)?.[1] ??
    /<meta[^>]*charset=["']?(?!utf-?16)([\w-]+)/i.exec(head)?.[1] ??
    'utf-8'
  try {
    return new TextDecoder(declared).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

/** What an app needs to know when it loads a whole page before it hands it over. */
export type Limits = Required<Pick<HttpOptions, 'maxBytes' | 'onlyStart' | 'timeout'>>

const redirects = new Set([301, 302, 303, 307, 308])
/** Headers that may follow a redirect to another website. Any other could be a key. */
const harmless = new Set([
  'accept',
  'accept-language',
  'content-type',
  'if-modified-since',
  'if-none-match',
  'user-agent',
])

interface Step {
  url: URL
  method: NonNullable<HttpOptions['method']>
  headers: Headers
  body?: string
}

/** The request that a redirect asks for. */
function redirected({ url, method, headers, body }: Step, status: number, location: string): Step {
  const next = new URL(location, url)
  const isSame = next.host === url.host
  // A key for one website must not follow the redirect to another. Services have many names for its header.
  const isSafe = isSame && !(url.protocol === 'https:' && next.protocol === 'http:')
  const kept = new Headers([...headers].filter(([name]) => isSafe || harmless.has(name)))
  // Many servers at home only send people to their address with https, and mean the same request there.
  const isMeant = status > 303 || (status < 303 && isSame && next.pathname === url.pathname)
  return isMeant
    ? { url: next, method, headers: kept, body }
    : { url: next, method: 'GET', headers: kept }
}

/** A page in a browser cannot follow redirects by itself, and only sees where they ended. */
const endOf = ({ redirected, url }: Response, asked: URL) => (redirected ? url : asked.href)

/**
 * Builds an Http from any fetch that can leave redirects to us. `check` sees every address on the way
 * and throws for the ones this host must not visit.
 */
export const httpOver =
  (
    send: (url: string, init: RequestInit & Limits) => Promise<Response>,
    check?: (url: URL, own: boolean) => void | Promise<void>,
  ): Http =>
  async (address, options = {}) => {
    const { maxBytes = 12_000_000, onlyStart = false, timeout = 20_000, own = false } = options
    const { method = 'GET', body } = options
    if (!URL.canParse(address)) throw new UserError('This is not a web address.')
    const signal = AbortSignal.timeout(timeout)
    const init = { redirect: 'manual', signal, maxBytes, onlyStart, timeout } as const
    const headers = new Headers({ 'User-Agent': userAgent, ...options.headers })
    let step: Step = { url: new URL(address), method, headers, body }
    let permanent = true
    for (let hop = 0; hop < 7; hop++) {
      const { url, ...request } = step
      if (url.protocol !== 'https:' && url.protocol !== 'http:')
        throw new UserError('Only web addresses work here.')
      await check?.(url, own)
      const response = await send(url.href, { ...init, ...request })
      const { ok, status } = response
      const location = redirects.has(status) ? response.headers.get('location') : null
      if (!location)
        return {
          ok,
          status,
          url: endOf(response, url),
          movedTo: hop > 0 && permanent ? url.href : undefined,
          turnedToGet: step.method !== method || undefined,
          text: decodeBody(
            await readLimited(response, maxBytes, onlyStart),
            response.headers.get('content-type'),
          ),
          headers: response.headers,
        }
      await response.body?.cancel()
      permanent &&= status === 301 || status === 308
      step = redirected(step, status, location)
      if (!own && !mayOpen(step.url.href, address))
        throw new UserError(
          'This website leads to an address on your own network, such as the sign-in page of a hotel.',
        )
    }
    throw new UserError('This address leads in circles.')
  }

async function readLimited(
  response: Response,
  maxBytes: number,
  onlyStart: boolean,
): Promise<Uint8Array> {
  if (!onlyStart && Number(response.headers.get('content-length')) > maxBytes) {
    await response.body?.cancel()
    throw new UserError('This page is too large.')
  }
  const chunks: Uint8Array[] = []
  let size = 0
  // An iPhone can only loop over a body from iOS 27 on.
  const reader = response.body?.getReader()
  while (reader && size <= maxBytes) {
    const { done, value } = await reader.read()
    if (done) break
    size += value.length
    chunks.push(value)
  }
  if (size > maxBytes) {
    await reader?.cancel()
    if (!onlyStart) throw new UserError('This page is too large.')
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.length
  }
  return bytes
}

/** Node names what is wrong with a certificate in the cause, and the apps do so in the text. */
export const isUntrusted = (error: unknown): boolean =>
  /certificate|CERT_|_CERT|_SIGNATURE|CertPath|self.signed|UnknownIssuer|altname/i.test(
    `${error} ${(Object(error) as { cause?: { code?: string } }).cause?.code}`,
  )

export const noTrust = (host: string) =>
  `${host} has a certificate that Flugpost does not trust. It needs one from a public authority.`
