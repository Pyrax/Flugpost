import { expect, test } from 'vitest'
import type { DeviceAi } from '../src/ai/device.ts'
import { isForeign } from '../src/ai/language.ts'
import { fieldIn } from '../src/ai/rewrite.ts'
import type { EngineEvent, Host } from '../src/index.ts'
import { type Item, rss, setup } from './setup.ts'

const feed = 'https://alpha.example/feed'
const german =
  '<p>Die Bahn sperrt die Strecke zwischen Hamburg und Hannover, weil sie nicht mehr sicher ist.</p>'
const english =
  '<p>The council of the city has said that it will close the old pool, and that it is not clear when it opens.</p>'
const items: Item[] = [
  { title: 'Pool closes', text: english.repeat(3) },
  { title: 'Strecke gesperrt', text: german.repeat(3), age: 2 },
]

/** An AI that writes its answer in small pieces, as services do. `answers` gets every question. */
function slowAi(reply: (system: string, text: string) => string | Promise<string>) {
  const asked: { system: string; text: string }[] = []
  const fetch: Host['fetch'] = async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'small' }] })
    const { messages, stream } = JSON.parse(String(init?.body))
    const [system, text] = messages.map(({ content }: { content: string }) => content)
    asked.push({ system, text })
    const content = await reply(system, text)
    if (!stream) return Response.json({ choices: [{ message: { content } }] })
    const pieces = content.match(/[\s\S]{1,7}/g) ?? []
    const lines = pieces.map(
      (piece) => `data: ${JSON.stringify({ choices: [{ delta: { content: piece } }] })}\n\n`,
    )
    return new Response(`${lines.join('')}data: [DONE]\n\n`, {
      headers: { 'Content-Type': 'text/event-stream' },
    })
  }
  return { fetch, asked }
}

const paragraphs = [
  'Die Stadt schließt ihr altes Schwimmbad. Wann es wieder öffnet, ist offen.',
  'Im Dach wurden Risse gefunden, sagt der Rat. Er nannte sie „gefährlich“.',
  'Für die Reparatur fehlt das Geld, und zwar noch lange.',
]
const translated = JSON.stringify({ title: 'Schwimmbad schließt', text: paragraphs.join('\n\n') })

async function withArticles(host: Partial<Host>, list = items) {
  const world = await setup({ [feed]: rss('Alpha', list) }, host)
  const { client } = world
  await client.call('feeds.add', { url: feed })
  const { articles } = await client.call('articles.list', {})
  const idOf = (title: string) => articles.find((one) => one.title === title)?.id ?? ''
  const read = (title: string) => client.call('articles.get', { id: idOf(title) })
  const translate = (title: string) => client.call('articles.translate', { id: idOf(title) })
  const events: EngineEvent[] = []
  client.subscribe((event) => events.push(event))
  const texts = () => events.flatMap((event) => (event.type === 'translation' ? [event.text] : []))
  return { ...world, idOf, read, translate, texts }
}

const connect = { provider: 'custom', baseUrl: 'https://ai.example/v1' }

test('translates an opened article only when the person wants that and cannot read it', async () => {
  const { fetch, asked } = slowAi(() => translated)
  const { client, read, translate } = await withArticles({ fetch })
  const wanted = async (title: string) => (await read(title)).translateInto
  await client.call('settings.update', { ai: { language: 'German', titles: 'never' } })
  await client.call('ai.connect', connect)
  expect(await wanted('Pool closes')).toBeUndefined()
  expect((await translate('Pool closes')).change).toBeUndefined()

  await client.call('settings.update', { ai: { articles: true } })
  expect(await wanted('Pool closes')).toBe('German')
  expect(await wanted('Strecke gesperrt')).toBeUndefined()

  // The closest choice wins, for whether as well as for the language.
  const [alpha] = (await client.call('feeds.list', {})).feeds
  const choose = (ai: object) =>
    client.call('feeds.update', { id: alpha?.id ?? '', options: { ai } })
  await choose({ articles: false })
  expect(await wanted('Pool closes')).toBeUndefined()
  await choose({ articles: null, language: 'English' })
  expect(await wanted('Pool closes')).toBeUndefined()
  expect(await wanted('Strecke gesperrt')).toBe('English')
  await choose({ language: null })
  const [connection] = (await client.call('ai.state', {})).own.connections
  await client.call('ai.disconnect', { id: connection?.id ?? '' })
  expect(await wanted('Pool closes')).toBeUndefined()
  expect(asked).toHaveLength(0)
})

