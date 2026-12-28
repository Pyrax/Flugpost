import { expect, test } from 'vitest'
import { problemOf } from '../src/ai/answer.ts'
import type { Host } from '../src/index.ts'
import { fakeAi, rss, setup } from './setup.ts'

// Each AI service as its documentation describes it, and not as Flugpost would like it to be.

type Reply = (body: any, url: string) => object

/** An engine with one service. `listed` answers the question for its models. */
async function connected(
  provider: string,
  {
    listed = { data: [{ id: 'model' }] },
    reply = () => said('Fine.'),
    ...input
  }: Record<string, any> & { reply?: Reply },
) {
  const asked: { url: string; body: any; headers: Record<string, string> }[] = []
  const fetch: Host['fetch'] = async (url, init) => {
    if (init?.method !== 'POST') {
      const list = typeof listed === 'function' ? listed(url) : listed
      // The client of Claude looks at the type.
      const headers = { 'Content-Type': 'application/json' }
      return list instanceof Response ? list : Response.json(list, { headers })
    }
    const body = JSON.parse(String(init.body))
    const headers = Object.fromEntries(
      new Headers(init.headers as Record<string, string>).entries(),
    )
    asked.push({ url, body, headers })
    const answer = reply(body, url)
    return answer instanceof Response ? answer : Response.json(answer)
  }
  const world = await setup({}, { fetch })
  const { id, models } = await world.client.call('ai.connect', { provider, key: 'k', ...input })
  const send = async (text: string, chatId?: string) => {
    const sent = await world.client.call('chat.send', { text, chatId })
    return (await world.client.call('chat.get', { id: sent.chatId })).messages.at(-1)
  }
  const use = (model: string, role: 'chat' | 'texts' | 'decisions' = 'chat') =>
    world.client.call('ai.assign', { role, connection: id, model })
  return { ...world, asked, id, models, send, use }
}

const said = (content: unknown) => ({ choices: [{ message: { content } }] })

/** The parts of an answer that arrives bit by bit. */
const parts = (...list: object[]) =>
  new Response(
    `${list.map((part) => `data: ${JSON.stringify(part)}\n\n`).join('')}data: [DONE]\n\n`,
    {
      headers: { 'Content-Type': 'text/event-stream' },
    },
  )

const run = (command: string) => ({
  name: 'run',
  arguments: JSON.stringify({ command, input: {} }),
})

test('leaves room for an answer at models that think first', async () => {
  const account = 'a'.repeat(32)
  const cases: [string, object, string, object][] = [
    ['openrouter', {}, 'x/y:free', { max_tokens: 20_000, reasoning: { effort: 'low' } }],
    ['openrouter', {}, 'x/y', { max_tokens: 4000 }],
    ['gemini', {}, 'gemini-flash-latest', { max_tokens: 8000 }],
    ['mistral', {}, 'mistral-large-latest', { max_tokens: 8000, reasoning_effort: 'low' }],
    ['mistral', {}, 'mistral-small-latest', { max_tokens: 8000 }],
    ['openai', {}, 'gpt-6-luna', { max_completion_tokens: 8000, reasoning_effort: 'none' }],
    ['openai', {}, 'gpt-6.2-sol', { max_completion_tokens: 8000 }],
    [
      'cloudflare',
      { account },
      '@cf/openai/gpt-oss-20b',
      { max_tokens: 4000, reasoning_effort: 'low' },
    ],
    [
      'cloudflare',
      { account },
      '@cf/qwen/qwen3.8-30b',
      { max_tokens: 4000, chat_template_kwargs: { enable_thinking: false } },
    ],
    [
      'custom',
      { baseUrl: 'https://api.deepseek.com' },
      'deepseek-flash',
      { max_tokens: 4000, thinking: { type: 'disabled' } },
    ],
    [
      'custom',
      { baseUrl: 'https://eu.api.openai.com/v1' },
      'gpt-6-luna',
      { max_completion_tokens: 8000, reasoning_effort: 'none' },
    ],
    ['custom', { baseUrl: 'https://ai.example/v1' }, 'gpt-oss-20b', { max_tokens: 4000 }],
  ]
  for (const [provider, input, model, expected] of cases) {
    const { asked, send, use } = await connected(provider, input)
    await use(model)
    await send('Hello')
    const settings = Object.entries(asked.at(-1)?.body ?? {}).filter(
      ([name]) => !['messages', 'tools', 'stream', 'stream_options'].includes(name),
    )
    expect(Object.fromEntries(settings)).toEqual({ model, ...expected })
  }
})

