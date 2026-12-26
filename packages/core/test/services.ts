import { createHash } from 'node:crypto'
import type { CloudKind } from '../src/clouds/types.ts'
import type { Http, HttpOptions, HttpResponse } from '../src/http.ts'

/** Stand-ins for the storages of others. They refuse whatever the real ones refuse, as their documentation says. */

export interface Service {
  http: (...request: Parameters<Http>) => ReturnType<Http> | undefined
  /** What the person does on the page of the provider. */
  person: 'waits' | 'agrees' | 'refuses'
  /** Every token stops working, as after a click on "Remove access". */
  revoke(): void
  /** Every access token ends, as after an hour. */
  expire(): void
  /** Answers every request for files with this. A WebDAV storage can do so only for some, such as PUT. */
  trouble?: { status: number; text: string; method?: string }
  isOffline: boolean
  /** Nothing is answered before this is over. */
  pause?: Promise<void>
  /** Takes files, but the connection breaks before the answer. */
  losesAnswer?: boolean
  /** A WebDAV storage that writes over a file whatever If-Match and If-None-Match say. */
  isCareless?: boolean
  /** Of a WebDAV storage. */
  password: string
  files: Map<string, { id: string; text: string; version: number }>
  log: string[]
}

type Handler = (request: {
  url: string
  method: string
  headers: Record<string, string>
  body: string
  form: Record<string, string>
}) => { status?: number; text?: string; json?: unknown; headers?: Record<string, string> }

const answerOf = (
  url: string,
  { status = 200, text, json, headers }: ReturnType<Handler>,
): HttpResponse => ({
  ok: status >= 200 && status < 300,
  status,
  url,
  text: text ?? (json === undefined ? '' : JSON.stringify(json)),
  headers: new Headers(headers),
})

const formOf = (body: string) =>
  Object.fromEntries(
    body.split('&').map((pair) => pair.split('=').map(decodeURIComponent) as [string, string]),
  )

function service(hosts: RegExp, build: (service: Service & { tokens: Tokens }) => Handler) {
  const tokens = createTokens()
  const self: Service & { tokens: Tokens } = {
    person: 'waits',
    isOffline: false,
    password: 'app password',
    files: new Map(),
    log: [],
    tokens,
    revoke: () => tokens.revoke(),
    expire: () => tokens.expire(),
    http(url, options: HttpOptions = {}) {
      if (!hosts.test(url)) return
      return (async () => {
        if (self.isOffline) throw new TypeError('fetch failed')
        const { method = 'GET', headers = {}, body = '' } = options
        self.log.push(`${method} ${url.split('?')[0]}`)
        await self.pause
        const answer = answerOf(url, handle({ url, method, headers, body, form: formOf(body) }))
        if (self.losesAnswer && method === 'PUT') throw new TypeError('fetch failed')
        return answer
      })()
    },
  }
  const handle = build(self)
  return self
}

interface Tokens {
  give(options?: { rotates?: boolean }): Record<string, unknown>
  renew(refresh: string, rotates?: boolean): Record<string, unknown> | undefined
  knows(headers: Record<string, string>): boolean
  revoke(): void
  expire(): void
}

function createTokens(): Tokens {
  let count = 0
  const access = new Set<string>()
  const refresh = new Set<string>()
  const answer = (withRefresh: boolean) => {
    count++
    access.add(`access-${count}`)
    if (withRefresh) refresh.add(`refresh-${count}`)
    return {
      access_token: `access-${count}`,
      expires_in: 3599,
      token_type: 'Bearer',
      ...(withRefresh ? { refresh_token: `refresh-${count}` } : {}),
    }
  }
  return {
    give: () => answer(true),
    renew(old, rotates = false) {
      if (!refresh.has(old)) return
      // Stricter than Microsoft, so that a device that keeps an old token is found out.
      if (rotates) refresh.delete(old)
      return answer(rotates)
    },
    knows: ({ Authorization = '' }) => access.has(Authorization.replace('Bearer ', '')),
    revoke() {
      access.clear()
      refresh.clear()
    },
    expire: () => access.clear(),
  }
}

let ids = 0
function save(files: Service['files'], name: string, text: string) {
  const old = files.get(name)
  const file = { id: old?.id ?? `file${++ids}`, text, version: (old?.version ?? 0) + 1 }
  files.set(name, file)
  return file
}

