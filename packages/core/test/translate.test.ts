import { expect, test, vi } from 'vitest'
import type { DeviceAi } from '../src/ai/device.ts'
import { draftFor, fieldIn, goOn } from '../src/ai/draft.ts'
import { isForeign } from '../src/ai/language.ts'
import { restOf } from '../src/ai/translate.ts'
import type { Context } from '../src/context.ts'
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
  // What someone copies by hand is the version they see. The files that write themselves keep the original text.
  const copy = async (version?: 'ai' | 'original') =>
    (await client.call('markdown.get', { articleId: article.id, version })).content
  expect(await copy('ai')).toMatch(/^# Schwimmbad schließt$[\s\S]*Für die Reparatur fehlt/m)
  expect(await copy('original')).toMatch(/^# Pool closes$[\s\S]*The council of the city/m)
  expect(await copy('original')).not.toContain('ai_model')
  expect(await copy()).toMatch(/^# Schwimmbad schließt$[\s\S]*The council of the city/m)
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

  // Null is no title, and a list has all of the text too.
  replies.push(JSON.stringify({ title: null, text: ['Eins.', 'Zwei.'] }))
  expect(await translate('Strecke gesperrt')).toMatchObject({
    title: 'Strecke gesperrt',
    change: { content: 'Eins.\n\nZwei.' },
  })
})

test('goes on with a version that broke off, and keeps what is finished of it', async () => {
  const replies: Reply[] = [
    { content: '{"text": "Der Pool ist zu.\\n\\nEr hat Risse.\\n\\nEs fehlt an', end: 'break' },
    '{"text": "Es fehlt an Geld."}',
  ]
  const { fetch, asked } = slowAi(() => replies.shift() ?? '')
  const { client, idOf } = await withArticles({ fetch })
  await client.call('ai.connect', connect)
  const wish = { id: idOf('Pool closes'), style: 'shorten' } as const
  await expect(client.call('articles.rewrite', wish)).rejects.toMatchObject({ status: 503 })
  const { change } = await client.call('articles.rewrite', wish)
  expect(change?.content).toBe('Der Pool ist zu.\n\nEr hat Risse.\n\nEs fehlt an Geld.')
  expect(asked.at(-1)?.before).toBe(JSON.stringify({ text: 'Der Pool ist zu.\n\nEr hat Risse.' }))
})

test('a new start of the app still knows the finished parts of a long text', async () => {
  const { engine } = await setup({})
  const context = { ...engine.system, userId: 'me' } as Context
  const { draft, keep, store } = await draftFor(context, 'Write in German.', 'Pool', 'Long text')
  draft.texts.push('Erster Teil.')
  keep()
  await store()
  vi.resetModules()
  const started = await import('../src/ai/draft.ts')
  const open = (text: string) => started.draftFor(context, 'Write in German.', 'Pool', text)
  // An edit makes it another text.
  await (await open('Edited text')).drop()
  expect((await open('Edited text')).draft.texts).toEqual([])
  const again = await open('Long text')
  expect(again.draft.texts).toEqual(['Erster Teil.'])
  await again.drop()
  expect((await open('Long text')).draft.texts).toEqual([])
})

test('leaves out what a model says a second time in other words', () => {
  const before = 'Die Stadt schließt das alte Bad.\n\nIm Dach sind Risse.'
  const anew = 'Die Stadt macht das alte Bad zu.\n\nDas Dach hat Risse.'
  expect(goOn(before, anew)).toBe(before)
  expect(goOn(before, `${anew}\n\nEs fehlt an Geld.`)).toBe(`${before}\n\nEs fehlt an Geld.`)
  expect(goOn(before, 'Es fehlt an Geld.')).toBe(`${before}\n\nEs fehlt an Geld.`)
})

test('goes on with a forecast, in which each day sounds like the one before', () => {
  const week = ['Montag', 'Dienstag', 'Mittwoch', 'Donnerstag', 'Freitag'].map(
    (day, at) =>
      `${day} wird es im Norden sonnig und im Süden kühl, bei höchstens ${11 + at} Grad.`,
  )
  for (const done of [1, 2, 3])
    expect(goOn(week.slice(0, done).join('\n\n'), week.slice(done).join('\n\n'))).toBe(
      week.join('\n\n'),
    )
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
  const missing = { translateInto: 'German', change: { content: 'Anfang.', lacksRest: true } }
  expect(whole).toMatchObject({ full: true, ...missing })

  // It is missing in another language. That one needs no second translation, so the original has the rest.
  await client.call('settings.update', { ai: { language: 'Dutch' } })
  const other = await translate('Pool')
  expect(other.translateInto).toBeUndefined()
  expect(other.change).toMatchObject({ content: 'Anfang.', lacksRest: true })
  await client.call('settings.update', { ai: { language: 'German' } })

  // However often someone asks for it, it comes once.
  await Promise.all([translate('Pool'), translate('Pool')])
  const { change, translateInto } = await translate('Pool')
  expect(change).toMatchObject({ content: 'Anfang.\n\nDer Rest.', lacksRest: false })
  expect(translateInto).toBeUndefined()
  expect(asked).toHaveLength(2)
  expect(asked[1]?.text).not.toContain('close the old pool')
  for (const text of texts()) expect('Anfang.\n\nDer Rest.'.startsWith(text)).toBe(true)
})

test('translates an article again when the website has edited it', async () => {
  const pool = (title: string, more = ''): Item => ({ title, guid: 'pool', text: english + more })
  let count = 0
  let onAsk = async () => {}
  const { fetch, asked } = slowAi(async () => {
    await onAsk()
    count++
    return JSON.stringify({ title: `Titel ${count}`, text: `Text ${count}.` })
  })
  const { client, engine, pages, pass, idOf, read } = await withArticles({ fetch }, [pool('Pool')])
  const id = idOf('Pool')
  const translate = () => client.call('articles.translate', { id })
  const edit = async (item: Item) => {
    pages[feed] = rss('Alpha', [item])
    pass(24 * 60)
    await engine.tick()
  }
  await client.call('settings.update', {
    ai: { language: 'German', articles: true, titles: 'never' },
  })
  await client.call('ai.connect', connect)
  await translate()
  await edit(pool('Pool', '<p>It will be open again in the summer, the mayor has said.</p>'))
  const old = { content: 'Text 1.', isOutdated: true, lacksRest: false }
  expect(await read('Pool')).toMatchObject({ translateInto: 'German', change: old })

  // The lists show its title already, and nobody has edited that one.
  const renewed = await translate()
  expect(renewed).toMatchObject({
    title: 'Titel 1',
    change: { content: 'Text 2.', isOutdated: false },
  })
  expect(renewed.translateInto).toBeUndefined()
  expect(asked[1]?.text).toContain('open again in the summer')
  await translate()
  expect(asked).toHaveLength(2)

  await edit(pool('Pool stays open'))
  expect(await translate()).toMatchObject({ title: 'Titel 3', change: { content: 'Text 3.' } })

  // An edit that comes while the AI writes is not in its text.
  await edit(pool('Pool stays open', '<p>That is what the council has decided.</p>'))
  onAsk = () => edit(pool('Pool stays open', '<p>The council has not decided yet.</p>'))
  const late = { content: 'Text 4.', isOutdated: true }
  expect(await translate()).toMatchObject({ translateInto: 'German', change: late })

  // Only what the option has translated is made anew.
  await client.call('settings.update', { ai: { language: 'Dutch' } })
  expect(await client.call('articles.get', { id })).toMatchObject({ change: late })
  expect((await client.call('articles.get', { id })).translateInto).toBeUndefined()
})

test('knows which paragraph a feed has cut off', () => {
  const [one, two] = [
    'The council has decided that the old pool closes in spring',
    'Nobody knows when it opens again, because the money for the repair is missing.',
  ]
  const read = (teaser: string, content: string) => restOf({ teaser, content, url: null })
  const whole = `<p>${one}, and that is final.</p><p>${two}</p>`
  const end = `${one}, and that is final.\n${two}`
  expect(read(`<p>${one} […]</p>`, whole)).toBe(end)
  const footer = '<p>The post Old pool closes in spring appeared first on City News.</p>'
  expect(read(`<p>${one} […]</p>${footer}`, whole)).toBe(end)
  // A caption between two paragraphs is not the end of the second one.
  const figure =
    '<figure><img src="https://a.example/1.jpg"><figcaption>The old pool in winter</figcaption></figure>'
  expect(
    read(`<p>${one}.</p><p>${two}</p>`, `<p>${one}.</p>${figure}<p>${two}</p><p>${two}</p>`),
  ).toBe(two)
  expect(read(`<p>${one}.</p>`, `<p>${one}.</p><p>Share this</p>`)).toBe('')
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
  const polish =
    'Prezydent podpisał w czwartek nowelizację ustawy o podatku dochodowym. Nowe przepisy wejdą w życie 1 stycznia przyszłego roku. Podwyższają kwotę wolną od podatku oraz wprowadzają ulgę dla rodzin.'
  const danish =
    'Regeringen vil bygge flere boliger i de store byer. Det siger ministeren, efter at priserne er steget i flere år. Kommunerne skal have hjælp til at finde plads til dem.'
  const norwegian =
    'Hytta der brannen startet, ligger i et område der det er mange hytter. Det er ikke meldt om personskader.'
  const catalan =
    "Els Mossos d'Esquadra investiguen les causes de l'incendi que ha cremat un pis del barri de Gràcia. L'incident ha deixat tres ferits lleus. Les flames han afectat l'habitatge i l'escala de l'edifici."
  const filipino =
    'Inaprubahan ng Kongreso ang bagong badyet para sa susunod na taon. Sinabi ng kalihim na mas malaki ang ilalaan sa edukasyon at kalusugan.'
  const recipe =
    'Zutaten: 250 g Linsen, 2 Karotten, 1 Zwiebel. Linsen waschen, Gemüse schneiden, kochen.'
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
    // Many feeds say that they are in English because nobody has changed it.
    [false, polish, 'en-US', 'Polish'],
    [false, recipe.repeat(3), 'en-US', 'German'],
    [true, japanese, 'en-US', 'English'],
    [true, polish, 'pl', 'German'],
    // Close languages are told apart from all others.
    [true, danish, null, 'German'],
    [false, danish, null, 'Danish'],
    [false, norwegian, 'nb-NO', 'Norwegian'],
    [false, norwegian, null, 'Norwegian'],
    [false, catalan, null, 'Catalan'],
    [true, catalan, null, 'English'],
    [false, filipino, 'fil-PH', 'Filipino'],
    [true, filipino, 'fil-PH', 'English'],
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

test('writes only what someone asked for last, and asks once for the same wish', async () => {
  const slow = Promise.withResolvers<void>()
  const { fetch, asked } = slowAi(async (system) => {
    if (!system.includes('main points')) return JSON.stringify({ text: 'Kurz.' })
    await slow.promise
    return JSON.stringify({ text: '- Ein Punkt' })
  })
  const { client, read, idOf } = await withArticles({ fetch })
  await client.call('settings.update', { ai: { titles: 'never' } })
  await client.call('ai.connect', connect)
  const id = idOf('Pool closes')
  const rewrite = async (style: 'points' | 'shorten') =>
    (await client.call('articles.rewrite', { id, style })).change?.content

  const points = [rewrite('points'), rewrite('points')]
  await vi.waitFor(() => expect(asked).toHaveLength(1))
  expect(await rewrite('shorten')).toBe('Kurz.')
  // They do not have to wait for the main points.
  expect(await Promise.all(points)).toEqual(['Kurz.', 'Kurz.'])
  expect(asked).toHaveLength(2)

  const again = rewrite('points')
  await vi.waitFor(() => expect(asked).toHaveLength(3))
  await client.call('articles.stopRewrite', { id })
  expect(await again).toBe('Kurz.')
  slow.resolve()
  await new Promise((done) => setTimeout(done, 20))
  expect((await read('Pool closes')).change?.content).toBe('Kurz.')
  expect(await rewrite('points')).toBe('- Ein Punkt')
})
