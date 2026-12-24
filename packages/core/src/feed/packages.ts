import type { Http } from '../http.ts'
import { addressAt, sources } from './sources.ts'

/** Where packages come from, by the id of the service that announces new versions of them. */
export const packageKinds = [
  'npm',
  'pypi',
  'crates',
  'packagist',
  'rubygems',
  'nuget',
  'github',
] as const
export type PackageKind = (typeof packageKinds)[number]

export interface Package {
  kind: PackageKind
  name: string
}

/** The first part of a package address (purl), such as pkg:npm/react@19.0.0. */
const kindOfPurl: Record<string, PackageKind> = {
  npm: 'npm',
  pypi: 'pypi',
  cargo: 'crates',
  composer: 'packagist',
  gem: 'rubygems',
  nuget: 'nuget',
  github: 'github',
  golang: 'github',
}

export interface PackageList {
  packages: Package[]
  /** Parts whose new versions are announced nowhere, by the name of where they come from. */
  others: { from: string; count: number }[]
}

/**
 * Reads the packages a program is made of, from a list of its parts (CycloneDX or SPDX as JSON) or from the file of a
 * package manager: package.json, composer.json, requirements.txt, pyproject.toml, Pipfile, Cargo.toml, go.mod, Gemfile
 * or a project of .NET. Returns undefined when the file is something else.
 */
