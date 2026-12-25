import { expect, test } from 'vitest'
import { readPackages } from '../src/feed/packages.ts'
import { rss, setup } from './setup.ts'

const names = (text: string) =>
  readPackages(text)?.packages.map(({ kind, name }) => `${kind} ${name}`)

test('finds packages in the files of many package managers', () => {
  const file = (data: object) => names(JSON.stringify(data))
  expect(
    file({ dependencies: { react: '^19' }, devDependencies: { '@biomejs/biome': '2' } }),
  ).toEqual(['npm @biomejs/biome', 'npm react'])
  expect(
    readPackages(JSON.stringify({ dependencies: { zod: '~4.1.0', ui: 'workspace:*', x: '../x' } })),
  ).toEqual({
    packages: [{ kind: 'npm', name: 'zod' }],
    others: [{ from: 'your own projects', count: 2 }],
  })
  expect(file({ require: { php: '>=8', 'ext-json': '*', 'symfony/console': '^8' } })).toEqual([
    'packagist symfony/console',
  ])
  expect(
    file({
      bomFormat: 'CycloneDX',
      components: [
        {
          purl: 'pkg:npm/%40scope/name@1.0.0?type=module',
          components: [{ purl: 'pkg:pypi/django@6' }],
        },
        { purl: 'pkg:golang/github.com/gin-gonic/gin@v1.10.0#sub' },
        { purl: 'pkg:maven/org.apache/log4j@2' },
      ],
    }),
  ).toEqual(['npm @scope/name', 'pypi django', 'github gin-gonic/gin'])
  expect(
    file({
      spdxVersion: 'SPDX-2.3',
      packages: [
        { externalRefs: [{ referenceType: 'purl', referenceLocator: 'pkg:cargo/serde@1.0' }] },
      ],
    }),
  ).toEqual(['crates serde'])
  expect(
    names('# web\nDjango>=5.0\nrequests[socks]==2.32 ; python_version > "3"\n-r more.txt\n'),
  ).toEqual(['pypi Django', 'pypi requests'])
  expect(
    names(
      '[project]\nname = "x"\ndependencies = [\n  "httpx>=0.28",\n  "rich",\n]\nkeywords = ["web"]\n[dependency-groups]\ndev = ["pytest>=8"]\n',
    ),
  ).toEqual(['pypi httpx', 'pypi pytest', 'pypi rich'])
  expect(
    names(
      '[package]\nname = "x"\n[dependencies]\nserde = "1"\ntokio = { version = "1" }\n[dependencies.rand]\nversion = "0.9"\n',
    ),
  ).toEqual(['crates rand', 'crates serde', 'crates tokio'])
  expect(
    names(
      'module example.com/x\n\ngo 1.24\n\nrequire (\n\tgithub.com/a/b/v2 v2.1.0\n\tgithub.com/c/d v1.0.0 // indirect\n)\n',
    ),
  ).toEqual(['github a/b'])
  expect(names("source 'https://rubygems.org'\ngem 'rails', '~> 8'\n")).toEqual(['rubygems rails'])
  expect(names('<Project><PackageReference Include="Serilog" Version="4" /></Project>')).toEqual([
    'nuget Serilog',
  ])
  expect(
    names(
      'module example.com/x\ngo 1.24\nrequire (\n\tgithub.com/a/b v1.0.0\n\tgithub.com/c/d v1.0.0\n\tgithub.com/e/f v1.0.0\n\tgolang.org/x/net v0.40.0\n\tgopkg.in/yaml.v3 v3.0.1\n)\n',
    ),
  ).toEqual(['github a/b', 'github c/d', 'github e/f', 'github go-yaml/yaml', 'github golang/net'])
  expect(
    names(
      '[tool.poetry]\nname = "x"\n[tool.poetry.dependencies]\npython = "^3.13"\nhttpx = "^0.28"\nlocal = { path = "../local" }\n[tool.poetry.group.dev.dependencies]\npytest = { version = "^8" }\n',
    ),
  ).toEqual(['pypi httpx', 'pypi pytest'])
  expect(
    file({
      dependencies: {
        alias: 'npm:lodash@4',
        '@own/part': 'workspace:*',
        fork: 'github:someone/fork#main',
      },
    }),
  ).toEqual(['npm lodash', 'github someone/fork'])
  expect(names('./local/pkg\nflask==3\n')).toEqual(['pypi flask'])
  expect(names('Dear reader, this is a letter.')).toBeUndefined()
  expect(names('{"title":"x"}')).toBeUndefined()
})

test('says what it leaves out, and is quick with a file made to be slow', () => {
  const parts = [
    { purl: 'pkg:maven/org.example/one@1' },
    {
      purl: 'pkg:maven/org.example/two@1',
      externalReferences: [{ type: 'vcs', url: 'https://github.com/example/two.git' }],
    },
    { purl: 'pkg:deb/debian/curl@8' },
    { purl: 'pkg:npm/100%@1' },
  ]
  expect(readPackages(JSON.stringify({ components: parts }))).toEqual({
    packages: [
      { kind: 'npm', name: '100%' },
      { kind: 'github', name: 'example/two' },
    ],
    others: [
      { from: 'Debian', count: 1 },
      { from: 'Maven', count: 1 },
    ],
  })
  const start = performance.now()
  for (const [sign, count] of [
    ['\n', 400_000],
    ['a = [\n', 60_000],
    ['[', 400_000],
    ['a', 60_000],
  ] as const)
    readPackages(sign.repeat(count))
  readPackages(`{"components":${'['.repeat(4000)}${']'.repeat(4000)}}`)
  expect(performance.now() - start).toBeLessThan(2000)
})

test('follows new versions in a folder of their own', async () => {
  const { client } = await setup({
    'https://registry.npmjs.org/@scope%2Fname/latest': JSON.stringify({
      repository: { url: 'git+https://github.com/scope/repo.git' },
    }),
  })
  const packages = [
    { kind: 'npm', name: '@scope/name' },
    { kind: 'npm', name: 'nowhere' },
    { kind: 'pypi', name: 'django' },
  ] as const
  const follow = () => client.call('packages.follow', { packages: [...packages] })
  expect(await follow()).toEqual({ added: 2, unknown: ['nowhere'] })
  expect(await follow()).toMatchObject({ added: 0 })
  const { feeds, folders } = await client.call('feeds.list', {})
  expect(folders).toMatchObject([{ name: 'Releases' }])
  expect(feeds.map(({ title, url }) => `${title} ${url}`)).toEqual([
    '@scope/name https://github.com/scope/repo/releases.atom',
    'django https://pypi.org/rss/project/django/releases.xml',
  ])
})

test('new versions that others on the server have for long follow the filters of the person', async () => {
  const release = 'https://github.com/scope/repo/releases.atom'
  const { client, engine } = await setup({ [release]: rss('Repo', [{ title: 'v2.0.0-beta' }]) })
  const packages = [{ kind: 'github' as const, name: 'scope/repo' }]
  await client.call('packages.follow', { packages })
  await engine.tick()
  const other = engine.client('ada', 'member')
  await other.call('rules.save', { kind: 'mute', name: 'Beta', spec: { terms: ['beta'] } })
  await other.call('packages.follow', { packages })
  expect((await client.call('articles.list', {})).articles).toHaveLength(1)
  expect((await other.call('articles.list', {})).articles).toHaveLength(0)
})