const deviceCode = 'urn:ietf:params:oauth:grant-type:device_code'

export function createGoogle(): Service {
  const uploads = new Map<string, string>()
  let asked = 0
  return service(/^https:\/\/(oauth2|www)\.googleapis\.com\//, (self) => (request) => {
    const { url, method, headers, body, form } = request
    if (url === 'https://oauth2.googleapis.com/device/code') {
      if (form.client_id !== 'google-id') return { status: 401, json: { error: 'invalid_client' } }
      if (form.scope !== 'https://www.googleapis.com/auth/drive.appdata')
        return { status: 400, json: { error: 'invalid_scope' } }
      return {
        json: {
          device_code: 'device',
          user_code: 'GQVQ-JKEC',
          verification_url: 'https://www.google.com/device',
          expires_in: 1800,
          interval: 5,
        },
      }
    }
    if (url === 'https://oauth2.googleapis.com/token') {
      if (form.client_secret !== 'google-secret')
        return { status: 401, json: { error: 'invalid_client' } }
      if (form.grant_type === 'refresh_token') {
        const next = self.tokens.renew(form.refresh_token ?? '')
        return next ? { json: next } : { status: 400, json: { error: 'invalid_grant' } }
      }
      if (form.grant_type !== deviceCode || form.device_code !== 'device')
        return { status: 400, json: { error: 'invalid_grant' } }
      if (self.person === 'refuses') return { status: 403, json: { error: 'access_denied' } }
      if (self.person === 'waits')
        return ++asked % 2
          ? { status: 428, json: { error: 'authorization_pending' } }
          : { status: 403, json: { error: 'slow_down' } }
      return { json: self.tokens.give() }
    }
    const isUpload = uploads.has(url)
    if (!isUpload && !self.tokens.knows(headers))
      return { status: 401, json: { error: { code: 401, message: 'Invalid Credentials' } } }
    if (self.trouble) return self.trouble
    const { pathname, searchParams } = new URL(url)
    if (pathname === '/drive/v3/files') {
      if (searchParams.get('spaces') !== 'appDataFolder') return { json: { files: [] } }
      return {
        json: {
          files: [...self.files].map(([name, { id, text }]) => ({
            id,
            name,
            md5Checksum: createHash('md5').update(text).digest('hex'),
          })),
        },
      }
    }
    if (isUpload && method === 'PUT') {
      save(self.files, uploads.get(url) as string, body)
      uploads.delete(url)
      return { json: {} }
    }
    const byId = [...self.files].find(([, { id }]) => pathname.endsWith(`/${id}`))
    if (pathname.startsWith('/upload/drive/v3/files')) {
      const name = byId?.[0] ?? (JSON.parse(body) as { name?: string; parents?: string[] })
      if (typeof name === 'object' && name.parents?.[0] !== 'appDataFolder')
        return { status: 403, json: { error: { message: 'Insufficient Permission' } } }
      const address = `https://www.googleapis.com/upload/drive/v3/files?upload_id=${uploads.size + ids}`
      uploads.set(address, typeof name === 'string' ? name : (name.name as string))
      return { headers: { Location: address } }
    }
    if (byId && method === 'DELETE') {
      self.files.delete(byId[0])
      return { status: 204 }
    }
    return byId && searchParams.get('alt') === 'media'
      ? { text: byId[1].text }
      : { status: 404, json: { error: { message: 'File not found' } } }
  })
}

