/**
 * The parts of URL and URLSearchParams that the engine needs, because the JavaScript engine of Lynx has neither.
 * Names in other scripts, such as müller.de, stay as they are: Android turns them into their ASCII form.
 */

const ports: Record<string, string> = { http: '80', https: '443', ws: '80', wss: '443' }

const encode = (text: string, keep: RegExp) =>
  Array.from(text, (char) =>
    keep.test(char) ? char : char === '%' ? '%' : encodeURIComponent(char.toWellFormed?.() ?? char),
  ).join('')

const pathChars = /[\w\-.~!$&'()*+,;=:@/%|[\]^\\]/
const queryChars = /[\w\-.~!$&()*+,;=:@/?%|[\]^\\`{}]/
const hashChars = /[\w\-.~!$&'()*+,;=:@/?%|[\]^\\#{}]/

/** Removes "." and ".." the way a browser does before it asks a server. */
function resolvePath(path: string): string {
  const out: string[] = []
  const parts = path.replace(/\\/g, '/').split('/').slice(1)
  for (const [index, part] of parts.entries()) {
    const last = index === parts.length - 1
    const plain = part.replace(/%2e/gi, '.')
    if (plain === '..') {
      out.pop()
      if (last) out.push('')
    } else if (plain === '.') {
      if (last) out.push('')
    } else out.push(part)
  }
  return `/${out.join('/')}`
}

interface Parts {
  scheme: string
  auth: string
  host: string
  port: string
  path: string
  query: string
  hash: string
}

function parse(input: string, base?: Parts): Parts {
  const text = input.trim().replace(/[\t\n\r]/g, '')
  const invalid = () => new TypeError(`Invalid URL: ${input}`)
  const [, beforeHash = '', hash = ''] = /^([^#]*)(#[\s\S]*)?$/.exec(text) ?? []
  const scheme = /^([a-z][a-z\d+.-]*):/i.exec(beforeHash)?.[1]?.toLowerCase()
  const parts: Parts = {
    scheme: '',
    auth: '',
    host: '',
    port: '',
    path: '',
    query: '',
    hash: encode(hash, hashChars),
  }
  let rest = beforeHash
  if (scheme) {
    rest = rest.slice(scheme.length + 1)
    if (!(scheme in ports)) return { ...parts, scheme, path: encode(rest, queryChars) }
    // "https:page" means a page next to the base when both have the same scheme.
    if (/^[/\\]{2}/.test(rest) || base?.scheme !== scheme) rest = `//${rest.replace(/^[/\\]+/, '')}`
    parts.scheme = scheme
  } else {
    if (!base || !(base.scheme in ports)) throw invalid()
    parts.scheme = base.scheme
  }

  const at = rest.indexOf('?')
  const query = at < 0 ? '' : rest.slice(at)
  const path = at < 0 ? rest : rest.slice(0, at)
  parts.query = encode(query, queryChars)

  if (/^[/\\]{2}/.test(path)) {
    const [, authority = '', after = ''] = /^[/\\]{2}([^/\\]*)([\s\S]*)$/.exec(path) ?? []
    const split = authority.lastIndexOf('@')
    parts.auth = split < 0 ? '' : authority.slice(0, split)
    const [, host = '', port = ''] =
      /^(\[[\da-f:.]+\]|[^:]*)(?::(\d*))?$/i.exec(authority.slice(split + 1)) ?? []
    if (!host || /[\s<>^|%\\]/.test(host) || Number(port) > 65535) throw invalid()
    parts.host = host.toLowerCase()
    parts.port = port === ports[parts.scheme] ? '' : port && String(Number(port))
    parts.path = resolvePath(encode(after || '/', pathChars))
    return parts
  }
  if (!base) throw invalid()
  Object.assign(parts, { auth: base.auth, host: base.host, port: base.port })
  if (!path) {
    parts.path = base.path
    if (at < 0) parts.query = base.query
  } else {
    const full = /^[/\\]/.test(path) ? path : base.path.replace(/[^/]*$/, '') + path
    parts.path = resolvePath(encode(full, pathChars))
  }
  return parts
}

const known = new WeakMap<object, Parts>()

export class SearchParams {
  private list: [string, string][] = []
  private changed?: () => void

