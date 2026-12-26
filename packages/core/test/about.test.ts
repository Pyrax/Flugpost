import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { expect, test } from 'vitest'
import { parseRoute, pathOf, views } from '../../app/src/route.ts'
import { palettes, themes } from '../../themes/src/index.ts'
import { guide, inShort, pagesOf } from '../src/ai/about.ts'
import { aboutPlugin } from '../src/commands/extras.ts'
import type { Host } from '../src/index.ts'
import { manifestSchema } from '../src/plugins.ts'
import { fakeAi, rss, setup } from './setup.ts'

const root = join(import.meta.dirname, '../../..')
const read = (path: string) => readFileSync(join(root, path), 'utf8')

const kinds = ['desktop', 'phone', 'server', 'browser', 'demo'] as const
const everywhere = kinds.flatMap((kind) =>
  (['owner', 'member'] as const).map((role) => ({ host: { kind }, role })),
)

/** Every text in the code of the screens, without the invented news of the demo. */
const onScreen = new Set(
  ['apps/web/src', 'packages/app/src']
    .flatMap((folder) =>
      readdirSync(join(root, folder), { recursive: true, encoding: 'utf8' })
        .filter((name) => /\.tsx?$/.test(name) && !/[\\/]demo[\\/]/.test(name))
        .map((name) => read(`${folder}/${name}`)),
    )
    .flatMap((code) => [...code.matchAll(/'((?:[^'\\\n]|\\.)+)'/g)].map(([, text]) => text)),
)

test('names only what is on the screen', () => {
  for (const surroundings of everywhere) {
    const names = [...guide(surroundings).matchAll(/\*\*([^*]+)\*\*/g)].map(([, name]) => name)
    expect(names.length).toBeGreaterThan(30)
    // Did you rename or remove something? Then change its line in src/ai/about.ts too.
    expect(names.filter((name) => !onScreen.has(name))).toEqual([])
    // It goes along with every answer of the assistant. Before you raise this, look for what can be left out.
    expect(guide(surroundings).length).toBeLessThan(15_000)
  }
})

test('names the ways out of a full disk only where they are', () => {
  const says = (kind: Host['kind'], role: 'owner' | 'member', name: string) =>
    guide({ host: { kind }, role }).includes(name)
  for (const kind of ['desktop', 'phone', 'server'] as const)
    expect(says(kind, 'owner', 'Delete old read articles')).toBe(true)
  // Only administrators have the button, and only a device brings back what a damaged file has.
  expect(says('server', 'member', 'Delete old read articles')).toBe(false)
  expect(says('server', 'owner', 'Save what can be read')).toBe(false)
  expect(says('browser', 'owner', 'Save what can be read')).toBe(false)
})

test('knows what an iPhone cannot do', () => {
  const deviceAi = { provider: 'apple-intelligence' } as Host['deviceAi']
  const text = guide({ host: { kind: 'phone', deviceAi }, role: 'owner' })
  expect(text).toContain('iOS decides when Flugpost may look for news')
  expect(text).not.toContain('the Android app')
})

test('knows every page and leads to no other', () => {
  const pages = everywhere.flatMap(pagesOf)
  for (const [path] of pages) expect(pathOf(parseRoute(path))).toBe(`#/${path}`)
  const links = everywhere.flatMap((surroundings) =>
    [...guide(surroundings).matchAll(/\]\(page:([^)]+)\)/g)].map(([, path]) => path),
  )
  expect(links.filter((link) => !pages.some(([path]) => path === link))).toEqual([])

  // Did you add a page or a part of the settings? Then the assistant has to hear of it in src/ai/about.ts.
  const without = ['feed', 'folder', 'chat', 'plugin', 'invite', 'setup']
  expect(new Set(pages.map(([path]) => path.split('/')[0]))).toEqual(
    new Set(views.filter((view) => !without.includes(view))),
  )
  const sections = [
    ...read('apps/web/src/views/settings/index.tsx').matchAll(
      /\['(\w+)', (?:onServer \? '([^']+)' : )?'([^']+)', \w+\]/g,
    ),
  ].flatMap(([, path, onServer, name]) =>
    [onServer, name].filter(Boolean).map((label) => `settings/${path} ${label}`),
  )
  expect(sections.length).toBeGreaterThan(10)
  expect(
    new Set(
      pages
        .filter(([path]) => path.startsWith('settings/'))
        .map(([path, name]) => `${path} ${name}`),
    ),
  ).toEqual(new Set(sections))
})

