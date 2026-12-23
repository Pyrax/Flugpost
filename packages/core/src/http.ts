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
  /** Milliseconds until the request is given up. */
  timeout?: number
  /** The person typed this address in their settings, so it may be on their own network. */
  own?: boolean
}

/** Fetches pages, feeds and APIs. Each host provides one: the server blocks private networks, the apps bypass CORS. */
export type Http = (url: string, options?: HttpOptions) => Promise<HttpResponse>

export const userAgent = 'Flugpost/0.1 (+https://github.com/Pyrax/Flugpost)'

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