test('shows a translation paragraph by paragraph, below a title that is there first', async () => {
  let titleThen: string | undefined
  const { fetch, asked } = slowAi(() => translated)
  const world = await withArticles({ fetch })
  const { client, read, translate, texts, pass } = world
  await client.call('settings.update', {
    ai: { language: 'German', articles: true, titles: 'never', instructions: 'Use “du”.' },
  })
  await client.call('ai.connect', connect)
  client.subscribe((event) => {
    if (event.type === 'changed' && event.topics.includes('articles'))
      void read('Pool closes').then(({ title, change }) => {
        if (!change?.content) titleThen ??= title
      })
  })
  pass(5)
  const [article, same] = await Promise.all([translate('Pool closes'), translate('Pool closes')])
  expect(same).toEqual(article)
  expect(asked).toHaveLength(1)
  expect(asked[0]?.system).toContain('Use “du”.')
  expect(titleThen).toBe('Schwimmbad schließt')
  expect(article.title).toBe('Schwimmbad schließt')
  expect(article.change).toMatchObject({
    content: paragraphs.join('\n\n'),
    originalTitle: 'Pool closes',
    model: 'small',
    contentModel: 'small',
  })
  expect(article.change?.prompt).toContain('Write in German.')
  expect(article.translateInto).toBeUndefined()
  // Only whole paragraphs, and nothing that was there changes.
  expect(texts()).toEqual([paragraphs[0], paragraphs.slice(0, 2).join('\n\n')])

  // It is paid for once.
  await translate('Pool closes')
  expect(asked).toHaveLength(1)
})

test('keeps a title that the lists show already, and the choice of the original one', async () => {
  const { fetch } = slowAi((system) =>
    system.includes('You prepare')
      ? JSON.stringify([{ id: 'a0', title: 'Altes Bad macht zu', summary: 'Risse im Dach.' }])
      : translated,
  )
  const { client, engine, read, translate, idOf } = await withArticles({ fetch }, [
    items[0] as Item,
  ])
  await client.call('settings.update', { ai: { language: 'German', articles: true } })
  await client.call('ai.connect', connect)
  await engine.tick()
  expect((await read('Pool closes')).title).toBe('Altes Bad macht zu')
  await client.call('articles.showOriginal', { id: idOf('Pool closes'), original: true })
  const { title, change } = await translate('Pool closes')
  expect(title).toBe('Pool closes')
  expect(change).toMatchObject({ title: 'Altes Bad macht zu', hidden: true })
  expect(change?.content).toBe(paragraphs.join('\n\n'))
})

test('leaves a version alone that the person asked for in the meantime', async () => {
  const slow = Promise.withResolvers<string>()
  const { fetch } = slowAi((system) =>
    system.includes('main points') ? '{"text": "- Das Bad schließt"}' : slow.promise,
  )
  const { client, translate, idOf } = await withArticles({ fetch })
  await client.call('settings.update', {
    ai: { language: 'German', articles: true, titles: 'never' },
  })
  await client.call('ai.connect', connect)
  const work = translate('Pool closes')
  await client.call('articles.rewrite', { id: idOf('Pool closes'), style: 'points' })
  slow.resolve(translated)
  expect((await work).change?.content).toBe('- Das Bad schließt')
})

test('says why a translation stopped, and begins anew when asked again', async () => {
  let isDown = true
  let isCut = false
  const ai = slowAi(() => translated)
  const fetch: Host['fetch'] = async (url, init) => {
    if (isDown && url.endsWith('/completions')) throw new TypeError('fetch failed')
    const { body, headers } = await ai.fetch(url, init)
    if (!isCut) return new Response(body, { headers })
    const whole = await new Response(body).text()
    let isRead = false
    const half = new ReadableStream({
      pull(line) {
        if (isRead) line.error(new TypeError('terminated'))
        else line.enqueue(new TextEncoder().encode(whole.slice(0, whole.length * 0.7)))
        isRead = true
      },
    })
    return new Response(half, { headers })
  }
  const { client, read, translate, texts } = await withArticles({ fetch })
  await client.call('settings.update', {
    ai: { language: 'German', articles: true, titles: 'never' },
  })
  await client.call('ai.connect', connect)
  await expect(translate('Pool closes')).rejects.toThrow('could not be reached')
  expect(await read('Pool closes')).toMatchObject({
    title: 'Pool closes',
    translateInto: 'German',
  })
  isDown = false
  isCut = true
  await expect(translate('Pool closes')).rejects.toThrow('broke off')
  expect(texts()[0]).toBe(paragraphs[0])
  expect(await read('Pool closes')).toMatchObject({ translateInto: 'German' })
  isCut = false
  expect((await translate('Pool closes')).change?.content).toBe(paragraphs.join('\n\n'))
})

test('translates a long article to its end, part by part', async () => {
  let count = 0
  const { fetch, asked } = slowAi(() => {
    count++
    return JSON.stringify({ title: `Titel ${count}`, text: `Teil ${count}.\n\nEnde ${count}.` })
  })
  const long = english.repeat(250)
  const { client, translate, texts } = await withArticles({ fetch }, [
    { title: 'Pool', text: long },
  ])
  await client.call('settings.update', { ai: { language: 'German', articles: true } })
  await client.call('ai.connect', connect)
  const { title, change } = await translate('Pool')
  expect(asked).toHaveLength(3)
  expect(asked.every(({ text }) => text.length < 12_100)).toBe(true)
  expect(title).toBe('Titel 1')
  expect(change?.content).toBe('Teil 1.\n\nEnde 1.\n\nTeil 2.\n\nEnde 2.\n\nTeil 3.\n\nEnde 3.')
  for (const text of texts()) expect(change?.content?.startsWith(text)).toBe(true)
  expect(texts()).toContain('Teil 1.\n\nEnde 1.')
})

