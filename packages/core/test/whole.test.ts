import { expect, test } from 'vitest'
import { problemOf } from '../src/ai/answer.ts'
import type { Model } from '../src/ai/connections.ts'
import type { DeviceAi } from '../src/ai/device.ts'
import { dividerFor, wantsLess } from '../src/ai/room.ts'
import { UserError } from '../src/context.ts'
import type { Host } from '../src/index.ts'
import { fakeAi, type Item, rss, setup } from './setup.ts'

const feed = 'https://alpha.example/feed'

/** An article in which each sentence has a number, so that one can see which of them an AI has read. */
const numbered = (characters: number) => {
  const sentences = Math.ceil(characters / 50)
  const paragraphs = Array.from({ length: Math.ceil(sentences / 8) }, (_, at) =>
    Array.from(
      { length: 8 },
      (_, index) => `Sentence ${100_000 + at * 8 + index} is about the port and the sea.`,
    ),
  )
  return paragraphs.map((lines) => `<p>${lines.join(' ')}</p>`).join('')
}
const numbersIn = (text: string) =>
  (text.match(/Sentence \d{6}/g) ?? []).map((one) => +one.slice(9))
/** All numbers from the first to the last, each one once. */
const isWhole = (numbers: number[], characters: number) =>
  numbers.length === Math.ceil(Math.ceil(characters / 50) / 8) * 8 &&
  numbers.every((number, index) => number === 100_000 + index)

async function withArticles(items: Item[], host: Partial<Host>, provider: object = service) {
  const world = await setup({ [feed]: rss('Alpha', items) }, host)
  const { client } = world
  await client.call('feeds.add', { url: feed })
  await client.call('settings.update', { ai: { titles: 'never' }, digests: { daily: false } })
  if (!host.deviceAi) await client.call('ai.connect', provider as never)
  const { articles } = await client.call('articles.list', {})
  const idOf = (title: string) => articles.find((one) => one.title === title)?.id ?? ''
  return { ...world, idOf }
}
const service = { provider: 'custom', baseUrl: 'https://ai.example/v1', key: 'k' }
const ollama = { provider: 'ollama', baseUrl: 'http://192.168.1.20:11434' }
const lmStudio = { provider: 'lm-studio', baseUrl: 'http://192.168.1.20:1234/v1' }

