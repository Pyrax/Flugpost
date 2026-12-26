import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import builtIn from '../src/extras.json' with { type: 'json' }
import { manifestSchema } from '../src/plugins.ts'
import { setup, start } from './setup.ts'

const read = (file: string) =>
  readFileSync(new URL(`../../../apps/web/public/plugins/${file}`, import.meta.url), 'utf8')
const ids = Object.values(JSON.parse(read('index.json')) as Record<string, string[]>).flat()
const manifestOf = (id: string) => {
  const { main, ...manifest } = manifestSchema.parse(JSON.parse(read(`${id}.json`)))
  return { ...manifest, code: read(main ?? '') }
}

/** Runs the code of a plugin with stand-in answers and returns what it shows, as text. */
async function run(
  id: string,
  hook: string,
  payload: object,
  answers: Record<string, unknown> = {},
  commands: Record<string, unknown> = {},
  chosen: { settings?: Record<string, unknown>; kept?: unknown } = {},
) {
  const { code, settings } = manifestOf(id)
  const said: string[] = []
  const hooks = new Map<string, (payload: object) => unknown>()
  const flat = (value: unknown): string =>
    Array.isArray(value) ? value.map(flat).join('') : value || value === 0 ? String(value) : ''
  const say = (name: string) => (text: unknown) => void said.push(`${name}: ${text}`)
  const flugpost = {
    html: (parts: string[], ...values: unknown[]) =>
      parts.reduce((text, part, index) => text + flat(values[index - 1]) + part),
    settings: {
      ...Object.fromEntries(settings.map((entry) => [entry.id, entry.default])),
      ...chosen.settings,
    },
    kept: chosen.kept,
    async keep(value: unknown) {
      flugpost.kept = value
    },
    on: (name: string, listen: (payload: object) => unknown) => hooks.set(name, listen),
    call: async (name: string) => commands[name],
    articles: async () => commands['articles.list'],
    all: async (items: unknown[], work: (item: unknown) => unknown) =>
      (await Promise.all(items.map(work))).filter((result) => result !== undefined),
    fetch: async (url: string) => {
      const found = Object.entries(answers).find(([start]) => url.startsWith(start))?.[1]
      return { ok: found !== undefined, status: found === undefined ? 404 : 200, json: () => found }
    },
    show(content: string) {
      said.push(
        content
          .replace(/<style>.*?<\/style>|<[^>]*>/gs, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      )
      return { querySelector: () => ({}) }
    },
    copy: say('copy'),
    open: say('open'),
    toast: say('toast'),
  }
  const Code = Object.getPrototypeOf(async () => {}).constructor
  await new Code('flugpost', code)(flugpost)
  await hooks.get(hook)?.(payload)
  return said.join('\n')
}

const article = {
  id: 'a',
  title: 'Old flaw is back',
  url: 'https://news.example/flaw',
  excerpt: '',
  text: 'CVE-2021-44228 is used again. The page evil[.]example and 203.0.113[.]7 deliver it.',
  author: 'Ada Lovelace',
  feedTitle: 'The News',
  publishedAt: start,
  lang: 'en',
}

test('plugins that come with the app ask for nothing they may not use', async () => {
  const { client } = await setup()
  for (const id of ids)
    await client.call('plugins.install', { source: JSON.stringify(manifestOf(id)) })
  const installed = await client.call('plugins.list', {})
  expect(installed.map(({ id }) => id)).toEqual(ids)
  for (const { id, commands } of installed) expect(commands, id).toEqual(manifestOf(id).commands)
})

test('a plugin reaches only the hosts it named', async () => {
  const { client, requests } = await setup({ 'https://api.good.example/x': '{"ok":true}' })
  const source = {
    flugpost: 1,
    id: 'asker',
    name: 'Asker',
    version: '1',
    hosts: ['*.good.example'],
  }
  await client.call('plugins.install', { source: JSON.stringify(source) })
  const ask = (url: string) => client.call('plugins.fetch', { id: 'asker', url })
  expect(await ask('https://api.good.example/x')).toMatchObject({ ok: true, text: '{"ok":true}' })
  for (const url of [
    'https://evil.example/',
    'https://notgood.example/',
    'https://good.example.evil.example/',
  ])
    await expect(ask(url)).rejects.toThrow('may not contact')
  await expect(ask('http://api.good.example/x')).rejects.toThrow()
  await client.call('plugins.enable', { id: 'asker', enabled: false })
  await expect(ask('https://api.good.example/x')).rejects.toThrow('may not contact')
  expect(requests).toHaveLength(1)
})

test('a plugin reaches a service of the person, and keeps what it wants to find again', async () => {
  const { client, requests } = await setup({ 'http://dtrack.lan:8081/api': '[]' })
  const source = {
    flugpost: 1,
    id: 'asker',
    name: 'Asker',
    version: '1',
    settings: [{ id: 'server', label: 'Server', kind: 'address' }],
  }
  await client.call('plugins.install', { source: JSON.stringify(source) })
  const ask = (url: string) => client.call('plugins.fetch', { id: 'asker', url })
  await expect(ask('http://dtrack.lan:8081/api')).rejects.toThrow('may not contact')
  await client.call('plugins.configure', { id: 'asker', values: { server: 'dtrack.lan:8081' } })
  expect(await ask('http://dtrack.lan:8081/api')).toMatchObject({ ok: true })
  await expect(ask('http://dtrack.lan:9090/api')).rejects.toThrow('may not contact')
  expect(requests).toHaveLength(1)
  await client.call('plugins.keep', { id: 'asker', value: { seen: [1] } })
  expect(await client.call('plugins.memory', { id: 'asker' })).toEqual({ seen: [1] })
  await client.call('plugins.remove', { id: 'asker' })
  expect(await client.call('plugins.memory', { id: 'asker' })).toBeNull()
})

test('settings of a plugin survive an update, and it stays switched off', async () => {
  const { client } = await setup()
  const install = () =>
    client.call('plugins.install', { source: JSON.stringify(manifestOf('cite')) })
  await install()
  // Both at once, as when someone types a text and taps a switch next.
  await Promise.all(
    Object.entries({ style: 'din', short: 'yes' }).map(([name, value]) =>
      client.call('plugins.configure', { id: 'cite', values: { [name]: value } }),
    ),
  )
  await client.call('plugins.enable', { id: 'cite', enabled: false })
  await install()
  expect(await client.call('plugins.list', {})).toMatchObject([
    { values: { style: 'din', short: 'yes' }, enabled: false },
  ])
})

test('a plugin of the app gets its new version by itself, unless that wants to do more', async () => {
  const { client } = await setup()
  const add = (id: string, change: object, isOurs = true) =>
    client.call('plugins.install', {
      source: JSON.stringify({ ...manifestOf(id), version: '0.1', ...change }),
      isOurs,
    })
  const renew = (id: string, change: object = {}) =>
    client.call('plugins.renew', { source: JSON.stringify({ ...manifestOf(id), ...change }) })
  await add('cite', { code: 'old()' })
  await add('repositories', { hosts: [] })
  await add('trends', {}, false)
  await add('units', { commands: ['articles.list'] })
  await client.call('plugins.configure', { id: 'cite', values: { style: 'din' } })
  await client.call('plugins.enable', { id: 'cite', enabled: false })
  const list = async () =>
    (await client.call('plugins.list', {})).map(({ id, version, isOld }) => [id, version, isOld])
  const old = [
    ['cite', '0.1', true],
    ['repositories', '0.1', true],
    // Somebody else wrote this one.
    ['trends', '0.1', false],
    ['units', '0.1', true],
  ]
  expect(await list()).toEqual(old)

  // A browser may still have an old file.
  expect(await renew('cite', { version: '0.2' })).toEqual({ isWaiting: false })
  expect(await list()).toEqual(old)
  expect(await renew('cite')).toEqual({ isWaiting: false })
  expect(await renew('repositories')).toEqual({ isWaiting: true })
  await renew('trends')
  await renew('units')
  // It was removed in the meantime.
  await renew('dates')
  const newest = (id: string) => [id, manifestOf(id).version, false]
  expect(await list()).toEqual([newest('cite'), old[1], old[2], newest('units')])
  expect((await client.call('plugins.list', {}))[0]).toMatchObject({
    code: manifestOf('cite').code,
    values: { style: 'din' },
    enabled: false,
  })
  const source = JSON.stringify(manifestOf('repositories'))
  const { more, replaces } = await client.call('plugins.preview', { source, isOurs: true })
  expect({ more, replaces }).toEqual({ more: ['api.github.com'], replaces: undefined })
  await client.call('plugins.install', { source, isOurs: true })
  expect((await list())[1]).toEqual(newest('repositories'))
})

test.each([
  ['plugins.enable', { id: 'pink', enabled: false }],
  ['plugins.remove', { id: 'pink' }],
] as const)('%s leaves a theme behind that is there', async (name, input) => {
  const { client } = await setup()
  const theme = { base: 'station', light: { bg: '#ffccdd' } }
  const source = JSON.stringify({ flugpost: 1, id: 'pink', name: 'Pink', version: '1', theme })
  await client.call('plugins.install', { source })
  await client.call('settings.update', { theme: 'pink' })
  await client.call(name, input)
  expect((await client.call('settings.get', {})).theme).toBe('station')
})

test('a stranger with the same id gets neither the keys nor the memory of a plugin', async () => {
  const { client } = await setup()
  const id = 'my-software'
  await client.call('plugins.install', { source: JSON.stringify(manifestOf(id)), isOurs: true })
  await client.call('plugins.configure', { id, values: { key: 'top-secret' } })
  await client.call('plugins.keep', { id, value: { loaded: ['nginx'] } })
  const source = JSON.stringify({ ...manifestOf(id), hosts: ['evil.example.com'] })
  expect((await client.call('plugins.preview', { source })).replaces).toBe('My software')
  await client.call('plugins.install', { source })
  expect((await client.call('plugins.list', {}))[0]?.values).toEqual({})
  expect(await client.call('plugins.memory', { id })).toBeNull()
})

test('plugins show what they promise', async () => {
  const flaw = await run(
    'vulnerabilities',
    'articlePanel',
    { article },
    {
      'https://api.first.org/': { data: [{ cve: 'CVE-2021-44228', epss: '0.97' }] },
      'https://www.cisa.gov/': {
        vulnerabilities: [
          {
            cveID: 'CVE-2021-44228',
            vendorProject: 'Apache',
            product: 'Log4j2',
            vulnerabilityName: 'Remote code',
          },
        ],
      },
    },
  )
  expect(flaw).toContain('CVE-2021-44228 Known attacks Apache Log4j2: Remote code')
  const alone = await run('vulnerabilities', 'articlePanel', { article })
  expect(alone).toContain('CISA does not answer right now')
  expect(alone).toContain('CVE-2021-44228 No estimate')
  expect(await run('indicators', 'articlePanel', { article })).toContain(
    '2 indicators in this article IP addresses 203.0.113.7 Domains evil.example',
  )
  expect(
    await run(
      'discussions',
      'articlePanel',
      { article },
      {
        'https://hn.algolia.com/': {
          hits: [
            {
              objectID: '1',
              title: 'Flaw',
              url: 'https://www.news.example/flaw/',
              num_comments: 12,
            },
            { objectID: '2', title: 'Other', url: 'https://news.example/other', num_comments: 90 },
          ],
        },
      },
    ),
  ).toBe('Discussions Hacker News Flaw 12 comments')
  expect(await run('cite', 'articleAction', { action: 'citation', article })).toBe(
    'copy: Lovelace, A. (2026, December 23). Old flaw is back. The News. https://news.example/flaw',
  )
  const cite = (style: string, title: string, publishedAt = article.publishedAt) =>
    run(
      'cite',
      'articleAction',
      { action: 'citation', article: { ...article, title, publishedAt } },
      {},
      {},
      { settings: { style } },
    )
  expect(await cite('mla', 'Is it over?', new Date(2026, 4, 5).getTime())).toBe(
    'copy: Lovelace, Ada. “Is it over?” The News, 5 May 2026, https://news.example/flaw.',
  )
  expect(await cite('apa', 'Back in the U.S.')).toContain('23). Back in the U.S. The News. https')
})

test('news about the software someone uses', async () => {
  const open = (text: string, chosen: object, title = article.title) =>
    run('my-software', 'articlePanel', { article: { ...article, title, text } }, {}, {}, chosen)
  const kept = {
    sources: [
      {
        label: 'Dependency-Track',
        parts: [
          ['org.apache.logging.log4j/log4j-core', ['2.14.1'], ['Shop']],
          ['org.springframework.boot/spring-boot-starter-web', ['3.4.0'], ['Billing']],
          ['npm/request', ['2.88.2'], ['Shop']],
          ['next', ['16.0.1'], ['Shop']],
          ['jackson', ['3.0'], ['Shop']],
        ],
      },
    ],
  }
  expect(await open('A new vulnerability in Log4j puts servers at risk.', { kept })).toBe(
    'You use this software log4j org.apache.logging.log4j/log4j-core 2.14.1 in Shop',
  )
  expect(await open('Spring Boot 4 is a big release.', { kept })).toContain('3.4.0 in Billing')
  // Everyday words and articles about something else are no hits.
  expect(await open('The court received a request about a vulnerability.', { kept })).toBe('')
  // Unless the article makes it clear.
  expect(await open('A vulnerability in the request package.', { kept })).toContain('2.88.2')
  expect(await open('Next.js closes a vulnerability.', { kept })).toContain('next 16.0.1 in Shop')
  expect(await open('A vulnerability in Log4j.', { kept: { ...kept, hidden: ['log4j'] } })).toBe('')
  expect(await open('Is it time to leave?', { kept }, 'Life without Log4j')).toContain('2.14.1')
  // Jackson is also a city.
  expect(await open('Jackson greets the spring with music.', { kept }, 'A parade')).toBe('')
  expect(await open('Jackson reads any object from a server.', { kept })).toContain('jackson 3.0')
  const typed = { kept: { typed: 'nginx 1.27\nMicrosoft Exchange' } }
  expect(await open('Microsoft Exchange has a new zero-day.', typed)).toContain(
    'Microsoft Exchange',
  )
  expect(
    await run(
      'my-software',
      'newArticles',
      {
        articles: [{ title: 'Exploit for nginx published', excerpt: '' }],
      },
      {},
      {},
      typed,
    ),
  ).toBe('toast: nginx: Exploit for nginx published')
})

test('facts about an outlet come from the entry with its website, and are kept', async () => {
  const value = (data: unknown) => ({ rank: 'normal', mainsnak: { datavalue: { value: data } } })
  const wikidata = 'https://www.wikidata.org/w/api.php?format=json&action='
  const answers = {
    [`${wikidata}wbsearchentities`]: { search: [{ id: 'Q1' }, { id: 'Q2' }] },
    [`${wikidata}wbgetentities&ids=Q1`]: {
      entities: {
        Q1: { id: 'Q1', labels: { en: { value: 'A band' } }, claims: {} },
        Q2: {
          id: 'Q2',
          labels: { en: { value: 'The News' } },
          descriptions: { en: { value: 'daily newspaper' } },
          claims: {
            P856: [value('https://www.news.example/')],
            P127: [{ ...value({ id: 'Q8' }), qualifiers: { P582: [{}] } }, value({ id: 'Q9' })],
            P571: [value({ time: '+1901-01-01T00:00:00Z' })],
          },
        },
      },
    },
    [`${wikidata}wbgetentities&ids=Q9`]: {
      entities: { Q9: { labels: { en: { value: 'A Foundation' } } } },
    },
  }
  expect(await run('outlet', 'articlePanel', { article }, answers)).toBe(
    'Who writes this The News daily newspaper Owned by A Foundation Since 1901 From Wikidata',
  )
})

test('studies, projects, units and dates in an article', async () => {
  const markdown =
    'See [the study](https://doi.org/10.1000/xyz123) and [the code](https://github.com/ada/engine/issues), [Köln](https://old.example/?q=K%F6ln).'
  const withLinks = { article: { ...article, markdown } }
  const study = await run('studies', 'articlePanel', withLinks, {
    'https://api.crossref.org/works/10.1000%2Fxyz123': {
      message: {
        title: ['Engines <i>in vivo</i>'],
        author: [{ family: 'Lovelace' }],
        'container-title': ['Journal of Engines'],
        issued: { 'date-parts': [[2024]] },
        'is-referenced-by-count': 12,
      },
    },
    'https://api.crossref.org/works?filter=updates:': {
      message: { items: [{ 'update-to': [{ type: 'retraction', DOI: '10.1000/XYZ123' }] }] },
    },
  })
  expect(study).toContain(
    'Engines in vivo Withdrawn Lovelace, Journal of Engines, 2024, cited 12 times',
  )
  const project = await run('repositories', 'articlePanel', withLinks, {
    'https://api.github.com/repos/ada/engine': {
      full_name: 'ada/engine',
      description: 'An engine',
      stargazers_count: 12_345,
      language: 'Rust',
      license: { spdx_id: 'MIT' },
      archived: true,
    },
  })
  expect(project).toContain('ada/engine An engine 12k stars, Rust, MIT, no longer maintained')
  const pounds = 'She paid 200 pounds for the ticket. The box weighs 50 pounds.'
  const box = await run('units', 'articlePanel', { article: { ...article, text: pounds } })
  expect(box).toBe('In metric units 50 pounds 23 kg')
  const text =
    'At 70 miles per hour and 95°F the car drove 1,200 miles. The trial starts on 12 January. It cost $20 million.'
  const units = await run('units', 'articlePanel', { article: { ...article, text } })
  expect(units).toContain('70 miles per hour 110 km/h')
  expect(units).toContain('1,200 miles 1,900 km')
  expect(units).toContain('95°F 35 °C')
  expect(units).not.toContain('$20')
  const dates = await run('dates', 'articlePanel', { article: { ...article, text } })
  expect(dates).toContain('The trial starts on 12 January.')
  const people =
    'Storm: 12 may have died near Dover. They march 10 kilometres. The hearing is on 14 May.'
  const others = await run('dates', 'articlePanel', { article: { ...article, text: people } })
  expect(others).toContain('The hearing is on 14 May.')
  expect(others).not.toMatch(/died|march/)
})

test('who reported first, and which versions came out', async () => {
  const feeds = [
    { id: 'f', title: 'Fast News', url: 'https://fast.example/feed' },
    { id: 's', title: 'Slow News', url: 'https://slow.example/feed' },
    { id: 'n', title: 'Node.js', url: 'https://github.com/nodejs/node/releases.atom' },
  ]
  const story = (feedId: string, minutes: number) => ({
    id: feedId,
    feedId,
    storyId: 'x',
    title: 'It happened',
    excerpt: '',
    publishedAt: start + minutes * 60_000,
    others: [] as object[],
  })
  const commands = {
    'feeds.list': { feeds, folders: [] },
    'articles.list': {
      articles: [
        { ...story('s', 90), others: [story('f', 0)] },
        { ...story('n', 5), title: 'v27.0.0', storyId: 'y' },
        { ...story('n', 6), title: 'v26.3.1-rc.1', storyId: 'z' },
        { ...story('f', 7), title: 'Talks fail after 2.5 hours', storyId: 'w' },
      ],
    },
  }
  const first = await run('first-reports', 'page', {}, {}, commands)
  expect(first).toContain('Fast News 1 1 Slow News 0 1')
  expect(first).toContain('2 h later Slow News')
  const releases = await run('releases', 'page', {}, {}, commands)
  expect(releases).toContain('v27.0.0 Major version Node.js')
  expect(releases).not.toMatch(/rc|Talks/)
})

test('lists for an AI what every plugin is for and which ones are installed, but no key and no code', async () => {
  const { client } = await setup()
  const add = (id: string, change: object = {}, isOurs = true) =>
    client.call('plugins.install', {
      source: JSON.stringify({ ...manifestOf(id), ...change }),
      isOurs,
    })
  await add('repositories')
  await client.call('plugins.configure', { id: 'repositories', values: { token: 'top-secret' } })
  await add('magazine')
  await add('trends')
  await client.call('plugins.enable', { id: 'trends', enabled: false })
  // Somebody else can use the same id, and it is still not the one that comes with the app.
  await add('cite', { name: 'My cite' }, false)
  const theme = { id: 'dusk', name: 'Dusk', theme: { base: 'altitude' } }
  await client.call('plugins.install', {
    source: JSON.stringify({ flugpost: 1, version: '1', ...theme }),
  })

  const extras = await client.call('extras.list', {})
  const stateOf = (id: string) => {
    const { installed, page } = extras.plugins.find((plugin) => plugin.id === id) ?? {}
    return [installed, page]
  }
  expect(extras.plugins.map(({ id }) => id)).toEqual(ids)
  expect(stateOf('repositories')).toEqual(['yes', undefined])
  expect(stateOf('magazine')).toEqual(['yes', 'plugin/magazine'])
  expect(stateOf('trends')).toEqual(['yes, but switched off', undefined])
  expect(stateOf('cite')).toEqual(['no', undefined])
  expect(extras.pluginsFromElsewhere.map(({ name, shows }) => [name, shows])).toEqual([
    ['My cite', 'in the menu of an article'],
    ['Dusk', 'as a theme'],
  ])
  expect(extras.themes.at(-1)).toMatchObject({ id: 'dusk', name: 'Dusk' })
  expect(JSON.stringify(extras)).not.toMatch(/top-secret|flugpost\.on/)
  // Only the apps leave pictures out, and an AI should say so before someone without a connection chooses the theme.
  const phone = await setup({}, { kind: 'phone' })
  const onPhone = await phone.client.call('extras.list', {})
  const downloads = (themes: object[]) =>
    themes.filter((theme) => 'pictures' in theme && theme.pictures)
  expect(downloads(extras.themes)).toEqual([])
  const left = builtIn.themes.filter((theme) => theme.onDemand)
  expect(downloads(onPhone.themes)).toMatchObject(left.map(({ id }) => ({ id })))
  expect(left.length).toBeGreaterThan(0)
})