export function createDropbox(): Service & { code: string; open(url: string): void } {
  let challenge = ''
  const self = service(/^https:\/\/(api|content)\.dropboxapi\.com\//, (self) => (request) => {
    const { url, method, headers, body, form } = request
    if (method !== 'POST') return { status: 400, text: 'Error in call to API function' }
    if (url === 'https://api.dropboxapi.com/oauth2/token') {
      if (form.client_id !== 'dropbox-id') return { status: 400, json: { error: 'invalid_client' } }
      if (form.grant_type === 'refresh_token') {
        const next = self.tokens.renew(form.refresh_token ?? '')
        return next ? { json: next } : { status: 400, json: { error: 'invalid_grant' } }
      }
      const isSame =
        createHash('sha256')
          .update(form.code_verifier ?? '')
          .digest('base64url') === challenge
      if (form.code !== 'the-code' || !isSame || (form.code_verifier ?? '').length < 43)
        return { status: 400, json: { error: 'invalid_grant' } }
      return { json: self.tokens.give() }
    }
    if (!self.tokens.knows(headers))
      return { status: 401, json: { error_summary: 'expired_access_token/' } }
    if (self.trouble) return self.trouble
    const entries = [...self.files].map(([name, { id, version }]) => ({
      '.tag': 'file',
      id: `id:${id}`,
      name,
      rev: `rev${version}`,
    }))
    // One file on each page, to see that all pages are read.
    if (url.endsWith('/2/files/list_folder')) {
      // The folder comes back with the first file after somebody deleted it.
      if ((JSON.parse(body) as { path: string }).path !== '' || entries.length === 0)
        return { status: 409, json: { error_summary: 'path/not_found/' } }
      return {
        json: { entries: entries.slice(0, 1), cursor: '1', has_more: entries.length > 1 },
      }
    }
    if (url.endsWith('/2/files/list_folder/continue')) {
      const at = Number((JSON.parse(body) as { cursor: string }).cursor)
      return {
        json: {
          entries: entries.slice(at, at + 1),
          cursor: String(at + 1),
          has_more: entries.length > at + 1,
        },
      }
    }
    if (url.endsWith('/2/files/delete_v2')) {
      const { path } = JSON.parse(body) as { path: string }
      const [name] = [...self.files].find(([, { id }]) => path === `id:${id}`) ?? []
      if (!name) return { status: 409, json: { error_summary: 'path_lookup/not_found/' } }
      self.files.delete(name)
      return { json: {} }
    }
    if (!/^application\/octet-stream$/.test(headers['Content-Type'] ?? ''))
      return { status: 400, text: 'Bad HTTP "Content-Type" header' }
    const { path, mode } = JSON.parse(headers['Dropbox-API-Arg'] ?? '{}') as {
      path: string
      mode?: string | { '.tag': 'update'; update: string }
    }
    if (url.endsWith('/2/files/upload')) {
      const old = self.files.get(path.slice(1))
      const isWanted =
        typeof mode === 'object'
          ? `rev${old?.version}` === mode.update
          : mode === 'overwrite' || (mode === 'add' && (!old || old.text === body))
      if (!path.startsWith('/') || !isWanted)
        return { status: 409, json: { error_summary: 'path/conflict/file/' } }
      save(self.files, path.slice(1), body)
      return { json: {} }
    }
    const found = [...self.files.values()].find(({ id }) => path === `id:${id}`)
    return found
      ? { text: found.text }
      : { status: 409, json: { error_summary: 'path/not_found/' } }
  })
  return Object.assign(self, {
    code: 'the-code',
    open(url: string) {
      const { origin, pathname, searchParams } = new URL(url)
      const query = Object.fromEntries(searchParams)
      if (
        `${origin}${pathname}` !== 'https://www.dropbox.com/oauth2/authorize' ||
        query.client_id !== 'dropbox-id' ||
        query.response_type !== 'code' ||
        query.token_access_type !== 'offline' ||
        // Without a list, Dropbox also asks for the name and the e-mail address.
        query.scope !== 'files.metadata.read files.content.read files.content.write' ||
        query.code_challenge_method !== 'S256'
      )
        throw new Error(`Dropbox would refuse ${url}`)
      challenge = query.code_challenge ?? ''
    },
  })
}