test('gives Gemini its signatures back and tells its calls apart', async () => {
  const signed = { google: { thought_signature: 'abc' } }
  const { asked, client, send } = await connected('gemini', {
    listed: { data: [{ id: 'models/gemini-flash-latest' }] },
    reply: ({ messages }) =>
      messages.at(-1).role === 'tool'
        ? said('You follow nothing yet.')
        : parts(
            ...['feeds.list', 'folders.list'].map((command, index) => ({
              choices: [
                {
                  delta: {
                    tool_calls: [
                      {
                        id: `c${index}`,
                        function: run(command),
                        ...(index === 0 ? { extra_content: signed } : {}),
                      },
                    ],
                  },
                },
              ],
            })),
            { usage: { prompt_tokens: 10, completion_tokens: 5, total_tokens: 115 }, choices: [] },
          ),
  })
  expect((await send('Which feeds?'))?.text).toBe('You follow nothing yet.')
  const calls = asked[1]?.body.messages.at(-3).tool_calls
  expect(calls).toHaveLength(2)
  expect(calls[0]).toMatchObject({ id: 'c0', function: run('feeds.list'), extra_content: signed })
  // Its thoughts are only in the total, and they cost the same.
  expect((await client.call('ai.state', {})).used).toBeGreaterThanOrEqual(115)
})

test('reads the text of models that send their thoughts beside it', async () => {
  const thinking = { type: 'thinking', thinking: [{ type: 'text', text: 'Hm.' }] }
  const { send } = await connected('mistral', {
    reply: () =>
      parts(
        { choices: [{ delta: { content: [thinking] } }] },
        { choices: [{ delta: { content: [{ type: 'text', text: 'Hel' }] } }] },
        { choices: [{ delta: { content: 'lo' }, finish_reason: 'stop' }] },
      ),
  })
  expect((await send('Hi'))?.text).toBe('Hello')
})

test('says so when the assistant gets nothing, and the chat goes on', async () => {
  const texts = ['', 'Hello']
  const { asked, client, send } = await connected('mistral', { reply: () => said(texts.shift()) })
  expect((await send('Hi'))?.text).toContain('no usable answer')
  const [chat] = await client.call('chat.list', {})
  expect((await send('Hi again', chat?.id))?.text).toBe('Hello')
  const contents = asked.at(-1)?.body.messages.map(({ content }: { content: string }) => content)
  expect(contents.every(Boolean)).toBe(true)
})

test('says so when something other than an AI answers, or only half of it arrives', async () => {
  const headers = { 'Content-Type': 'text/event-stream' }
  const cases: [Response, string][] = [
    [new Response('<!doctype html>Please sign in'), 'not like an AI'],
    [new Response(''), 'not like an AI'],
    [Response.json(null), 'not like an AI'],
    [new Response('data: {"choices":[]}\n\ndata: {"choi', { headers }), 'broke off its answer'],
  ]
  for (const [answer, problem] of cases) {
    const { send } = await connected('mistral', { reply: () => answer })
    await expect(send('Hi')).rejects.toThrow(problem)
  }
})

test('tells when an answer is not complete', async () => {
  const cut = { choices: [{ delta: { content: 'A long' }, finish_reason: 'length' }] }
  const replies = [parts(cut), said('All.')]
  const { send } = await connected('mistral', { reply: () => replies.shift() as object })
  for (const isCut of [true, undefined]) expect((await send('Hi'))?.isCut).toBe(isCut)
})

test('keeps a question for which something was done already, and asks it again without a copy', async () => {
  const look = {
    choices: [{ message: { tool_calls: [{ id: 'c', function: run('feeds.list') }] } }],
  }
  const refused = () => new Response('', { status: 500 })
  const replies = [look, refused(), refused(), said('Nothing yet.')]
  const { client, send } = await connected('mistral', { reply: () => replies.shift() as object })
  await expect(send('Which feeds?')).rejects.toThrow('has a problem')
  const [chat] = await client.call('chat.list', {})
  const read = async () => {
    const { isUnanswered, messages } = await client.call('chat.get', { id: chat?.id ?? '' })
    return { isUnanswered, texts: messages.map(({ text }) => text) }
  }
  expect(await read()).toEqual({ isUnanswered: true, texts: ['Which feeds?', ''] })
  await expect(send('Which feeds?', chat?.id)).rejects.toThrow('has a problem')
  expect(await read()).toEqual({ isUnanswered: true, texts: ['Which feeds?', ''] })
  await send('Which feeds?', chat?.id)
  expect(await read()).toEqual({
    isUnanswered: false,
    texts: ['Which feeds?', '', 'Nothing yet.'],
  })
})

