import { UserError } from './context.ts'

export interface HttpResponse {
  ok: boolean
  status: number
  /** The address after redirects. */
  url: string
  /** Set when every redirect was permanent, so the new address can be remembered. */
  movedTo?: string
  text: string
  headers: { get(name: string): string | null }
}

export interface HttpOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'PROPFIND' | 'MKCOL'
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

/** Fetches pages, feeds and APIs. Each host provides one: the server blocks private networks, the apps bypass CORS. */
export type Http = (url: string, options?: HttpOptions) => Promise<HttpResponse>

export const userAgent = 'Flugpost/0.1 (+https://github.com/Pyrax/Flugpost)'

/** Whether an address names this device or the network at home. */
export function isAtHome(url: string): boolean {
  const host = (/^\w+:\/\/(?:[^/?#@]*@)?(\[[^\]]*\]|[^/?#:]*)/.exec(url)?.[1] ?? '').toLowerCase()
  if (host.startsWith('[')) return /^\[(::1?\]|::ffff:|f[cd]|fe[89ab])/.test(host)
  if (/^\d+\.\d+\.\d+\.\d+$/.test(host))
    return /^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01])|100\.(6[4-9]|[7-9]\d|1[01]\d|12[0-7]))\./.test(
      host,
    )
  return !host.includes('.') || /\.(local|localhost|lan|internal|home|home\.arpa)$/.test(host)
}

/** A feed from the web must not make the app open pages at home. A feed at home may. */
export const mayOpen = (url: string, feed: string) => !isAtHome(url) || isAtHome(feed)

const names = new Map<string, string>([
  ['latin1', 'windows-1252'],
  ['iso-8859-1', 'windows-1252'],
])

/** Decodes a body with the charset from the header, the byte order mark or the XML declaration. */
export function decodeBody(bytes: Uint8Array, contentType?: string | null): string {
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024))
  const declared =
    /charset=["']?([\w-]+)/i.exec(contentType ?? '')?.[1] ??
    /<\?xml[^>]*encoding=["']([\w-]+)/i.exec(head)?.[1] ??
    /<meta[^>]*charset=["']?([\w-]+)/i.exec(head)?.[1] ??
    'utf-8'
  const label = declared.toLowerCase()
  try {
    return new TextDecoder(names.get(label) ?? label).decode(bytes)
  } catch {
    return new TextDecoder().decode(bytes)
  }
}

const redirects = new Set([301, 302, 303, 307, 308])

/**
 * Builds an Http from any fetch that can leave redirects to us. `check` sees every address on the way
 * and throws for the ones this host must not visit.
 */
export const httpOver =
  (
    send: (url: string, init: RequestInit) => Promise<Response>,
    check?: (url: URL, own: boolean) => void | Promise<void>,
  ): Http =>
  async (address, options = {}) => {
    const { maxBytes = 12_000_000, onlyStart = false, timeout = 20_000, own = false } = options
    const signal = AbortSignal.timeout(timeout)
    let { method = 'GET', body } = options
    const headers = new Headers({ 'User-Agent': userAgent, ...options.headers })
    let url = new URL(address)
    let permanent = true
    for (let hop = 0; hop < 7; hop++) {
      if (url.protocol !== 'https:' && url.protocol !== 'http:')
        throw new UserError('Only web addresses work here.')
      await check?.(url, own)
      const response = await send(url.href, { method, headers, body, redirect: 'manual', signal })
      const location = redirects.has(response.status) ? response.headers.get('location') : null
      if (!location) {
        const text = decodeBody(
          await readLimited(response, maxBytes, onlyStart),
          response.headers.get('content-type'),
        )
        return {
          ok: response.ok,
          status: response.status,
          url: url.href,
          movedTo: hop > 0 && permanent ? url.href : undefined,
          text,
          headers: response.headers,
        }
      }
      await response.body?.cancel()
      permanent &&= response.status === 301 || response.status === 308
      const next = new URL(location, url)
      // A key for one website must not follow the redirect to another.
      if (next.origin !== url.origin) headers.delete('Authorization')
      if (response.status === 303 || (method === 'POST' && response.status < 303)) {
        method = 'GET'
        body = undefined
      }
      url = next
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
  for await (const chunk of (response.body ?? []) as AsyncIterable<Uint8Array>) {
    size += chunk.length
    chunks.push(chunk)
    if (size <= maxBytes) continue
    if (!onlyStart) throw new UserError('This page is too large.')
    break // Leaving the loop also ends the transfer.
  }
  const bytes = new Uint8Array(size)
  let at = 0
  for (const chunk of chunks) {
    bytes.set(chunk, at)
    at += chunk.length
  }
  return bytes
}
