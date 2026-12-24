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

/**
 * Reads the packages a program is made of, from a list of its parts (CycloneDX or SPDX as JSON) or from the file of a
 * package manager: package.json, composer.json, requirements.txt, pyproject.toml, Cargo.toml, go.mod, Gemfile or a
 * project of .NET. Returns undefined when the file is something else.
 */
export function readPackages(text: string): Package[] | undefined {
  const found = /^\s*\{/.test(text) ? fromJson(text) : fromText(text)
  if (!found?.length) return undefined
  const seen = new Map(found.map((entry) => [`${entry.kind} ${entry.name.toLowerCase()}`, entry]))
  return [...seen.values()].sort((a, b) => a.name.localeCompare(b.name))
}

type Entries = Record<string, unknown> | undefined
const named = (kind: PackageKind, ...groups: Entries[]): Package[] =>
  groups.flatMap((group) => Object.keys(group ?? {}).map((name) => ({ kind, name })))

function fromJson(text: string): Package[] | undefined {
  let data: Record<string, unknown>
  try {
    data = JSON.parse(text)
  } catch {
    return undefined
  }
  const purls: string[] = []
  const collect = (value: unknown) => {
    if (Array.isArray(value)) value.forEach(collect)
    else if (value && typeof value === 'object') {
      const { purl, referenceType, referenceLocator, components, externalRefs } = value as Record<
        string,
        unknown
      >
      if (typeof purl === 'string') purls.push(purl)
      if (referenceType === 'purl') purls.push(String(referenceLocator))
      collect(components)
      collect(externalRefs)
    }
  }
  collect(data.components)
  collect(data.packages)
  if (purls.length > 0) return purls.flatMap(fromPurl)
  if (data.require)
    return named('packagist', data.require as Entries, data['require-dev'] as Entries).filter(
      // The rest is PHP itself and its extensions.
      ({ name }) => name.includes('/'),
    )
  return named(
    'npm',
    data.dependencies as Entries,
    data.devDependencies as Entries,
    data.peerDependencies as Entries,
  )
}

function fromPurl(purl: string): Package[] {
  const [, type = '', path = ''] = /^pkg:(?:\/\/)?(\w+)\/([^?#]+)/.exec(purl) ?? []
  const kind = kindOfPurl[type]
  // The @ of a scope is written as %40, so the last @ stands in front of the version.
  const name = decodeURIComponent(path.replace(/(?<=.)@[^@/]*$/, ''))
  if (!kind) return []
  if (type !== 'golang') return [{ kind, name }]
  const project = projectOf(name)
  return project ? [{ kind, name: project }] : []
}

/** Go names a package by its address, which may go on inside the project. */
const projectOf = (address: string) => /^github\.com\/([\w.-]+\/[\w.-]+)/.exec(address)?.[1]

function fromText(text: string): Package[] | undefined {
  const all = (pattern: RegExp, source = text) =>
    [...source.matchAll(pattern)].map(([, name = '']) => name)
  const of = (kind: PackageKind, names: string[]) => names.map((name) => ({ kind, name }))

  if (/<PackageReference\b/i.test(text))
    return of('nuget', all(/<PackageReference\s[^>]*?Include="([^"]+)"/gi))
  if (/^module\s+\S+/m.test(text) && /^go\s+\d/m.test(text))
    return of(
      'github',
      all(/^\s*(?:require\s+)?(\S+)\s+v\d\S*\s*(?!.*\/\/ indirect).*$/gm).flatMap(
        (address) => projectOf(address) ?? [],
      ),
    )
  if (/^\s*\[(?:workspace\.)?(?:dev-|build-)?dependencies\b/m.test(text)) {
    const parts = text.split(/^(?=\s*\[)/m)
    return parts.flatMap((part) => {
      // Either one table for all of them, or a table for one.
      const [, single] = /^\s*\[[\w.'"()-]*dependencies\.([\w-]+)\]/.exec(part) ?? []
      if (single) return of('crates', [single])
      return /^\s*\[[^\]]*dependencies\]/.test(part)
        ? of('crates', all(/^([\w-]+)\s*(?:\.\w+\s*)?=/gm, part))
        : []
    })
  }
  if (/^\s*gem\s+['"]/m.test(text)) return of('rubygems', all(/^\s*gem\s+['"]([\w.-]+)['"]/gm))
  if (/^\s*\[project\]/m.test(text)) {
    // Other lists, such as keywords, are no packages.
    const lists = text.split(/^(?=\s*\[[\w.-]+\]\s*$)/m).flatMap((part) => {
      const isGroup = /^\s*\[(?:project\.optional-dependencies|dependency-groups)\]/.test(part)
      const list = /^\s*["']?([\w.-]+)["']?\s*=\s*\[((?:[^\]"']|"[^"]*"|'[^']*')*)\]/gm
      return [...part.matchAll(list)]
        .filter(([, name]) => isGroup || name === 'dependencies')
        .map(([, , items = '']) => items)
    })
    return lists.flatMap((items) =>
      [...items.matchAll(/"\s*([A-Za-z][\w.-]*)[^"]*"|'\s*([A-Za-z][\w.-]*)[^']*'/g)].map(
        ([, double, single]) => ({ kind: 'pypi' as const, name: double ?? single ?? '' }),
      ),
    )
  }
  // Every line of requirements.txt is a name, or a name with a version. Other texts have more words.
  const lines = text
    .split('\n')
    .map((line) => line.replace(/(?:^|\s)#.*$/, '').trim())
    .filter((line) => line && !line.startsWith('-') && !/^\w+\+?\w*:\/\//.test(line))
  const names = lines.map(
    (line) => /^([A-Za-z][\w.-]*)\s*(?:\[[^\]]*\])?\s*(?:$|[<>=!~;@])/.exec(line)?.[1],
  )
  return names.every(Boolean) ? of('pypi', names as string[]) : undefined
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