const read = (id: string, from?: number) => [
  { name: 'run', input: { command: 'articles.get', input: from ? { id, from } : { id } } },
]
/** Reads on for as long as the end of a text says so. */
const onward = (text: string) => /\(It goes on: .* from: (\d+)\./.exec(text)?.[1]

test('the assistant reads an article of any length to its end', async () => {
  const { fetch, bodies } = fakeAi(({ messages, tools }) => {
    if (!tools) return 'ready'
    const last = messages.at(-1)
    if (last.role === 'user') return idOf(last.content) ? read(idOf(last.content)) : 'Noted.'
    const next = onward(last.content)
    return next ? read(JSON.parse(last.content).id, Number(next)) : 'All read.'
  })
  const { client, idOf } = await withArticles(
    [
      { title: 'Report', text: numbered(300_000) },
      { title: 'Essay', text: numbered(50_000) },
      { title: 'News', text: numbered(5000) },
    ],
    { fetch },
  )
  const { chatId } = await client.call('chat.send', { text: 'I only care about fish.' })
  const partsOf = async (text: string, chatId?: string) => {
    const before = bodies.length + 1
    await client.call('chat.send', { text, chatId })
    return bodies
      .slice(before)
      .map(({ messages }) => JSON.parse(messages.at(-1).content).text as string)
  }
  const parts = await partsOf('Report', chatId)
  expect(parts.length).toBe(5)
  // When it answers, it still has all of them, and what was said before.
  const { messages } = bodies.at(-1)
  expect(messages[1].content).toBe('I only care about fish.')
  expect(
    isWhole(
      messages.flatMap(({ content }: any) => numbersIn(content ?? '')),
      300_000,
    ),
  ).toBe(true)
  expect(isWhole(parts.flatMap(numbersIn), 300_000)).toBe(true)
  // A part ends with a whole sentence, and the last one says that it is the last.
  const ends = parts.map((text) => text.slice(text.lastIndexOf('Sentence')))
  expect(ends[0]).toMatch(
    /the sea\.\n\n\(It goes on: up to here, this is 2\d % of its 28\d{4} char/,
  )
  expect(ends.at(-1)).toMatch(/the sea\.\n\n\(This is the end of it\.\)$/)
  // Most articles come at once and as they are.
  for (const [title, characters] of [
    ['Essay', 50_000],
    ['News', 5000],
  ] as const) {
    const [all = '', ...others] = await partsOf(title)
    expect(others).toEqual([])
    expect(isWhole(numbersIn(all), characters)).toBe(true)
    expect(all.slice(-20)).toMatch(/the sea\.$/)
  }
})

test('the assistant knows the whole article that the person has open, and how to read on in a very long one', async () => {
  const { fetch, bodies } = fakeAi(() => 'Fine.')
  const { client, idOf } = await withArticles(
    [
      { title: 'Report', text: numbered(100_000) },
      { title: 'Essay', text: numbered(50_000) },
    ],
    { fetch },
  )
  const open = async (title: string) => {
    await client.call('chat.send', { text: 'What does it say?', articleId: idOf(title) })
    return bodies.at(-1).messages[0].content as string
  }
  expect(isWhole(numbersIn(await open('Essay')), 50_000)).toBe(true)
  const system = await open('Report')
  expect(system.includes(idOf('Report'))).toBe(true)
  expect(Number(onward(system))).toBeGreaterThan(55_000)
  expect(system.includes('articles.get {id, from?}')).toBe(true)
})

test('a chat has room for three long articles, and loses what it looked up first', async () => {
  const { fetch, bodies } = fakeAi(({ messages, tools }) => {
    if (!tools) return 'ready'
    const last = messages.at(-1)
    return last.role === 'user' && idOf(last.content) ? read(idOf(last.content)) : 'I read it.'
  })
  const titles = ['One', 'Two', 'Three', 'Four', 'Five']
  const text = numbered(58_000)
  const { client, idOf } = await withArticles(
    titles.map((title) => ({ title, text })),
    { fetch },
  )
  let chatId: string | undefined
  const known = async (text: string) => {
    chatId = (await client.call('chat.send', { chatId, text })).chatId
    const { messages } = bodies.at(-1)
    const results = messages.filter(({ role }: { role: string }) => role === 'tool')
    return results.map(({ content }: { content: string }) => numbersIn(content).length > 1000)
  }
  expect(await known('One')).toEqual([true])
  expect(await known('Two')).toEqual([true, true])
  expect(await known('Three')).toEqual([true, true, true])
  expect(await known('Four')).toEqual([false, true, true, true])
  expect(await known('Five')).toEqual([false, false, true, true, true])
  // All that was said is still there, and the assistant knows how to look again.
  expect(await known('Thanks')).toEqual([false, false, true, true, true])
  const said = bodies.at(-1).messages.map(({ content }: { content: string }) => content)
  for (const title of titles) expect(said).toContain(title)
  expect(said.filter((text: string) => text?.includes('Run the command again'))).toHaveLength(2)
})

test('Ollama reads a long article in smaller parts, for which it needs less memory', async () => {
  const windows: number[] = []
  const { fetch, bodies } = fakeAi(({ messages, tools, options }) => {
    windows.push(options.num_ctx)
    const last = messages.at(-1)
    if (!tools) return { message: { content: 'ready' } }
    const next = last.role === 'user' ? 0 : Number(onward(last.content) ?? -1)
    if (next < 0) return { message: { content: 'All read.' } }
    const [{ name, input }] = read(idOf('Report'), next) as [{ name: string; input: object }]
    return { message: { tool_calls: [{ function: { name, arguments: input } }] } }
  })
  const list = { models: [{ name: 'gemma4', capabilities: ['completion', 'tools'] }] }
  const { client, idOf } = await withArticles(
    [{ title: 'Report', text: numbered(100_000) }],
    { fetch: async (url, init) => (init?.method ? fetch(url, init) : Response.json(list)) },
    ollama,
  )
  await client.call('chat.send', { text: 'What does all of it say?' })
  const parts = bodies.slice(1).map(({ messages }) => numbersIn(messages.at(-1).content))
  expect(parts).toHaveLength(7)
  expect(isWhole(parts.flat(), 100_000)).toBe(true)
  expect(Math.max(...windows)).toBe(65_536)
})

test('the assistant gets what the feed left out, and hears when that could not be loaded', async () => {
  const { fetch, bodies } = fakeAi(({ messages, tools }) => {
    if (!tools) return 'ready'
    const last = messages.at(-1)
    return last.role === 'user' ? read(idOf(last.content)) : 'I read it.'
  })
  const { client, pages, idOf } = await withArticles(
    [
      { title: 'Harbour', text: numbered(400) },
      { title: 'Closed', text: numbered(400) },
    ],
    { fetch },
  )
  pages['https://site.example/Harbour'] = `<html><head><title>Harbour</title></head><body>
    <article><h1>Harbour</h1>${numbered(8000)}</article></body></html>`
  const heard = async (text: string) => {
    await client.call('chat.send', { text })
    return JSON.parse(bodies.at(-1).messages.at(-1).content)
  }
  const { text, note } = await heard('Harbour')
  expect(isWhole(numbersIn(text), 8000)).toBe(true)
  expect(note).toBeUndefined()
  expect(await heard('Closed')).toMatchObject({
    text: expect.stringContaining('Sentence 100007'),
    note: 'This is what the feed sent. The rest could not be loaded.',
  })
})

test('the assistant reads all of the versions of an article, and of what AI made of it', async () => {
  let run: [command: string, input: object] = ['', {}]
  const { fetch, bodies } = fakeAi(({ messages, tools }) => {
    if (!tools) return messages[0].content.includes('article') ? made : 'ready'
    const [command, input] = run
    return messages.at(-1).role === 'user' ? [{ name: 'run', input: { command, input } }] : 'Read.'
  })
  const old = numbered(80_000)
  const news = { title: 'News', text: numbered(5000) }
  const { client, pages, pass, idOf } = await withArticles([{ title: 'Report', text: old }, news], {
    fetch,
  })
  const id = idOf('Report')
  const heard = async (command: string, input: object) => {
    run = [command, input]
    const { chatId } = await client.call('chat.send', { text: 'Go on' })
    const { pending = [] } = (await client.call('chat.get', { id: chatId })).messages.at(-1) ?? {}
    if (pending.length > 0)
      await client.call('chat.confirm', { chatId, callIds: pending.map(({ callId }) => callId) })
    return JSON.parse(bodies.at(-1).messages.at(-1).content)
  }

  const text = old.replace(/<p>Sentence 101400/, '<p>In the end, nobody came. Sentence 101400')
  pages[feed] = rss('Alpha', [{ title: 'Report', text }, news])
  pass(600)
  await client.call('feeds.refresh', {})
  const first = await heard('articles.versions', { id })
  expect(first.count).toBe(2)
  const from = Number(/from: (\d+),/.exec(first.cut)?.[1])
  const second = await heard('articles.versions', { id, from })
  expect(second.cut).toBeUndefined()
  for (const at of [0, 1]) {
    const all = first.versions[at].text + second.versions[at].text
    expect(isWhole(numbersIn(all), 80_000)).toBe(true)
    expect(all.includes('nobody came')).toBe(at === 0)
  }

  const made = JSON.stringify({
    text: numbered(70_000)
      .replace(/<\/?p>/g, '\n\n')
      .trim(),
  })
  const { version } = await heard('articles.rewrite', { id: idOf('News') })
  expect(numbersIn(version).length).toBeGreaterThan(1000)
  expect(version.slice(-100)).toContain('markdown.get with the version "ai"')
  const wish = { articleId: idOf('News'), version: 'ai' }
  const { content } = await heard('markdown.get', wish)
  const rest = await heard('markdown.get', { ...wish, from: Number(onward(content)) })
  expect(isWhole(numbersIn(content + rest.content), 70_000)).toBe(true)
})

const styles = ['shorten', 'simplify', 'points'] as const

test('a version is made of all of an article, goes on after a failure and pays for nothing twice', async () => {
  /** So many questions get an answer before the connection breaks. */
  let left = Number.POSITIVE_INFINITY
  const { fetch, bodies } = fakeAi(({ messages: [{ content: system }, { content }] }) => {
    if (!/article/.test(system)) return 'ready'
    // Every third sentence makes a text of a third.
    const all = numbersIn(content).map((one) => `Sentence ${one} is about the port and the sea.`)
    const every = system.includes('main points') ? 1000 : system.includes('a third') ? 3 : 1
    const kept = all.filter((_, index) => index % every === 0)
    return JSON.stringify({ text: every === 1000 ? `- ${kept.join('\n- ')}` : kept.join(' ') })
  })
  const { client, idOf } = await withArticles([{ title: 'Report', text: numbered(300_000) }], {
    fetch: async (url, init) => {
      if (left-- === 0) throw new TypeError('fetch failed')
      return fetch(url, init)
    },
  })
  const id = idOf('Report')
  const length = (await client.call('articles.get', { id })).content.replace(/<[^>]+>/g, '').length
  for (const style of styles) {
    bodies.length = 0
    left = 3
    const rewrite = () => client.call('articles.rewrite', { id, style })
    await expect(rewrite()).rejects.toThrow('could not be reached')
    expect(bodies).toHaveLength(3)
    const text = (await rewrite()).change?.content ?? ''
    const asked = bodies.map(({ messages }) => numbersIn(messages[1].content))
    if (style === 'points') {
      // The points of the parts become one list, which is as short as that of any article.
      const last = asked.pop()
      expect(last?.length).toBeGreaterThan(7)
      expect(bodies.at(-1).messages[0].content).toContain('main points of all parts')
      expect(text.split('\n').length).toBeLessThanOrEqual(7)
    } else {
      expect(numbersIn(text).length).toBe(
        asked.flatMap((part) => part.filter((_, index) => style === 'simplify' || index % 3 === 0))
          .length,
      )
      expect(Math.round((length / text.length) * 10) / 10).toBe(style === 'shorten' ? 3 : 1)
    }
    expect(isWhole(asked.flat(), 300_000)).toBe(true)
    // Each answer has to fit into what a model writes at once.
    const parts = { shorten: 9, simplify: 28, points: 6 }[style]
    expect(asked).toHaveLength(parts)
    expect(bodies.every(({ messages }) => messages.length === 2)).toBe(true)
  }
})

test('an article of a usual length still takes one question', async () => {
  const { fetch, bodies } = fakeAi(() => JSON.stringify({ text: 'Other text.' }))
  const { client, idOf } = await withArticles([{ title: 'News', text: numbered(5000) }], { fetch })
  for (const style of styles) {
    bodies.length = 0
    await client.call('articles.rewrite', { id: idOf('News'), style })
    expect(bodies).toHaveLength(1)
    const [{ content: system }, { content }] = bodies[0].messages
    expect(isWhole(numbersIn(content), 5000)).toBe(true)
    expect(system).not.toContain('part')
  }
})

test('another model takes no parts over that do not fit', async () => {
  let left = Number.POSITIVE_INFINITY
  const { fetch, bodies } = fakeAi(({ model, messages }) => {
    const text = JSON.stringify({ text: `${numbersIn(messages.at(-1).content).length} sentences.` })
    return model === 'gemma4' ? { message: { content: text } } : text
  })
  const list = { models: [{ name: 'gemma4', capabilities: ['completion'] }] }
  const { client, idOf } = await withArticles([{ title: 'Report', text: numbered(100_000) }], {
    fetch: async (url, init) => {
      if (url.endsWith('/api/tags')) return Response.json(list)
      if (left-- === 0) throw new TypeError('fetch failed')
      return fetch(url, init)
    },
  })
  const rewrite = () => client.call('articles.rewrite', { id: idOf('Report'), style: 'shorten' })
  left = 2
  await expect(rewrite()).rejects.toThrow('could not be reached')
  const { id } = await client.call('ai.connect', ollama as never)
  await client.call('ai.assign', { role: 'texts', connection: id, model: 'gemma4' })
  bodies.length = 0
  await rewrite()
  expect(
    isWhole(
      bodies.flatMap(({ messages }) => numbersIn(messages[1].content)),
      100_000,
    ),
  ).toBe(true)
  // With parts of this size, its usual window is enough.
  expect(bodies.length).toBeGreaterThan(3)
  for (const { options } of bodies) expect(options.num_ctx).toBe(16_384)
})

test('a phone finds the main points of a long article, and goes on after a break', async () => {
  const asked: { system: string; text: string }[] = []
  let isTired = false
  const deviceAi: DeviceAi = {
    provider: 'gemini-nano',
    look: async () => ({ state: 'ready', isAwake: true }),
    load: async () => {},
    stayAwake: async () => {},
    async ask({ system, text }) {
      if (isTired) return { problem: 'busy' }
      asked.push({ system, text })
      isTired = asked.length === 12
      const most = Number(/at most (\d)/.exec(system)?.[1] ?? 7)
      const points = numbersIn(text).slice(0, most)
      return { text: points.map((one) => `- Sentence ${one} says what matters most.`).join('\n') }
    },
  }
  const { client, idOf } = await withArticles(
    [
      { title: 'Essay', text: numbered(60_000) },
      { title: 'Book', text: numbered(200_000) },
    ],
    { kind: 'phone', deviceAi },
  )
  await client.call('ai.useDevice', {})
  const rewrite = (title: string, style: (typeof styles)[number]) =>
    client.call('articles.rewrite', { id: idOf(title), style })
  await expect(rewrite('Essay', 'points')).rejects.toThrow('needs a break')
  isTired = false
  const text = (await rewrite('Essay', 'points')).change?.content ?? ''
  expect(text.split('\n')).toHaveLength(7)
  const parts = asked.filter(({ system }) => !system.includes('of all parts'))
  expect(
    isWhole(
      parts.flatMap(({ text }) => numbersIn(text)),
      60_000,
    ),
  ).toBe(true)
  expect(asked.length - parts.length).toBe(1)
  expect(asked.every(({ text }) => text.length <= 3000)).toBe(true)
  // What would keep the phone busy for hours is refused, and never shortened without a word.
  for (const style of styles)
    await expect(rewrite('Book', style)).rejects.toThrow('too long for the AI of this phone')
  await expect(rewrite('Essay', 'simplify')).rejects.toThrow('too long for the AI of this phone')
})

test('a few lines above a very long paragraph are no part of their own', async () => {
  const { fetch, bodies } = fakeAi(({ messages, tools }) =>
    !tools
      ? '{"text": "It is about a port."}'
      : messages.at(-1).role === 'user'
        ? read(idOf('Talk'))
        : 'Read.',
  )
  // What was said in a podcast often has no paragraphs.
  const text = `<p>By Ada Example.</p><p>${numbered(100_000).replace(/<\/p><p>/g, ' ')}`
  const { client, idOf } = await withArticles([{ title: 'Talk', text }], { fetch })
  await client.call('chat.send', { text: 'What is it about?' })
  const first = JSON.parse(bodies.at(-1).messages.at(-1).content).text
  expect(first.startsWith('By Ada Example.')).toBe(true)
  expect(numbersIn(first).length).toBeGreaterThan(1000)
  for (const style of styles) {
    bodies.length = 0
    await client.call('articles.rewrite', { id: idOf('Talk'), style })
    const parts = bodies.map(({ messages }) => messages[1].content as string)
    expect(parts[0]).toContain('By Ada Example.')
    expect(
      Math.min(
        ...parts
          .slice(0, style === 'points' ? -1 : undefined)
          .map((part) => numbersIn(part).length),
      ),
    ).toBeGreaterThan(100)
    expect(isWhole(parts.flatMap(numbersIn), 100_000)).toBe(true)
  }
})

test('never breaks a text off in the middle of an emoji', async () => {
  const { fetch, bodies } = fakeAi(({ messages, tools }) =>
    !tools ? '{"text": "Waves."}' : messages.at(-1).role === 'user' ? read(idOf('Waves')) : 'Read.',
  )
  const text = `<p>a${'🌊'.repeat(40_000)}</p>`
  const { client, idOf } = await withArticles([{ title: 'Waves', text }], { fetch })
  await client.call('chat.send', { text: 'What is it about?' })
  await client.call('articles.rewrite', { id: idOf('Waves'), style: 'shorten' })
  const sent = bodies.flatMap(({ messages }) => messages.map(({ content }: any) => content ?? ''))
  // What a tool says is JSON.
  const texts = sent.map((one: string) => (one.startsWith('{') ? JSON.parse(one).text : one))
  expect(texts.filter((one: string) => one?.includes('🌊'))).toHaveLength(4)
  expect(texts.every((one?: string) => one === undefined || one.isWellFormed())).toBe(true)
})

test('knows what a service says when a text is too long for its model', () => {
  const target = (model: string, id = 'mine') =>
    ({ model, provider: { privacy: 'cloud' }, connection: { id } }) as Model
  const refuses = (words: string, model: string) =>
    wantsLess(
      target(model),
      new UserError(`The AI service refused the request: ${words}`),
      1000,
      (divider) => 1000 / divider,
    )
  for (const words of [
    "This model's maximum context length is 128000 tokens. However, you requested 140000 tokens",
    'Your input exceeds the context window of this model.',
    'prompt is too long: 208310 tokens > 200000 maximum',
    'The input token count (1200000) exceeds the maximum number of tokens allowed (1048576).',
    'Prompt contains 140000 tokens, too large for model with 131072 maximum context length',
    'AiError: Request is too large',
    'The number of tokens to keep from the initial prompt is greater than the context length.',
    'Your request exceeded model token limit: 262144',
    'Request too large for model `small` on tokens per minute (TPM): Limit 12000',
    problemOf(429, 'Request too large for gpt-4o on tokens per min (TPM): Limit 30000').message,
  ])
    expect([words, refuses(words, words)]).toEqual([words, true])
  for (const words of ['The maximum number of requests is reached.', 'Unknown field: context'])
    expect([words, refuses(words, words)]).toEqual([words, false])
  // It gets less three times, and then the problem is another one.
  const again = [1, 2, 3, 4].map(() => refuses('prompt is too long', 'one'))
  expect(again).toEqual([true, true, true, false])
  // With the account of someone else, the same model may have more room.
  expect(dividerFor(target('one'))).toBe(8)
  expect(dividerFor(target('one', 'other'))).toBe(1)
})

test('does not ask the same again when a model refuses it as too long', async () => {
  let count = -1
  const { fetch } = fakeAi(() => {
    // An end, in case it would go on forever.
    if (count < 0 || ++count > 20) return 'ready'
    return { error: { message: 'The context length is too small for this request.' } }
  })
  for (const provider of [service, lmStudio]) {
    count = -1
    const news = { title: 'News', text: numbered(5000) }
    const { client, idOf } = await withArticles([news], { fetch }, provider)
    const refused = async (work: () => Promise<unknown>) => {
      count = 0
      await expect(work()).rejects.toThrow('context length is too small')
      return count
    }
    for (const style of [...styles, 'translate'] as const) {
      const wish = { id: idOf('News'), style, language: 'German' }
      expect(await refused(() => client.call('articles.rewrite', wish))).toBe(1)
    }
    expect(await refused(() => client.call('chat.send', { text: 'Hello' }))).toBe(1)
  }
})

test('shows nothing twice when a model runs out of room in the middle of its answer', async () => {
  const line = (part: object) => `data: ${JSON.stringify(part)}\n\n`
  const { fetch } = fakeAi(() => 'ready')
  const half = [
    line({ choices: [{ delta: { content: 'The port is closed. ' } }] }),
    line({ error: { message: 'Reached context length of 4096 tokens.' } }),
  ]
  const headers = { 'Content-Type': 'text/event-stream' }
  const { client, idOf } = await withArticles([{ title: 'Report', text: numbered(50_000) }], {
    fetch: async (url, init) =>
      `${init?.body}`.includes('"tools"')
        ? new Response(half.join(''), { headers })
        : fetch(url, init),
  })
  let shown = ''
  client.subscribe((event) => {
    if (event.type === 'chat') shown += event.text
  })
  const question = { text: 'What does it say?', articleId: idOf('Report') }
  await expect(client.call('chat.send', question)).rejects.toThrow('Reached context length')
  expect(shown).toBe('The port is closed. ')
})

test('whoever stops the assistant also stops what it rewrites', async () => {
  let isWriting = () => {}
  const writes = new Promise<void>((done) => {
    isWriting = done
  })
  let parts = 0
  const { fetch } = fakeAi(({ messages, tools }) => {
    if (!tools) return JSON.stringify({ text: 'Short.' })
    const input = { command: 'articles.rewrite', input: { id: idOf('Report'), style: 'simplify' } }
    return messages.length === 2 ? [{ name: 'run', input }] : 'Done.'
  })
  const { client, idOf } = await withArticles([{ title: 'Report', text: numbered(300_000) }], {
    fetch: async (url, init) => {
      if (!`${init?.body}`.includes('one part of the article') || ++parts < 3)
        return fetch(url, init)
      isWriting()
      return new Promise(() => {})
    },
  })
  const { chatId } = await client.call('chat.send', { text: 'Rewrite the report' })
  const last = async () => (await client.call('chat.get', { id: chatId })).messages.at(-1)
  const callIds = (await last())?.pending?.map(({ callId }) => callId) ?? []
  const answer = client.call('chat.confirm', { chatId, callIds })
  await writes
  await client.call('chat.stop', { chatId })
  await answer
  expect(parts).toBe(3)
  expect((await client.call('articles.get', { id: idOf('Report') })).change).toBeUndefined()
  // Whoever asks once more gets a new answer.
  await client.call('chat.send', { chatId, text: 'What now?' })
  expect((await last())?.text).toBe('Done.')
})

test('a model with less room than most gets smaller parts after it has refused a chat', async () => {
  const most = 80_000
  const heard: number[] = []
  const { fetch, bodies } = fakeAi(({ messages, tools }) => {
    if (!tools) return 'ready'
    const size = messages.reduce((sum: number, one: any) => sum + (one.content ?? '').length, 0)
    if (size > most)
      return { error: { message: "This model's maximum context length is 16000 tokens." } }
    const last = messages.at(-1)
    heard.push(...numbersIn(last.content))
    if (last.role === 'user') return read(idOf('Report'))
    if (last.content.startsWith('This is no longer here')) return read(idOf('Report'))
    const next = onward(last.content)
    return next ? read(idOf('Report'), Number(next)) : 'All read.'
  })
  const { client, idOf } = await withArticles([{ title: 'Report', text: numbered(65_000) }], {
    fetch,
  })
  const { chatId } = await client.call('chat.send', { text: 'What does all of it say?' })
  const { messages } = await client.call('chat.get', { id: chatId })
  expect(messages.at(-1)?.text).toBe('All read.')
  // The first answer was too long. After that, the assistant read all of it once more.
  expect(isWhole(heard.slice(heard.lastIndexOf(100_000)), 65_000)).toBe(true)
  // The next chat begins with what fits.
  const before = bodies.length
  const again = await client.call('chat.send', { text: 'And now?', articleId: idOf('Report') })
  expect((await client.call('chat.get', { id: again.chatId })).messages.at(-1)?.text).toBeTruthy()
  expect(onward(bodies[before].messages[0].content)).toBeTruthy()
})