test('goes on with a chat although the app was closed while a command ran', async () => {
  const calls = ['c0', 'c1'].map((id) => ({ id, function: run('feeds.list') }))
  const reply: Reply = ({ messages }) =>
    messages.at(-1).role === 'tool'
      ? said('Nothing yet.')
      : { choices: [{ message: { tool_calls: calls } }] }
  for (const done of [0, 1]) {
    const { asked, client, engine, send } = await connected('mistral', { reply })
    await send('Which feeds?')
    // The question, the calls, and what was done until then.
    await engine.system.db.run(
      'DELETE FROM chat_messages WHERE id NOT IN (SELECT id FROM chat_messages ORDER BY created_at, id LIMIT ?)',
      [2 + done],
    )
    const [chat] = await client.call('chat.list', {})
    const id = chat?.id ?? ''
    expect((await client.call('chat.get', { id })).isUnanswered).toBe(true)
    expect((await send('Which feeds?', id))?.text).toBe('Nothing yet.')
    const sent = asked.at(-1)?.body.messages.slice(1)
    expect(sent.map((message: any) => message.tool_call_id ?? message.role).sort()).toEqual([
      'assistant',
      'c0',
      'c1',
      'user',
    ])
  }
})

test('keeps what was read when somebody stops an answer, and says nothing about a deleted chat', async () => {
  const part = JSON.stringify({ choices: [{ delta: { content: 'Some words' } }] })
  const start = new TextEncoder().encode(`data: ${part}\n\n`)
  const headers = { 'Content-Type': 'text/event-stream' }
  // It never ends by itself.
  const reply = () =>
    new Response(new ReadableStream({ start: (parts) => parts.enqueue(start) }), { headers })
  const { client } = await connected('mistral', { reply })
  const sendUntil = async (hasRead: boolean, end: (chatId: string) => Promise<unknown>) => {
    const stop = client.subscribe((event) => {
      if (event.type === 'chat' && Boolean(event.text) === hasRead) void end(event.chatId)
    })
    const { chatId } = await client.call('chat.send', { text: 'Hi' })
    stop()
    return client.call('chat.get', { id: chatId })
  }
  const stop = (chatId: string) => client.call('chat.stop', { chatId })
  expect(await sendUntil(true, stop)).toMatchObject({
    messages: [{ text: 'Hi' }, { text: 'Some words', isCut: true }],
    isUnanswered: false,
  })
  expect(await sendUntil(false, stop)).toMatchObject({
    messages: [{ text: 'Hi' }],
    isUnanswered: true,
  })
  const remove = (id: string) => client.call('chat.remove', { id })
  await expect(sendUntil(true, remove)).rejects.toThrow('no longer exists')
})

test('keeps only the beginning when a model repeats itself, also while it writes', async () => {
  const words = ['Well. ', ...Array.from({ length: 1000 }, () => '- - - - '), '\n\nThe end.']
  const lines = words.map(
    (content) => `data: ${JSON.stringify({ choices: [{ delta: { content } }] })}\n\n`,
  )
  const headers = { 'Content-Type': 'text/event-stream' }
  const { client } = await connected('mistral', {
    reply: () => new Response(lines.join(''), { headers }),
  })
  let told = ''
  client.subscribe((event) => {
    if (event.type === 'chat') told += event.text
  })
  const { chatId } = await client.call('chat.send', { text: 'Hi' })
  const text = `Well. ${'- '.repeat(1000)}\n\nThe end.`
  expect(told).toBe(text)
  // Who asked for a thousand of them reads that this is not all.
  expect((await client.call('chat.get', { id: chatId })).messages.at(-1)).toMatchObject({
    text,
    isCut: true,
  })
  // All of it was paid for.
  expect((await client.call('ai.state', {})).usage).toMatchObject([{ output: 2004 }])
})

test('knows a new chat at once, and stops it while its article is still loading', async () => {
  const feed = 'https://alpha.example/feed'
  const { fetch, bodies } = fakeAi(() => 'Fine.')
  const pages = { [feed]: rss('Alpha', [{ title: 'Teaser' }]) }
  let isSlow = false
  const { client } = await setup(pages, { fetch }, () =>
    isSlow ? new Promise(() => {}) : undefined,
  )
  await client.call('feeds.add', { url: feed })
  await client.call('ai.connect', { provider: 'custom', baseUrl: 'https://ai.example/v1' })
  const [article] = (await client.call('articles.list', {})).articles
  isSlow = true
  client.subscribe((event) => {
    if (event.type === 'chat') void client.call('chat.stop', { chatId: event.chatId })
  })
  await client.call('chat.send', { text: 'Hi', articleId: article?.id })
  expect(bodies).toEqual([])
})

test('sends each service the history of a chat as it wants it', async () => {
  const call = (thoughts?: string) => ({
    choices: [
      {
        message: {
          content: null,
          ...(thoughts ? { reasoning_content: thoughts } : {}),
          tool_calls: [{ id: 'c', function: run('feeds.list') }],
        },
      },
    ],
  })
  const reply =
    (thoughts?: string): Reply =>
    ({ messages }) =>
      messages.at(-1).role === 'tool' ? said('Nothing.') : call(thoughts)

  // Some models at Cloudflare refuse a message without content.
  const cloudflare = await connected('cloudflare', { account: 'a'.repeat(32), reply: reply() })
  await cloudflare.send('Which feeds?')
  expect(cloudflare.asked[1]?.body.messages.at(-2)).toMatchObject({ content: '', tool_calls: [{}] })

  // Kimi and DeepSeek refuse to go on without their own thoughts.
  const kimi = await connected('custom', { baseUrl: 'https://ai.example/v1', reply: reply('Hm.') })
  await kimi.use('kimi-k3')
  await kimi.send('Which feeds?')
  expect(kimi.asked[1]?.body.messages.at(-2)).toMatchObject({
    content: null,
    reasoning_content: 'Hm.',
  })
})