test('gives a model less Japanese at once, because its translation is much longer', async () => {
  const { fetch, asked } = slowAi(() => translated)
  const text = '<p>新しい鉄道が開通しました。多くの人々が駅に集まりました。</p>'.repeat(300)
  const { client, translate } = await withArticles({ fetch }, [{ title: '鉄道', text }])
  await client.call('settings.update', { ai: { language: 'German', articles: true } })
  await client.call('ai.connect', connect)
  await translate('鉄道')
  expect(asked.length).toBeGreaterThan(1)
  expect(Math.max(...asked.map(({ text }) => text.length))).toBeLessThan(5000)
})

test('a phone shows each part, stops for the next article and goes on later', async () => {
  const asked: string[] = []
  let onAsk = async (_: string) => {}
  const deviceAi: DeviceAi = {
    provider: 'gemini-nano',
    look: async () => ({ state: 'ready', isAwake: true }),
    load: async () => {},
    stayAwake: async () => {},
    async ask({ system, text }) {
      asked.push(text)
      await onAsk(text)
      return { text: system.includes('Say this title') ? 'Das Bad' : `Teil ${text.length}.` }
    },
  }
  const { client, translate, texts, read } = await withArticles({ kind: 'phone', deviceAi }, [
    { title: 'Pool', text: english.repeat(70) },
    { title: 'Other pool', text: english, age: 2 },
  ])
  await client.call('settings.update', { ai: { language: 'German', articles: true } })
  await client.call('ai.useDevice', {})
  let other: Promise<unknown> | undefined
  onAsk = async (text) => {
    if (asked.length === 3) other = translate('Other pool')
    if (text === 'Pool') expect((await read('Pool')).title).toBe('Pool')
  }
  await expect(translate('Pool')).rejects.toThrow('only answers while Flugpost is open')
  await other
  expect((await read('Other pool')).change?.content).toBe(`Teil ${english.length - 7}.`)
  expect(await read('Pool')).toMatchObject({ title: 'Das Bad', translateInto: 'German' })
  expect(texts().map((text) => text.split('\n\n').length)).toEqual([1, 2])

  // The title and what is finished are not asked for again.
  const before = asked.length
  const { change } = await translate('Pool')
  expect(asked.length - before).toBe(1)
  expect(change?.content?.split('\n\n')).toHaveLength(3)
  expect(change?.content?.startsWith(texts().at(-1) ?? '?')).toBe(true)
})

test('knows when a text is surely in another language, and says no in doubt', () => {
  const japanese = '新しい鉄道が開通しました。多くの人々が駅に集まりました。'.repeat(20)
  const finnish =
    'Hallitus esitti torstaina uuden talousarvion, jonka mukaan verot laskevat ensi vuonna. Oppositio arvosteli esitystä voimakkaasti ja vaati muutoksia sosiaaliturvaan sekä koulutukseen.'
  for (const [isIt, text, declared, language] of [
    [true, japanese, null, 'German'],
    [true, japanese, 'ja', 'German'],
    [false, japanese, 'ja', '日本語'],
    [false, japanese, null, 'Japanese'],
    [true, finnish, null, 'English'],
    [false, finnish, null, 'Finnish'],
    [true, english, null, 'Finnish'],
    [false, german, null, 'Deutsch'],
    // Feeds declare something wrong now and then.
    [false, german, 'en-US', 'German'],
    [false, german, 'hr', 'German'],
    [false, english, 'en-GB', 'English (US)'],
    [false, 'Update dringend empfohlen', null, 'German'],
    [false, 'Regjeringen la fram et nytt forslag, og det er ikke klart.', 'nb-NO', 'Norwegian'],
  ] as const)
    expect([isForeign(text, declared, language), text, language]).toEqual([isIt, text, language])
})

test('reads a text in JSON that is still being written', () => {
  expect(fieldIn('{"title": "Ein \\"Bad\\""', 'title')).toEqual({
    text: 'Ein "Bad"',
    isWhole: true,
  })
  expect(fieldIn('{"title": "A", "text": "Eins\\n\\nZw', 'text')).toEqual({
    text: 'Eins\n\nZw',
    isWhole: false,
  })
  expect(fieldIn('{"text": "Eins\\', 'text')).toEqual({ text: 'Eins', isWhole: false })
  expect(fieldIn('{"text": "Eins\\u00', 'text')).toBeUndefined()
  expect(fieldIn('Eins', 'text')).toBeUndefined()
})