test('knows the themes and plugins that come with the app', async () => {
  const folder = 'apps/web/public/plugins'
  const about = ({ id, name, about }: { id: string; name: string; about: string }) => ({
    id,
    name,
    about,
  })
  const ids = Object.values(JSON.parse(read(`${folder}/index.json`)) as Record<string, string[]>)
  const extras = {
    themes: themes.map((theme) => ({ ...about(theme), onDemand: theme.onDemand })),
    colors: palettes.map(about),
    plugins: ids
      .flat()
      .map((id) => manifestSchema.parse(JSON.parse(read(`${folder}/${id}.json`))))
      // By its version, the engine knows which of the installed ones are old.
      .map((manifest) => ({ ...aboutPlugin(manifest), version: manifest.version })),
  }
  // Did you add or change one? Then `pnpm test -u` writes this file again, and the assistant knows it.
  await expect(`${JSON.stringify(extras, null, 2)}\n`).toMatchFileSnapshot('../src/extras.json')
})

test('tells every AI about the app, and shows it to nobody', async () => {
  const feed = 'https://alpha.example/feed'
  const { fetch, bodies } = fakeAi(({ tools, messages }) => {
    if (tools) return 'Look under [Settings, AI](page:settings/ai).'
    const [{ content }, question] = messages
    if (content.includes('You answer one question')) return '{"article_0": 0.9}'
    if (content.includes('You prepare news'))
      return JSON.stringify([{ id: 'a0', title: 'Phone lasts a week', summary: 'It does.' }])
    if (content.includes('Rewrite the article')) return '{"title": "Phone", "text": "Short."}'
    return question.content.includes('Articles.') ? 'A phone is out [1].' : 'ready'
  })
  const { client, engine } = await setup(
    { [feed]: rss('Alpha', [{ title: 'You will not believe this phone' }]) },
    { fetch },
  )
  await client.call('feeds.add', { url: feed })
  await client.call('ai.connect', {
    provider: 'custom',
    baseUrl: 'https://ai.example/v1',
    key: 'top-secret',
  })
  const spec = { terms: ['phone'], question: 'Is it about a phone?' }
  await client.call('rules.save', { kind: 'alert', name: 'Phones', spec })
  await client.call('settings.update', { ai: { summaries: true, instructions: 'Be dry.' } })
  await engine.tick()
  const [article] = (await client.call('articles.list', {})).articles
  const id = article?.id ?? ''
  await client.call('articles.rewrite', { id })
  await client.call('summaries.create', {})
  const { chatId } = await client.call('chat.send', { text: 'Where do I connect an AI?' })

  const systems = bodies.map(({ messages }) => messages[0].content as string)
  for (const job of ['You prepare news', 'Rewrite the article', 'You write a news', 'You are the'])
    expect(systems.some((system) => system.includes(job))).toBe(true)
  for (const system of systems) expect(system.split(inShort)).toHaveLength(2)
  // Small jobs run all day, so only the assistant gets the long text.
  const long = guide({ host: { kind: 'server' }, role: 'owner' })
  expect(systems.filter((system) => system.includes(long))).toEqual([
    expect.stringContaining('You are the assistant'),
  ])

  const { change } = await client.call('articles.get', { id })
  expect(change?.prompt).toContain('Be dry.')
  expect(change?.contentPrompt).toContain('Rewrite the article')
  const shown = JSON.stringify([
    change,
    await client.call('summaries.list', {}),
    await client.call('chat.get', { id: chatId }),
    await client.call('settings.get', {}),
    await client.call('data.export', {}),
  ])
  expect(shown).toContain('page:settings/ai')
  for (const text of [inShort, 'About Flugpost']) expect(shown).not.toContain(text)
})