test('does not let a person follow the result of a tool where Mistral runs at Cloudflare', async () => {
  const remove = { name: 'run', arguments: '{"command":"feeds.remove","input":{"id":"x"}}' }
  const { asked, client, send, use } = await connected('cloudflare', {
    account: 'a'.repeat(32),
    reply: ({ messages }) =>
      messages.length > 2
        ? said('Fine.')
        : { choices: [{ message: { tool_calls: [{ id: 'c', function: remove }] } }] },
  })
  await use('@cf/mistralai/mistral-small-4')
  await send('Remove x')
  const [chat] = await client.call('chat.list', {})
  await send('Something else', chat?.id)
  const roles = asked.at(-1)?.body.messages.map(({ role }: { role: string }) => role)
  expect(roles).toEqual(['system', 'user', 'assistant', 'tool', 'assistant', 'user'])
})

test('takes the whole address of the examples and a plain list of models', async () => {
  const seen: string[] = []
  const { models, asked, send } = await connected('custom', {
    baseUrl: 'https://ai.example/v1/chat/completions',
    listed: (url: string) => {
      seen.push(url)
      return [
        { id: 'flux', type: 'image' },
        { id: 'llama', type: 'chat' },
      ]
    },
  })
  expect(seen).toEqual(['https://ai.example/v1/models'])
  expect(models).toEqual(['llama'])
  await send('Hi')
  expect(asked[0]?.url).toBe('https://ai.example/v1/chat/completions')
})

test('asks Ollama in its own format, which has room for whole articles', async () => {
  const { asked, client, models, send } = await connected('ollama', {
    baseUrl: 'http://192.168.1.20:11434',
    listed: {
      models: [
        { name: 'gemma4:cloud', remote_host: 'https://ollama.com', capabilities: ['completion'] },
        { name: 'nomic-embed-text', capabilities: ['embedding'] },
        { name: 'gemma4', capabilities: ['completion', 'tools'] },
        // An older version does not say what a model can do.
        { name: 'all-minilm' },
      ],
    },
    reply: ({ messages }) => {
      const lines =
        messages.at(-1).role === 'tool'
          ? [{ message: { content: 'No' } }, { message: { content: 'ne.' } }]
          : [
              {
                message: {
                  tool_calls: [
                    { function: { name: 'run', arguments: { command: 'feeds.list', input: {} } } },
                  ],
                },
              },
            ]
      const end = { done: true, prompt_eval_count: 100, eval_count: 20 }
      return new Response([...lines, end].map((line) => `${JSON.stringify(line)}\n`).join(''))
    },
  })
  expect(models).toEqual(['gemma4'])
  expect((await send('Which feeds?'))?.text).toBe('None.')
  expect(asked[0]?.url).toBe('http://192.168.1.20:11434/api/chat')
  expect(asked[0]?.body).toMatchObject({
    think: false,
    options: { num_ctx: 16_384, num_predict: 4000 },
    tools: [{ type: 'function' }, {}],
  })
  expect(asked[1]?.body.messages.slice(-2)).toMatchObject([
    { role: 'assistant', content: '', tool_calls: [{ function: { arguments: { input: {} } } }] },
    { role: 'tool', tool_name: 'run' },
  ])
  expect((await client.call('ai.state', {})).used).toBe(240)
  await expect(connected('ollama', { listed: { models: [] } })).rejects.toThrow('has no model yet')
})

test('suggests what is loaded in LM Studio, and notices a wrong address', async () => {
  const { models } = await connected('lm-studio', {
    listed: (url: string) =>
      url === 'http://localhost:1234/api/v1/models'
        ? {
            models: [
              { type: 'llm', key: 'big', loaded_instances: [] },
              { type: 'embedding', key: 'nomic', loaded_instances: [{}] },
              { type: 'llm', key: 'small', loaded_instances: [{}] },
            ],
          }
        : {},
  })
  expect(models).toEqual(['small', 'big'])
  // It answers 200 to addresses that it does not know.
  await expect(
    connected('lm-studio', { listed: { error: 'Unexpected endpoint or method.' } }),
  ).rejects.toThrow('Check the address.')
  await expect(connected('ollama', { listed: () => new Response('<p>Chat</p>') })).rejects.toThrow(
    'Check the address.',
  )
  for (const [provider, typed] of [
    ['lm-studio', 'http://localhost:1234/v1/chat/completions'],
    ['ollama', 'http://localhost:11434/api/chat'],
  ] as const) {
    const seen: string[] = []
    await connected(provider, {
      baseUrl: typed,
      listed: (url: string) => {
        seen.push(new URL(url).pathname)
        return { models: [{ name: 'gemma', key: 'gemma', type: 'llm' }] }
      },
    })
    expect(seen[0]).toBe(provider === 'ollama' ? '/api/tags' : '/api/v1/models')
  }
})

