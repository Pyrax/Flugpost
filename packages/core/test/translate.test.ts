import { expect, test, vi } from 'vitest'
import type { DeviceAi } from '../src/ai/device.ts'
import { fieldIn } from '../src/ai/draft.ts'
import { isForeign } from '../src/ai/language.ts'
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

/** `break`: the connection is lost after these words. `cut`: they are as many as the model may write. */
type Reply = string | { content: string; end: 'break' | 'cut' }

/** An AI that writes its answer in small pieces, as services do. `answers` gets every question. */
function slowAi(reply: (system: string, text: string) => Reply | Promise<Reply>) {
  const asked: { system: string; text: string; before?: string }[] = []
  const fetch: Host['fetch'] = async (url, init) => {
    if (url.endsWith('/models')) return Response.json({ data: [{ id: 'small' }] })
    const { messages, stream } = JSON.parse(String(init?.body))
    const [system, text, before] = messages.map(({ content }: { content: string }) => content)
    asked.push({ system, text, before })
    const answer = await reply(system, text)
    const { content, end } = typeof answer === 'string' ? { content: answer } : answer
    if (!stream) return Response.json({ choices: [{ message: { content } }] })
    const pieces = content.match(/[\s\S]{1,7}/g) ?? []
    const choices = [
      ...pieces.map((piece) => ({ delta: { content: piece } })),
      ...(end === 'cut' ? [{ delta: {}, finish_reason: 'length' }] : []),
    ]
    const lines = choices.map((choice) => `data: ${JSON.stringify({ choices: [choice] })}\n\n`)
    const body = new ReadableStream({
      pull(stream) {
        const line = lines.shift()
        if (line) stream.enqueue(new TextEncoder().encode(line))
        else if (end === 'break') stream.error(new TypeError('terminated'))
        else stream.close()
      },
    })
    return new Response(body, { headers: { 'Content-Type': 'text/event-stream' } })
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

test('says why a translation stopped, and goes on where it broke off', async () => {
  const half = translated.slice(0, translated.indexOf('Für die') + 5)
  let next: () => Reply = () => ({ content: half, end: 'break' })
  let isDown = true
  const ai = slowAi(() => next())
  const fetch: Host['fetch'] = async (url, init) => {
    if (isDown && url.endsWith('/completions')) throw new TypeError('fetch failed')
    return ai.fetch(url, init)
  }
  const { client, read, translate, texts } = await withArticles({ fetch })
  await client.call('settings.update', {
    ai: { language: 'German', articles: true, titles: 'never' },
  })
  await client.call('ai.connect', connect)
  const used = async () => (await client.call('ai.state', {})).used
  await expect(translate('Pool closes')).rejects.toMatchObject({
    message: 'The AI service could not be reached.',
    status: 503,
  })
  expect(await read('Pool closes')).toMatchObject({ title: 'Pool closes' })
  expect(await used()).toBe(0)

  isDown = false
  await expect(translate('Pool closes')).rejects.toMatchObject({ status: 503 })
  const shown = paragraphs.slice(0, 2).join('\n\n')
  expect(texts().at(-1)).toBe(shown)
  expect(await read('Pool closes')).toMatchObject({ translateInto: 'German' })
  // What broke off was written and is paid for.
  expect(await used()).toBeGreaterThan(100)

  // The next answer would say it in other words, but only the rest of it counts.
  const before = texts().length
  next = () => JSON.stringify({ title: 'Bad zu', text: 'Es fehlt an Geld.' })
  const { title, change } = await translate('Pool closes')
  expect(ai.asked.at(-1)?.before).toBe(JSON.stringify({ text: shown }))
  expect(change?.content).toBe(`${shown}\n\nEs fehlt an Geld.`)
  expect(title).toBe('Schwimmbad schließt')
  for (const text of texts().slice(before)) expect(text.startsWith(shown)).toBe(true)
})

test('goes on when a model reaches its longest answer, and never saves half an article', async () => {
  const replies: Reply[] = [
    { content: translated.slice(0, translated.indexOf('Für die') + 5), end: 'cut' },
    // Some begin anew, although they are asked not to.
    translated,
  ]
  const { fetch, asked } = slowAi(() => replies.shift() ?? '')
  const { client, read, translate } = await withArticles({ fetch })
  await client.call('settings.update', {
    ai: { language: 'German', articles: true, titles: 'never' },
  })
  await client.call('ai.connect', connect)
  expect((await translate('Pool closes')).change?.content).toBe(paragraphs.join('\n\n'))
  expect(asked).toHaveLength(2)

  // Without a single finished paragraph, nothing would ever come of it.
  await client.call('settings.update', { ai: { language: 'Dutch' } })
  replies.push({ content: '{"text": "Het zwembad', end: 'cut' })
  await expect(translate('Strecke gesperrt')).rejects.toThrow('no usable answer')
  replies.push('{"text": "Een "zwembad" sluit"}')
  await expect(translate('Strecke gesperrt')).rejects.toThrow('no usable answer')
  expect((await read('Strecke gesperrt')).change).toBeUndefined()
})

test('takes no title that a quotation mark has cut off, and none that stays the same', async () => {
  const replies = [
    `{"title": "Rat nennt Bad „gefährlich" und schließt es", "text": "${paragraphs.join('\\n\\n').replaceAll('"', '')}"}`,
    JSON.stringify({ title: 'Pool closes', text: paragraphs.join('\n\n') }),
  ]
  const { fetch } = slowAi(() => replies.shift() ?? '')
  const { client, read, translate, texts } = await withArticles({ fetch })
  await client.call('settings.update', {
    ai: { language: 'German', articles: true, titles: 'never' },
  })
  await client.call('ai.connect', connect)
  await expect(translate('Pool closes')).rejects.toThrow('no usable answer')
  expect((await read('Pool closes')).change).toBeUndefined()
  expect(texts()).toEqual([])
  const { ai, change } = await translate('Pool closes')
  expect(ai.title).toBe(false)
  expect(change?.content).toBe(paragraphs.join('\n\n'))
})

test('translates the rest below a teaser when someone loads the whole article', async () => {
  const [first = '', ...others] = [
    'The council of the city has said that it will close the old pool in the spring of next year.',
    'Cracks were found in the roof. Engineers said that they had grown, and that it was not safe.',
    'The repair would cost four million pounds, which the council does not have at the moment.',
  ]
  const more = Array.from({ length: 6 }, () => others).flat()
  const { fetch, asked } = slowAi((_, text) =>
    JSON.stringify({ title: 'Bad zu', text: text.includes('Cracks') ? 'Der Rest.' : 'Anfang.' }),
  )
  const page = `<html><body><article>${[first, ...more].map((one) => `<p>${one}</p>`).join('')}</article></body></html>`
  const { client, pages, translate, idOf, texts } = await withArticles({ fetch }, [
    { title: 'Pool', text: `<p>${first}</p>` },
  ])
  await client.call('settings.update', {
    wholeArticles: false,
    ai: { language: 'German', articles: true, titles: 'never' },
  })
  await client.call('ai.connect', connect)
  // It loads nothing by itself.
  expect((await translate('Pool')).change?.content).toBe('Anfang.')
  pages['https://site.example/Pool'] = page
  const id = idOf('Pool')
  const whole = await client.call('articles.loadFull', { id })
  expect(whole).toMatchObject({ full: true, change: { content: 'Anfang.' } })
  const { change } = await client.call('articles.translate', { id, rest: true })
  expect(change?.content).toBe('Anfang.\n\nDer Rest.')
  expect(asked).toHaveLength(2)
  expect(asked[1]?.text).not.toContain('close the old pool')
  for (const text of texts()) expect('Anfang.\n\nDer Rest.'.startsWith(text)).toBe(true)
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

test('a phone shows each part, stops when someone leaves and goes on later', async () => {
  const asked: string[] = []
  let onAsk = async (_: string) => {}
  const deviceAi: DeviceAi = {
    provider: 'gemini-nano',
    look: async () => ({ state: 'ready', isAwake: true }),
    load: async () => {},
    stayAwake: async () => {},
    async ask({ system, text }) {
      asked.push(system.includes('main points') ? 'points' : text)
      await onAsk(text)
      return { text: system.includes('Say this title') ? 'Das Bad' : `Teil ${text.length}.` }
    },
  }
  const { client, translate, texts, read, idOf } = await withArticles({ kind: 'phone', deviceAi }, [
    { title: 'Pool', text: english.repeat(70) },
    { title: 'Other pool', text: english, age: 2 },
  ])
  await client.call('settings.update', { ai: { language: 'German', articles: true } })
  await client.call('ai.useDevice', {})
  onAsk = async (text) => {
    if (asked.length === 3) await client.call('articles.leave', { id: idOf('Pool') })
    if (text === 'Pool') expect((await read('Pool')).title).toBe('Pool')
  }
  await expect(translate('Pool')).rejects.toMatchObject({ status: 409 })
  expect((await translate('Other pool')).change?.content).toBe(`Teil ${english.length - 7}.`)
  expect(await read('Pool')).toMatchObject({ title: 'Das Bad', translateInto: 'German' })
  expect(texts().map((text) => text.split('\n\n').length)).toEqual([1, 2])

  // What someone asks for comes first. The title and what is finished are not asked for again.
  asked.length = 0
  const slow = Promise.withResolvers<void>()
  onAsk = () => (asked.length === 1 ? slow.promise : Promise.resolve())
  const points = client.call('articles.rewrite', { id: idOf('Other pool'), style: 'points' })
  await vi.waitFor(() => expect(asked).toEqual(['points']))
  const work = translate('Pool')
  await new Promise((done) => setTimeout(done, 50))
  expect(asked).toEqual(['points'])
  slow.resolve()
  await points
  const { change } = await work
  expect(asked).toHaveLength(2)
  expect(change?.content?.split('\n\n')).toHaveLength(3)
  expect(change?.content?.startsWith(texts()[0] ?? '?')).toBe(true)
})

test('knows when a text is surely in another language, and says no in doubt', () => {
  const japanese = '新しい鉄道が開通しました。多くの人々が駅に集まりました。'.repeat(20)
  const finnish =
    'Hallitus esitti torstaina uuden talousarvion, jonka mukaan verot laskevat ensi vuonna. Oppositio arvosteli esitystä voimakkaasti ja vaati muutoksia sosiaaliturvaan sekä koulutukseen.'
  const hungarian =
    'Januártól drágul a vasúti közlekedés. A tárca szerint az áremelésre a megnövekedett költségek miatt van szükség, a kormány a jövő héten dönt a részletekről.'
  const slovak =
    'Vláda na stredajšom rokovaní schválila návrh štátneho rozpočtu na budúci rok. Minister povedal, že sa deficit zníži a že viac peňazí pôjde do zdravotníctva.'
  for (const [isIt, text, declared, language] of [
    [true, japanese, null, 'German'],
    [true, japanese, 'ja', 'German'],
    [false, japanese, 'ja', '日本語'],
    [false, japanese, null, 'Japanese'],
    [true, finnish, 'fi', 'English'],
    // It is not in the language of the list, but nobody says in which one it is.
    [false, finnish, null, 'English'],
    [false, finnish, 'en-US', 'suomi'],
    [false, 'Fixed a crash. Added dark mode. Faster start. '.repeat(5), null, 'English'],
    [true, hungarian, 'hu', 'English'],
    [false, slovak, null, 'Slovak'],
    [false, finnish, null, 'Finnish'],
    [true, english, null, 'Finnish'],
    [false, german, null, 'Deutsch'],
    // Feeds declare something wrong now and then.
    [false, german, 'en-US', 'German'],
    [false, german, 'hr', 'German'],
    [false, german, 'de', 'Hochdeutsch'],
    [true, german, 'de', 'Español de México'],
    [false, english, 'en', 'Plain English'],
    [false, german, 'de', 'Klingon'],
    [false, english, 'en-GB', 'English (US)'],
    [false, 'Update dringend empfohlen', null, 'German'],
    [false, 'Regjeringen la fram et nytt forslag, og det er ikke klart.', 'nb-NO', 'Norwegian'],
  ] as const)
    expect([isForeign(text, declared, language), text, language]).toEqual([isIt, text, language])
})

test('reads a text in JSON that is still being written', () => {
  expect(fieldIn('{"title": "Ein \\"Bad\\"", "text": "', 'title')).toEqual({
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
