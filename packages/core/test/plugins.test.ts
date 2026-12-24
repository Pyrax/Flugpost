import { readFileSync } from 'node:fs'
import { expect, test } from 'vitest'
import { manifestSchema } from '../src/plugins.ts'
import { setup, start } from './setup.ts'

const read = (file: string) =>
  readFileSync(new URL(`../../../apps/web/public/plugins/${file}`, import.meta.url), 'utf8')
const ids = JSON.parse(read('index.json')) as string[]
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
    settings: Object.fromEntries(settings.map((entry) => [entry.id, entry.default])),
    on: (name: string, listen: (payload: object) => unknown) => hooks.set(name, listen),
    call: async (name: string) => commands[name],
    fetch: async (url: string) => {
      const found = Object.entries(answers).find(([start]) => url.startsWith(start))?.[1]
      return { ok: found !== undefined, status: 200, json: () => found }
    },
    show(content: string) {
      said.push(
        content
          .replace(/<style>.*?<\/style>|<[^>]*>/gs, ' ')
          .replace(/\s+/g, ' ')
          .trim(),
      )
      return {}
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

test('settings of a plugin survive an update', async () => {
  const { client } = await setup()
  const install = () =>
    client.call('plugins.install', { source: JSON.stringify(manifestOf('cite')) })
  await install()
  await client.call('plugins.configure', { id: 'cite', values: { style: 'din' } })
  await install()
  expect((await client.call('plugins.list', {}))[0]?.values).toEqual({ style: 'din' })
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
  expect(flaw).toContain('CVE-2021-44228 Attacked now Apache Log4j2: Remote code')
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
    'copy: Ada Lovelace. (2026, December 23). Old flaw is back. The News. https://news.example/flaw',
  )
})