test('asks again about an alert after a bad answer, but not for ever', async () => {
  const feed = 'https://alpha.example/feed'
  for (const isMended of [true, false]) {
    let isGood = false
    const { asked, client, engine, pages, pass, use } = await connected('openrouter', {
      reply: () => (isGood ? { answers: { article_0: { noul: 0.9 } } } : { answers: {} }),
    })
    pages[feed] = rss('Alpha', [{ title: 'Old news' }])
    await client.call('settings.update', { ai: { titles: 'never' }, digests: { daily: false } })
    await client.call('feeds.add', { url: feed })
    await client.call('rules.save', { kind: 'alert', name: 'Attacks', spec: { question: 'One?' } })
    await use('~typesafe/jev-latest', 'decisions')
    pages[feed] = rss('Alpha', [{ title: 'Hackers stop a factory' }])
    pass(60)
    await engine.tick()
    isGood = isMended
    for (let minute = 0; minute < 180; minute++) {
      pass(1)
      await engine.tick()
    }
    const alerts = (await client.call('notices.list', {})).filter(({ kind }) => kind === 'alert')
    expect(alerts).toHaveLength(isMended ? 1 : 0)
    expect(asked.length).toBeLessThan(10)
  }
})

test('sends only decision models to the address for decisions', async () => {
  const feed = 'https://alpha.example/feed'
  for (const [provider, judge, writer] of [
    ['openrouter', '~typesafe/jev-latest', 'openrouter/free'],
    ['openai', 'gpt-6-luna', 'gpt-5.4-nano'],
  ] as const) {
    const { asked, client, engine, pages, pass, use } = await connected(provider, {
      reply: (_, url) =>
        url.endsWith('/decisions') ? { answers: { article_0: { noul: 0.9 } } } : said(''),
    })
    pages[feed] = rss('Alpha', [{ title: 'Old news' }])
    await client.call('settings.update', { ai: { titles: 'never' }, digests: { daily: false } })
    await client.call('feeds.add', { url: feed })
    await client.call('rules.save', { kind: 'alert', name: 'Attacks', spec: { question: 'One?' } })
    const askAbout = async (model: string) => {
      await use(model, 'decisions')
      pages[feed] = rss('Alpha', [{ title: `News for ${model}` }])
      pass(60)
      await engine.tick()
      return asked.at(-1)?.url.replace(/.*\/v1/, '')
    }
    expect(await askAbout(judge)).toBe('/decisions')
    expect(await askAbout(writer)).toBe('/chat/completions')
    // An empty answer is reported once, and not asked for again every minute.
    expect((await client.call('ai.state', {})).trouble).toContain('no usable answer')
    const { length } = asked
    pass(1)
    await engine.tick()
    expect(asked).toHaveLength(length)
  }
})

test('does not take half an answer for a rewritten article', async () => {
  const feed = 'https://alpha.example/feed'
  const texts = [
    // Much of it looks like the end of the JSON, which must not keep the engine busy.
    `\`\`\`json\n{"title": "Long", "text": "It began${' \\"{}\\"'.repeat(1000)}`,
    'Just the *text*.',
    // No proper JSON, but nothing is missing.
    '{"text": "One.\n\nTwo \\"three\\"."}',
  ]
  const { client, pages } = await connected('mistral', { reply: () => said(texts.shift()) })
  pages[feed] = rss('Alpha', [{ title: 'Long read' }])
  await client.call('feeds.add', { url: feed })
  const [article] = (await client.call('articles.list', {})).articles
  const rewrite = () => client.call('articles.rewrite', { id: article?.id ?? '' })
  await expect(rewrite()).rejects.toThrow('no usable answer')
  expect((await rewrite()).change?.content).toBe('Just the *text*.')
  expect((await rewrite()).change?.content).toBe('One.\n\nTwo "three".')
})

test('knows what a version was asked for, so that it can be written anew', async () => {
  const feed = 'https://alpha.example/feed'
  const { client, pages } = await connected('mistral', { reply: () => said('Other *text*.') })
  pages[feed] = rss('Alpha', [{ title: 'Long read' }])
  await client.call('feeds.add', { url: feed })
  const id = (await client.call('articles.list', {})).articles[0]?.id ?? ''
  for (const style of ['shorten', 'simplify', 'points'] as const)
    expect((await client.call('articles.rewrite', { id, style })).change?.style).toBe(style)
})