  constructor(init?: string | Record<string, string> | Iterable<[string, string]> | SearchParams) {
    if (typeof init === 'string') {
      const decode = (text: string) => {
        const plain = text.replace(/\+/g, ' ')
        try {
          return decodeURIComponent(plain)
        } catch {
          return plain
        }
      }
      for (const pair of init.replace(/^\?/, '').split('&')) {
        if (!pair) continue
        const at = pair.indexOf('=')
        this.list.push(
          at < 0 ? [decode(pair), ''] : [decode(pair.slice(0, at)), decode(pair.slice(at + 1))],
        )
      }
    } else if (init) {
      const entries =
        Symbol.iterator in init ? (init as Iterable<[string, string]>) : Object.entries(init)
      for (const [name, value] of entries) this.list.push([String(name), String(value)])
    }
  }

  /** Writes changes back into the address that these belong to. */
  static of(query: string, changed: () => void): SearchParams {
    const params = new SearchParams(query)
    params.changed = changed
    return params
  }

  get size() {
    return this.list.length
  }
  get(name: string): string | null {
    return this.list.find(([key]) => key === name)?.[1] ?? null
  }
  getAll(name: string): string[] {
    return this.list.filter(([key]) => key === name).map(([, value]) => value)
  }
  has(name: string): boolean {
    return this.list.some(([key]) => key === name)
  }
  append(name: string, value: string): void {
    this.list.push([name, String(value)])
    this.changed?.()
  }
  set(name: string, value: string): void {
    const at = this.list.findIndex(([key]) => key === name)
    if (at < 0) this.list.push([name, String(value)])
    else {
      this.list = this.list.filter(([key], index) => key !== name || index === at)
      this.list[at] = [name, String(value)]
    }
    this.changed?.()
  }
  delete(name: string): void {
    this.list = this.list.filter(([key]) => key !== name)
    this.changed?.()
  }
  sort(): void {
    this.list.sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
    this.changed?.()
  }
  forEach(run: (value: string, name: string) => void): void {
    for (const [name, value] of this.list) run(value, name)
  }
  entries() {
    return this.list.map(([name, value]): [string, string] => [name, value])[Symbol.iterator]()
  }
  keys() {
    return this.list.map(([name]) => name)[Symbol.iterator]()
  }
  values() {
    return this.list.map(([, value]) => value)[Symbol.iterator]()
  }
  [Symbol.iterator]() {
    return this.entries()
  }
  toString(): string {
    const write = (text: string) =>
      encodeURIComponent(text)
        .replace(/%20/g, '+')
        .replace(/[!'()~]/g, (char) => `%${char.charCodeAt(0).toString(16).toUpperCase()}`)
    return this.list.map(([name, value]) => `${write(name)}=${write(value)}`).join('&')
  }
}

export class Address {
  private parts: Parts
  readonly searchParams: SearchParams

  constructor(input: string | Address, base?: string | Address) {
    const from = base === undefined ? undefined : (known.get(base as object) ?? parse(String(base)))
    this.parts = parse(String(input), from)
    known.set(this, this.parts)
    this.searchParams = SearchParams.of(this.parts.query, () => {
      const text = this.searchParams.toString()
      this.parts.query = text && `?${text}`
    })
  }

  static canParse(input: string, base?: string): boolean {
    return Address.parse(input, base) !== null
  }
  static parse(input: string, base?: string): Address | null {
    try {
      return new Address(input, base)
    } catch {
      return null
    }
  }

  get protocol() {
    return `${this.parts.scheme}:`
  }
  get username() {
    return this.parts.auth.split(':')[0] ?? ''
  }
  get password() {
    return this.parts.auth.split(':').slice(1).join(':')
  }
  get hostname() {
    return this.parts.host
  }
  get port() {
    return this.parts.port
  }
  get host() {
    return this.parts.host + (this.parts.port && `:${this.parts.port}`)
  }
  get origin() {
    return this.parts.host ? `${this.protocol}//${this.host}` : 'null'
  }
  get pathname() {
    return this.parts.path
  }
  set pathname(path: string) {
    this.parts.path = resolvePath(encode(path.startsWith('/') ? path : `/${path}`, pathChars))
  }
  get search() {
    return this.parts.query === '?' ? '' : this.parts.query
  }
  set search(query: string) {
    this.parts.query = query && encode(query.startsWith('?') ? query : `?${query}`, queryChars)
  }
  get hash() {
    return this.parts.hash === '#' ? '' : this.parts.hash
  }
  set hash(hash: string) {
    this.parts.hash = hash && encode(hash.startsWith('#') ? hash : `#${hash}`, hashChars)
  }
  get href() {
    const { auth, host, path, query, hash } = this.parts
    if (!host) return `${this.protocol}${path}${hash}`
    return `${this.protocol}//${auth && `${auth}@`}${this.host}${path}${query}${hash}`
  }
  toString() {
    return this.href
  }
  toJSON() {
    return this.href
  }
}
