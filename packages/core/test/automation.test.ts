import { expect, test } from 'vitest'
import { ask } from '../src/connectors/request.ts'
import { connect, summary } from './connect.ts'

const url = 'https://my.example/hook'

test('sends the key the way each program reads it', async () => {
  for (const [id, secret, headers] of [
    ['n8n', 'Bearer abc', { Authorization: 'Bearer abc' }],
    ['webhook', 'abc', { Authorization: 'Bearer abc' }],
    ['make', 'abc', { 'x-make-apikey': 'abc' }],
  ] as const) {
    const { prepare, send } = connect(id)
    await prepare({ url, secret })
    expect((await send()).headers).toMatchObject(headers)
  }
  const ifttt = connect('ifttt')
  await ifttt.prepare({ event: 'news', key: 'https://maker.ifttt.com/use/k1' })
  expect((await ifttt.send()).url).toBe('https://maker.ifttt.com/trigger/news/json/with/key/k1')
})

test('says what is wrong with a workflow and not with its address', async () => {
  const n8n = connect('n8n', {
    'POST ': [404, { code: 404, message: 'Not registered.', hint: 'The workflow must be active.' }],
  })
  await n8n.prepare({ url })
  await expect(n8n.send()).rejects.toThrow('Not registered. The workflow must be active.')
  const zapier = connect('zapier', { 'POST ': [404, ''] })
  await zapier.prepare({ url: 'https://hooks.zapier.com/hooks/catch/1/x' })
  await expect(zapier.send()).rejects.toThrow('This Zap is switched off')
  const api = connect('api', { 'POST ': [405, ''] })
  await api.prepare({ url, method: 'post' })
  await expect(api.send()).rejects.toThrow('does not take this kind of request')
})

test('fills in a request, and notices a refusal that looks like a success', async () => {
  const sent = async (body: string, item = {}, answer: unknown = {}) => {
    const { prepare, send } = connect('api', { 'POST ': answer })
    await prepare({ url, method: 'POST', body })
    return send(item)
  }
  const list =
    '{"tags": ["{tags}"], "all": "{tags}", "more": ["x", "{tags}", "y"], "link": "{url}"}'
  expect((await sent(list, { tags: ['news', 'two words'] })).json).toEqual({
    tags: ['news', 'two words'],
    all: 'news, two words',
    more: ['x', 'news', 'two words', 'y'],
    link: 'https://site.example/a',
  })
  expect((await sent(list, summary)).json).toEqual({
    tags: [],
    all: '',
    more: ['x', 'y'],
    link: 'https://flug.example/#/summaries/a1',
  })
  await expect(sent('{"tags": [{tags}]}')).rejects.toThrow('not valid JSON')
  // In a row, each place has its meaning.
  const row = '{"rows": [["{date}", "{tags}", "{title}"]]}'
  for (const tags of [[], ['news', 'two words']])
    expect((await sent(row, { tags })).json.rows[0]).toMatchObject({
      1: tags.join(', '),
      length: 3,
    })
  // A list with a Markdown link in it is still JSON.
  const linked = await sent('[{"text": "[{title}]({url})"}]', { title: 'Say "no"' })
  expect(linked.json).toEqual([{ text: '[Say "no"](https://site.example/a)' }])
  expect(await sent('[{title}]({url})')).toMatchObject({
    body: '[One](https://site.example/a)',
    headers: { 'Content-Type': 'text/plain; charset=utf-8' },
  })
  await expect(sent('{}', {}, { ok: false, error: 'not_in_channel' })).rejects.toThrow(
    'my.example did not accept this: not_in_channel',
  )
  await expect(sent('{}', {}, { errors: [{ message: 'No such field' }] })).rejects.toThrow(
    'No such field',
  )
  for (const answer of ['', 'ok', 'null', { ok: true }, { errors: [] }])
    await expect(sent('{}', {}, answer)).resolves.toBeDefined()
})

test('moves a name and password out of the address, and says why nothing arrived', async () => {
  const seen: unknown[] = []
  const http = async (url: string, { headers = {} } = {}) => {
    seen.push([url, headers])
    return { ok: true, status: 200, url, text: '', headers: new Headers() }
  }
  const login = (name: string) => ({ Authorization: `Basic ${btoa(name)}` })
  await ask({ http }, 'http://me:p%40ss:50%off@nas:1880/in?mail=a@b.example')
  await ask({ http }, 'http://me@nas/', { headers: { Authorization: 'Bearer k' } })
  await ask({ http }, 'http://nas/@me')
  expect(seen).toEqual([
    ['http://nas:1880/in?mail=a@b.example', login('me:p@ss:50%off')],
    ['http://nas/', { Authorization: 'Bearer k' }],
    ['http://nas/@me', {}],
  ])

  const failing = (error: Error) => ({ http: () => Promise.reject(error) })
  await expect(ask(failing(new TypeError('fetch failed')), 'http://nas/')).rejects.toThrow(
    'nas could not be reached.',
  )
  await expect(
    ask(failing(new DOMException('The operation was aborted due to timeout')), 'http://nas/'),
  ).rejects.toThrow('nas did not answer in time.')
  await expect(
    ask(failing(new TypeError('ByteString')), 'http://nas/', { headers: { Key: 'abc…' } }),
  ).rejects.toThrow('has a sign that cannot be sent')
})