test('does not take a refusal in plain words for a translation', async () => {
  const feed = 'https://alpha.example/feed'
  const whole = 'Der Hafen ist zu. '.repeat(30).trim()
  const texts = ["I'm sorry, but I can't help with that.", whole]
  const { client, pages } = await connected('mistral', { reply: () => said(texts.shift()) })
  pages[feed] = rss('Alpha', [{ title: 'Harbour', text: 'The harbour is closed. '.repeat(30) }])
  await client.call('feeds.add', { url: feed })
  const id = (await client.call('articles.list', {})).articles[0]?.id ?? ''
  const wish = { id, style: 'translate', language: 'German' } as const
  await expect(client.call('articles.rewrite', wish)).rejects.toThrow('no usable answer')
  expect((await client.call('articles.rewrite', wish)).change?.content).toBe(whole)
})

test('makes nothing up for an article without a text, but translates its title', async () => {
  const feed = 'https://alpha.example/feed'
  const reply = () => said('{"title": "Nur ein Titel", "text": ""}')
  const { client, pages, asked } = await connected('mistral', { reply })
  pages[feed] = rss('Alpha', [{ title: 'Only a title', text: ' ' }])
  await client.call('feeds.add', { url: feed })
  const id = (await client.call('articles.list', {})).articles[0]?.id ?? ''
  await expect(client.call('articles.rewrite', { id, style: 'points' })).rejects.toThrow('no text')
  expect(asked).toEqual([])
  const wish = { id, style: 'translate', language: 'German' } as const
  const { title, change } = await client.call('articles.rewrite', wish)
  expect([title, change?.content]).toEqual(['Nur ein Titel', null])
})

test('tells what a refusal means', () => {
  const cases: [number, string, string][] = [
    [401, 'You have insufficient permissions. Missing scopes: model.request', 'lacks a permission'],
    [401, 'Incorrect API key provided', 'did not accept the key'],
    [403, 'This model is only for paid plans', 'needs a paid plan'],
    [403, 'Your team has used all available credits or reached its spending limit', 'no credit'],
    [403, 'Key limit exceeded (monthly limit)', 'spending limit'],
    [404, 'No endpoints found matching your data policy', 'privacy settings'],
    [404, 'No such model', 'does not know this model'],
    [429, 'Quota exceeded for metric: x, limit: 0, model: y', 'needs a paid plan'],
    [429, 'Quota exceeded for metric: x, limit: 20', 'Try again later'],
    [429, 'Request too large for gpt-4o on tokens per min (TPM): Limit 30000', 'too large'],
    [429, 'You have no credits remaining', 'no credit'],
    [429, 'Your account balance is insufficient', 'no credit'],
    [400, 'Function tools with reasoning_effort are not supported', 'cannot be the assistant'],
    [400, 'Too long', 'refused the request: Too long'],
    [503, '', 'has a problem right now'],
  ]
  for (const [status, detail, text] of cases)
    expect(problemOf(status, detail).message).toContain(text)
})

/** An answer of Claude, as it arrives over the wire. */
const claude = (content: { type: string; [field: string]: unknown }[], reason = 'end_turn') => {
  const events = [
    {
      type: 'message_start',
      message: {
        id: 'm',
        type: 'message',
        role: 'assistant',
        model: 'x',
        content: [],
        usage: { input_tokens: 10, output_tokens: 1 },
      },
    },
    ...content.flatMap((block, index) => [
      { type: 'content_block_start', index, content_block: { ...block, text: '' } },
      ...(block.type === 'text'
        ? [{ type: 'content_block_delta', index, delta: { type: 'text_delta', text: block.text } }]
        : []),
      { type: 'content_block_stop', index },
    ]),
    { type: 'message_delta', delta: { stop_reason: reason }, usage: { output_tokens: 5 } },
    { type: 'message_stop' },
  ]
  return sent(events)
}

const sent = (events: { type: string }[]) =>
  new Response(
    events.map((event) => `event: ${event.type}\ndata: ${JSON.stringify(event)}\n\n`).join(''),
    { headers: { 'Content-Type': 'text/event-stream' } },
  )

const claudes = { data: [{ id: 'claude-opus-5-6' }, { id: 'claude-haiku-5-5' }], has_more: false }

test('lets a chat with Claude go on after its instructions changed', async () => {
  const { asked, send, use } = await connected('anthropic', {
    listed: claudes,
    reply: () => claude([{ type: 'text', text: 'Hello' }]),
  })
  expect((await send('Hi'))?.text).toBe('Hello')
  expect(asked[0]?.body).toMatchObject({
    max_tokens: 16_000,
    output_config: { effort: 'low' },
    thinking: { type: 'adaptive', block_binding: { prefix_mismatch_behavior: 'drop_block' } },
  })
  expect(asked[0]?.headers['anthropic-beta']).toContain('thinking-binding-controls')
  // The model before does not know these settings.
  await use('claude-haiku-4-5')
  await send('Hi')
  expect(asked[1]?.body).not.toHaveProperty('thinking')
  expect(asked[1]?.body).not.toHaveProperty('output_config')
})