export function readPackages(text: string): PackageList | undefined {
  const found = /^\s*\{/.test(text) ? fromJson(text) : fromText(text)
  if (!found?.length) return undefined
  const known = new Map<string, Package>()
  const others = new Map<string, number>()
  for (const entry of found) {
    if (typeof entry === 'string') others.set(entry, (others.get(entry) ?? 0) + 1)
    else known.set(`${entry.kind} ${entry.name.toLowerCase()}`, entry)
  }
  return {
    packages: [...known.values()].sort((a, b) => a.name.localeCompare(b.name)),
    others: [...others].map(([from, count]) => ({ from, count })).sort((a, b) => b.count - a.count),
  }
}

/** A package, or only the name of where a part comes from that nobody announces new versions of. */
type Found = Package | string
const ownProject = 'your own projects'
/** The website that a part is loaded from directly. */
const placeOf = (address: string) =>
  /^(?:[\w+]+:(?:\/\/)?)?(?:[^@/]*@)?([^/:?#]+)/.exec(address)?.[1] ?? 'other places'

function fromJson(text: string): Found[] | undefined {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text)
  } catch {
    return undefined
  }
  const parts = partsOf([data.components, data.packages])
  if (parts.length > 0) return parts
  if (data.require)
    // Names without a slash are PHP itself and its extensions.
    return Object.keys({ ...entries(data.require), ...entries(data['require-dev']) })
      .filter((name) => name.includes('/'))
      .map((name) => ({ kind: 'packagist', name }))
  return ['dependencies', 'devDependencies', 'peerDependencies', 'optionalDependencies'].flatMap(
    (group) =>
      Object.entries(entries(data[group])).flatMap(([name, version]) =>
        fromNpm(name, String(version)),
      ),
  )
}

const entries = (value: unknown) =>
  (value && typeof value === 'object' ? value : {}) as Record<string, unknown>

/** What stands behind a name in package.json is not always a version: it can be another name, a project or a folder. */
function fromNpm(name: string, version: string): Found[] {
  const alias = /^npm:(@?[^@]+)/.exec(version)?.[1]
  if (alias) return [{ kind: 'npm', name: alias }]
  if (version.startsWith('catalog:')) return [{ kind: 'npm', name }]
  if (/^(?:workspace|file|link|portal|patch):|^(?:\.|\/|~\/)/.test(version)) return [ownProject]
  const project =
    projectIn(version) ?? /^(?:github:)?([\w.-]+\/[\w.-]+)(?:#.*)?$/.exec(version)?.[1]
  if (project) return [{ kind: 'github', name: project }]
  return [version.includes(':') ? placeOf(version) : { kind: 'npm', name }]
}

/** Goes through the parts of an SBOM, which can hold parts of their own. */
function partsOf(start: unknown[]): Found[] {
  const found: Found[] = []
  const waiting = [...start]
  while (waiting.length > 0) {
    const value = waiting.pop()
    if (Array.isArray(value)) {
      for (const entry of value) waiting.push(entry)
      continue
    }
    if (!value || typeof value !== 'object') continue
    const part = value as Record<string, unknown>
    waiting.push(part.components)
    const purls = [part.purl, ...listOf(part.externalRefs).map(locatorOf)]
    const purl = purls.find((address) => typeof address === 'string')
    if (typeof purl !== 'string') continue
    // Where the kind of a package has no feeds, its project on GitHub may.
    const project = [
      ...listOf(part.externalReferences).map(({ type, url }) => type === 'vcs' && url),
      part.downloadLocation,
    ]
      .map((address) => projectIn(String(address)))
      .find(Boolean)
    found.push(fromPurl(purl, project))
  }
  return found
}

const listOf = (value: unknown) =>
  (Array.isArray(value) ? value : []).filter(
    (entry) => entry && typeof entry === 'object',
  ) as Record<string, unknown>[]
const locatorOf = ({ referenceType, referenceLocator }: Record<string, unknown>) =>
  referenceType === 'purl' ? referenceLocator : undefined

const homes: Record<string, string> = {
  maven: 'Maven',
  deb: 'Debian',
  rpm: 'RPM',
  apk: 'Alpine',
  docker: 'Docker',
  oci: 'Docker',
  golang: 'Go',
  generic: 'other places',
}

function fromPurl(purl: string, project?: string): Found {
  const [, type = '', path = ''] = /^pkg:(?:\/\/)?([\w.+-]+)\/([^?#]+)/.exec(purl) ?? []
  const kind = kindOfPurl[type]
  // The @ of a scope is written as %40, so the last @ stands in front of the version.
  const name = decode(path.replace(/(?<=.)@[^@/]*$/, ''))
  if (kind && type !== 'golang') return { kind, name }
  const home = (type === 'golang' ? projectOf(name) : undefined) ?? project
  return home ? { kind: 'github', name: home } : (homes[type] ?? (type || 'other places'))
}

const decode = (text: string) => {
  try {
    return decodeURIComponent(text)
  } catch {
    return text
  }
}

const projectIn = (address: string) =>
  /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?(?:[/#?@]|$)/.exec(address)?.[1]

/** Go names a package by its address. Some of them are only another name for a project on GitHub. */
function projectOf(address: string): string | undefined {
  const [host = '', first = '', second = ''] = address.split('/')
  if (host === 'github.com') return second && `${first}/${second}`
  if (host === 'golang.org' && first === 'x' && second) return `golang/${second}`
  if (host === 'k8s.io' && first) return `kubernetes/${first}`
  if (host === 'sigs.k8s.io' && first) return `kubernetes-sigs/${first}`
  if (address.startsWith('google.golang.org/grpc')) return 'grpc/grpc-go'
  if (address.startsWith('google.golang.org/protobuf')) return 'protocolbuffers/protobuf-go'
  if (host !== 'gopkg.in') return undefined
  // gopkg.in/yaml.v3 is go-yaml/yaml, and gopkg.in/user/project.v1 is user/project.
  const name = (second || first).replace(/\.v\d+$/, '')
  return name ? `${second ? first : `go-${name}`}/${name}` : undefined
}

// Everything here goes through the text line by line, so a file made to take long cannot.
function fromText(text: string): Found[] | undefined {
  const lines = text.split(/\r?\n/)
  const of = (kind: PackageKind, names: string[]) => names.map((name) => ({ kind, name }))
  const all = (pattern: RegExp) => lines.flatMap((line) => pattern.exec(line)?.[1] ?? [])

  if (/<Package(?:Reference|Version)\b|<package id=/.test(text))
    return of(
      'nuget',
      [
        ...text.matchAll(
          /<(?:Package(?:Reference|Version)\s[^>]{0,200}?Include|package id)="([^"]{1,200})"/g,
        ),
      ].map(([, name = '']) => name),
    )
  if (all(/^(module\s+\S)/).length > 0 && all(/^(go\s+\d)/).length > 0)
    return lines.flatMap((line) => {
      const [, address = '', rest = ''] =
        /^\s*(?:require\s+)?([^\s/]+\/\S+)\s+v\d\S*(.*)$/.exec(line) ?? []
      if (!address || /\/\/ indirect/.test(rest)) return []
      const project = projectOf(address)
      return project ? { kind: 'github' as const, name: project } : 'Go'
    })
  const gems = all(/^\s*gem\s+['"]([\w.-]+)['"]/)
  if (gems.length > 0) return of('rubygems', gems)
  const tables = fromToml(lines)
  if (tables.length > 0) return tables
  // Every line of requirements.txt is a name, or a name with a version. Other texts have more words.
  const rows = lines.map((line) => line.replace(/(?:^|\s)#.*$/, '').trim())
  const isAddress = (line: string) => /^\w+\+?\w*:\/\//.test(line)
  const wanted = rows.filter((line) => line && !/^[-./]/.test(line) && !isAddress(line))
  const names = wanted.map(
    (line) => /^([A-Za-z][\w.-]*)\s*(?:\[[^\]]*\]\s*)?(?:$|[<>=!~;@])/.exec(line)?.[1],
  )
  if (!names.every(Boolean)) return undefined
  return [...of('pypi', names as string[]), ...rows.filter(isAddress).map(placeOf)]
}

/** Name and value of a line, the name without quotation marks and without what belongs to it, as in serde.workspace. */
function entryOf(line: string): string[] {
  const at = line.indexOf('=')
  if (at < 1) return []
  const name = line.slice(0, at).trim()
  const key = /^["']/.test(name) ? name.slice(1, -1) : (name.split('.')[0] ?? '')
  return /^[\w.-]+$/.test(key) ? [key, line.slice(at + 1).trim()] : []
}

/** Cargo.toml, pyproject.toml in the styles of its many tools, and Pipfile. */
function fromToml(lines: string[]): Found[] {
  const found: Found[] = []
  let table = ''
  /** A list that goes on over several lines. */
  let list: { items: string[]; isWanted: boolean } | undefined
  const read = (line: string) => {
    if (list?.isWanted) list.items.push(line.replace(/\{[^}]{0,500}\}/g, ''))
    if (!/\]/.test(line.replace(/"[^"]*"|'[^']*'/g, ''))) return
    for (const [, double, single] of (list?.items.join('\n') ?? '').matchAll(
      /"([^"]*)"|'([^']*)'/g,
    )) {
      const name = /^\s*([A-Za-z][\w.-]*)/.exec(double ?? single ?? '')?.[1]
      if (name) found.push({ kind: 'pypi', name })
    }
    list = undefined
  }
  for (const raw of lines) {
    const line = raw.replace(/("[^"]*"|'[^']*')|#.*/g, '$1').trim()
    if (list) {
      read(line)
      continue
    }
    if (line.startsWith('[')) {
      table = line
        .replace(/^\[+/, '')
        .replace(/\]\]?$/, '')
        .trim()
      // One table can also hold all about a single package.
      const single = /^(?!tool\.).*?dependencies\.["']?([\w-]+)["']?$/.exec(table)?.[1]
      if (single) found.push({ kind: 'crates', name: single })
      continue
    }
    const [key = '', value = ''] = entryOf(line)
    if (!key || !value) continue
    const isPython = /^(?:tool\.|(?:dev-)?packages$)/.test(table)
    if (value.startsWith('[')) {
      list = {
        items: [],
        isWanted:
          (table === 'project' && key === 'dependencies') ||
          (table === 'tool.uv' && key === 'dev-dependencies') ||
          /^(?:project\.optional-dependencies|dependency-groups|tool\.(?:pdm|hatch).*dependencies)$/.test(
            table,
          ),
      }
      read(value.slice(1))
      continue
    }
    if (!/dependencies$|^(?:dev-)?packages$/.test(table)) continue
    // Parts of the program itself have no versions that anyone announces.
    if (/\bpath\s*=/.test(value) || (isPython && key === 'python')) continue
    const other = /\bpackage\s*=\s*["']([\w-]+)["']/.exec(value)?.[1]
    found.push({ kind: isPython ? 'pypi' : 'crates', name: other ?? key })
  }
  return found
}

/** The feed that announces new versions of a package. npm has none, so it is the one of the project on GitHub. */
export async function releasesOf({ kind, name }: Package, http: Http): Promise<string | undefined> {
  const source = sources.find(({ id }) => id === kind)
  if (!source) return undefined
  if (kind !== 'npm') return addressAt(source, name)
  const answer = await http(
    `https://registry.npmjs.org/${encodeURIComponent(name).replace(/^%40/, '@')}/latest`,
  )
  const project = answer.ok
    ? /github\.com[/:]([\w.-]+\/[\w.-]+?)(?:\.git)?(?:["/#]|$)/.exec(
        JSON.stringify(JSON.parse(answer.text).repository ?? ''),
      )?.[1]
    : undefined
  return project && `https://github.com/${project}/releases.atom`
}