export function createMicrosoft(): Service {
  const root = '/v1.0/me/drive/special/approot'
  return service(
    /^https:\/\/(graph\.microsoft|login\.microsoftonline)\.com\//,
    (self) => (request) => {
      const { url, method, headers, body, form } = request
      if (url === 'https://login.microsoftonline.com/common/oauth2/v2.0/devicecode') {
        if (!/offline_access/.test(form.scope ?? '') || form.client_id !== 'microsoft-id')
          return { status: 400, json: { error: 'invalid_request' } }
        return {
          json: {
            device_code: 'device',
            user_code: 'EJRYV9VKZ',
            verification_uri: 'https://www.microsoft.com/link',
            interval: 5,
          },
        }
      }
      if (url === 'https://login.microsoftonline.com/common/oauth2/v2.0/token') {
        if (form.client_secret) return { status: 401, json: { error: 'invalid_client' } }
        if (form.grant_type === 'refresh_token') {
          const next = self.tokens.renew(form.refresh_token ?? '', true)
          return next ? { json: next } : { status: 400, json: { error: 'invalid_grant' } }
        }
        if (self.person === 'refuses')
          return { status: 400, json: { error: 'authorization_declined' } }
        if (self.person === 'waits')
          return { status: 400, json: { error: 'authorization_pending' } }
        return { json: self.tokens.give() }
      }
      if (!self.tokens.knows(headers))
        return { status: 401, json: { error: { code: 'InvalidAuthenticationToken' } } }
      if (self.trouble) return self.trouble
      const { pathname } = new URL(url)
      // The folder comes with the first file.
      if (pathname === `${root}/children` && self.files.size === 0)
        return { status: 404, json: { error: { code: 'itemNotFound' } } }
      if (pathname === `${root}/children`)
        return {
          json: {
            value: [
              { id: 'sub', name: 'Notes', folder: {} },
              ...[...self.files].map(([name, { id, version }]) => ({
                id,
                name,
                cTag: `"c:${id},${version}"`,
                file: {},
              })),
            ],
          },
        }
      const [, gone] = /^\/v1\.0\/me\/drive\/special\/approot:\/([^/:]+)$/.exec(pathname) ?? []
      if (gone && method === 'DELETE') return { status: self.files.delete(gone) ? 204 : 404 }
      const name = /^\/v1\.0\/me\/drive\/special\/approot:\/([^/:]+):\/content$/.exec(pathname)?.[1]
      if (!name) return { status: 400, json: { error: { code: 'invalidRequest' } } }
      if (method === 'PUT') {
        save(self.files, name, body)
        return { status: 201, json: {} }
      }
      const found = self.files.get(name)
      return found
        ? { text: found.text }
        : { status: 404, json: { error: { code: 'itemNotFound' } } }
    },
  )
}

export const createClouds: Record<CloudKind, () => Service> = {
  drive: createGoogle,
  dropbox: createDropbox,
  onedrive: createMicrosoft,
}

/** Writes its answers like Nextcloud, with the prefix d, or like Apache, with D and lp1. */
export function createWebdav(prefix = 'd'): Service {
  return service(/^https:\/\/cloud\.example\//, (self) => ({ url, method, headers, body }) => {
    if (headers.Authorization !== `Basic ${btoa(`ada:${self.password}`)}`)
      return { status: 401, headers: { 'WWW-Authenticate': 'Basic realm="Cloud"' } }
    if (self.trouble && method === (self.trouble.method ?? method)) return self.trouble
    const path = new URL(url).pathname
    if (path === '/') return { text: '<!doctype html><title>Welcome</title>' }
    if (!path.startsWith('/dav/')) return { status: 404 }
    const name = path.slice('/dav/'.length)
    if (method === 'PROPFIND') {
      if (headers.Depth !== '1') return { status: 403 }
      const row = (href: string, etag?: string) =>
        `<${prefix}:response><${prefix}:href>${href}</${prefix}:href><${prefix}:propstat><${prefix}:prop>${
          etag
            ? `<${prefix === 'D' ? 'lp1' : prefix}:getetag>${etag}</${prefix === 'D' ? 'lp1' : prefix}:getetag>`
            : `<${prefix}:getetag/>`
        }</${prefix}:prop><${prefix}:status>HTTP/1.1 200 OK</${prefix}:status></${prefix}:propstat></${prefix}:response>`
      return {
        status: 207,
        text: `<?xml version="1.0"?>\n<${prefix}:multistatus xmlns:${prefix}="DAV:" xmlns:lp1="DAV:">${[
          row('/dav/'),
          row('/dav/My%20photos/'),
          ...[...self.files].map(([name, { version }]) =>
            row(`/dav/${name}`, `&quot;${name}-${version}&quot;`),
          ),
        ].join('\n')}</${prefix}:multistatus>`,
      }
    }
    const found = self.files.get(name)
    if (method === 'PUT') {
      const { 'If-Match': same, 'If-None-Match': none } = headers
      const isOther = same !== undefined && same !== (found && `"${name}-${found.version}"`)
      if (!self.isCareless && (isOther || (none === '*' && found))) return { status: 412 }
      save(self.files, name, body)
      return { status: 201 }
    }
    if (method === 'DELETE') return { status: self.files.delete(name) ? 204 : 404 }
    return found ? { text: found.text } : { status: 404 }
  })
}