test('goes on with the other articles when Claude declines some', async () => {
  const feed = 'https://alpha.example/feed'
  const { asked, client, engine, pages, pass } = await connected('anthropic', {
    listed: claudes,
    reply: () => claude([], 'refusal'),
  })
  pages[feed] = rss('Alpha', [{ title: 'A new pathogen' }])
  await client.call('settings.update', { digests: { daily: false } })
  await client.call('feeds.add', { url: feed })
  await engine.tick()
  expect((await client.call('ai.state', {})).trouble).toContain('Claude declined')
  pass(60)
  await engine.tick()
  expect(asked).toHaveLength(1)
})

test('does not blame the connection when Claude stops in the middle', async () => {
  const overloaded = { type: 'overloaded_error', message: 'Overloaded' }
  const { send } = await connected('anthropic', {
    listed: claudes,
    reply: () => sent([{ type: 'error', error: overloaded } as { type: string }]),
  })
  await expect(send('Hi')).rejects.toThrow('has a problem right now')
})

/** Connects a program that prints the given answer. */
async function program(provider: string, answer: (args: string[]) => string, host?: Partial<Host>) {
  const runs: string[][] = []
  const inputs: string[] = []
  const world = await setup(
    {},
    {
      kind: 'desktop',
      runProgram: async (_, args, input) => {
        runs.push(args)
        inputs.push(input)
        return answer(args)
      },
      ...host,
    },
  )
  await world.client.call('ai.connect', { provider })
  const ask = async () => {
    const { chatId } = await world.client.call('chat.send', { text: 'Hi' })
    return (await world.client.call('chat.get', { id: chatId })).messages.at(-1)?.text
  }
  return { ...world, runs, inputs, ask }
}

test('reads what Claude Code prints, also as a list and when it failed', async () => {
  const usage = { input_tokens: 3, cache_creation_input_tokens: 4000, cache_read_input_tokens: 500 }
  const list = [{ type: 'system' }, { type: 'result', result: 'Hello', usage }]
  const { ask, client, runs } = await program('claude-code', () => JSON.stringify(list))
  expect(await ask()).toBe('Hello')
  expect((await client.call('ai.state', {})).used).toBe(4503)
  // The usual model is not the one of the account, which may be the strongest.
  const { own } = await client.call('ai.state', {})
  await client.call('ai.assign', { role: 'texts', connection: own.connections[0]?.id })
  expect((await client.call('ai.state', {})).own.roles.texts?.model).toBe('haiku')
  expect(runs[0]).toContain('haiku')
  await expect(
    program('claude-code', () => '{"type":"result","is_error":true,"result":"Please run /login"}'),
  ).rejects.toThrow('Claude Code reported a problem: Please run /login')
})

test('starts Claude Code also with instructions that are longer than a program may get as an argument', async () => {
  const { client, runs, inputs, pages } = await program('claude-code', () => '{"result":"Hello"}')
  const feed = 'https://alpha.example/feed'
  // In Greek, each letter takes two bytes.
  const text = 'Το λιμάνι είναι κλειστό από χθες. '.repeat(1700)
  pages[feed] = rss('Alpha', [{ title: 'Port', text }])
  await client.call('feeds.add', { url: feed })
  const articleId = (await client.call('articles.list', {})).articles[0]?.id
  await client.call('chat.send', { text: 'What does it say?', articleId })
  const longest = Math.max(...(runs.at(-1) ?? []).map((one) => Buffer.byteLength(one)))
  expect(longest).toBeLessThan(131_072)
  expect(inputs.at(-1)).toContain('Το λιμάνι είναι κλειστό')
  expect(inputs.at(-1)?.startsWith('You are built into Flugpost')).toBe(true)
  await client.call('chat.send', { text: 'Hi' })
  expect(runs.at(-1)?.some((one) => one.startsWith('You are built into Flugpost'))).toBe(true)
  expect(inputs.at(-1)).toBe('Person: Hi')
})

test('gives Claude Code no long arguments on Windows, and none with a line break', async () => {
  const host = { hasShortArguments: true }
  const { ask, runs, inputs } = await program('claude-code', () => '{"result":"Hello"}', host)
  expect(await ask()).toBe('Hello')
  expect(runs.flat().filter((one) => one.length > 200 || one.includes('\n'))).toEqual([])
  expect(inputs.at(-1)?.startsWith('You are built into Flugpost')).toBe(true)
})

test('starts both versions of OpenCode with their limits', async () => {
  const lines = (...events: object[]) => events.map((event) => JSON.stringify(event)).join('\n')
  const text = lines({ type: 'step_start', part: {} }, { type: 'text', part: { text: 'Hello' } })
  const start = (version: string, answer: string) =>
    program('opencode', ([first]) => (first === '--version' ? version : answer))
  const old = await start('1.9.0\n', text)
  expect(await old.ask()).toBe('Hello')
  expect(old.runs.at(-1)?.slice(0, 4)).toEqual(['run', '--pure', '--agent', 'flugpost'])
  const { runs } = await start('opencode v2.6.7\n', text)
  expect(runs[1]?.slice(0, 5)).toEqual(['run', '--standalone', '--archived', '--agent', 'flugpost'])
  await expect(start('3.0.0', text)).rejects.toThrow('does not know OpenCode 3.0.0 yet')
  const problem = lines({ type: 'error', error: { data: { message: 'Model not found: x' } } })
  await expect(start('1.9.0', problem)).rejects.toThrow('Model not found: x')
  // Lines without a text are not an answer.
  const silent = await start('1.9.0', lines({ type: 'step_start', part: {} }))
  expect(await silent.ask()).toContain('no usable answer')
})

test('changes the key or the address of a service and keeps its models', async () => {
  const keys: (string | undefined)[] = []
  const urls: string[] = []
  const fetch: Host['fetch'] = async (url, init) => {
    const { Authorization: key } = (init?.headers ?? {}) as Record<string, string>
    keys.push(key)
    urls.push(url)
    if (key === 'Bearer wrong') return Response.json({}, { status: 401 })
    return Response.json({ data: [{ id: 'small' }, { id: 'large' }] })
  }
  const { client, engine } = await setup({}, { fetch })
  const connect = (input: object) =>
    client.call('ai.connect', { provider: 'custom', baseUrl: 'https://ai.example/v1', ...input })
  const { id } = await connect({ key: 'old' })
  await client.call('ai.assign', { role: 'chat', connection: id, model: 'large' })
  const second = await connect({ key: 'other' })
  const state = async () => (await client.call('ai.state', {})).own
  const names = async () => (await state()).connections.map(({ name }) => name)
  // In a list, two of the same service can be told apart.
  expect(second.name).toBe('ai.example 2')
  expect(await names()).toEqual(['ai.example', 'ai.example 2'])
  const { roles } = await state()

  await expect(connect({ id, key: 'wrong' })).rejects.toThrow('did not accept the key')
  await connect({ id })
  expect(keys.at(-1)).toBe('Bearer old')
  await connect({ id, key: 'new', baseUrl: 'https://other.example/v1' })
  expect([keys.at(-1), urls.at(-1)]).toEqual(['Bearer new', 'https://other.example/v1/models'])
  expect(await state()).toMatchObject({ roles, connections: [{ id }, { id: second.id }] })
  // It keeps the number that people know by now.
  expect(await names()).toEqual(['other.example', 'ai.example 2'])
  await expect(connect({ id: 'gone' })).rejects.toThrow('no longer exists')
  await expect(client.call('ai.connect', { id, provider: 'mistral' })).rejects.toThrow()

  // Nobody else can send the key that everyone uses to an address of their own.
  const shared = await connect({ key: 'common', shared: true })
  const count = keys.length
  const steal = { ...shared, provider: 'custom', baseUrl: 'https://evil.example/v1', shared: true }
  await expect(engine.client('ada', 'member').call('ai.connect', steal)).rejects.toThrow(
    'Only an administrator',
  )
  expect(keys).toHaveLength(count)
})

test('connects a service that does not list its models', async () => {
  const asked: unknown[] = []
  let known = 'mine'
  const fetch: Host['fetch'] = async (_, init) => {
    if (init?.method !== 'POST') return Response.json({}, { status: 404 })
    const { model } = JSON.parse(String(init.body))
    asked.push(model)
    return model === known ? Response.json(said('Ready.')) : Response.json({}, { status: 404 })
  }
  const { client } = await setup({}, { fetch })
  const connect = (model?: string) =>
    client.call('ai.connect', { provider: 'custom', baseUrl: 'https://ai.example/v1', model })
  await expect(connect()).rejects.toThrow('enter the name of a model')
  await expect(connect('yours')).rejects.toThrow('does not know this model')
  const { id } = await connect('mine')
  expect((await client.call('ai.models', { id })).models).toEqual(['mine'])
  await client.call('chat.send', { text: 'Hello' })
  expect(asked).toEqual(['yours', 'mine', 'mine'])

  // The service has another one by now, so nothing asks for the first one again.
  known = 'next'
  for (const role of ['texts', 'chat'] as const)
    await client.call('ai.assign', { role, connection: id, model: known })
  await client.call('ai.connect', { id, provider: 'custom', key: 'new' })
  expect((await client.call('ai.models', { id })).models).toEqual(['next'])
})
