import { expect, test } from 'vitest'
import { asText } from '../src/connectors/formats.ts'
import { forPreviews } from '../src/connectors/texts.ts'
import type { Item } from '../src/connectors/types.ts'
import { connect, summary } from './connect.ts'

const chats = [
  'telegram',
  'discord',
  'slack',
  'teams',
  'mattermost',
  'google-chat',
  'nextcloud-talk',
  'matrix',
]
const blank: Item = {
  id: 'a1',
  kind: 'article',
  url: null,
  tags: [],
  title: '',
  text: '',
  markdown: 'Text',
}
const hook = 'https://chat.example/hooks/abc123'
const values = { url: hook, key: 'k', chat: '7', room: 'https://cloud.example/call/abcd' }

/** A chat that is connected and ready to send. */
async function chat(id: string, answers = {}) {
  const connected = connect(id, {
    '/.well-known/': [404, ''],
    '/join/': { room_id: '!a:b' },
    ...answers,
  })
  await connected.prepare(values)
  return connected
}

test('ends a long summary after a whole source', async () => {
  const markdown = Array.from(
    { length: 200 },
    (_, index) => `- [Story ${index} of the day](https://site.example/story/${index}/end)`,
  ).join('\n')
  for (const id of chats) {
    const { body } = await (await chat(id)).send({ ...summary, markdown })
    expect(body, id).toContain('…')
    expect(body.match(/site\.example\/story\/\d+/g)?.length, id).toBe(
      body.match(/site\.example\/story\/\d+\/end/g)?.length,
    )
    expect(body.match(/Story \d+/g)?.length, id).toBe(body.match(/Story \d+ of the day/g)?.length)
    // One single long paragraph has no line to end after.
    const flowing = { ...summary, markdown: `Written by AI.\n\n${'All about it. '.repeat(4000)}` }
    expect((await (await chat(id)).send(flowing)).body.length, id).toBeGreaterThan(1000)
  }
})

test('keeps the signs of a headline as they are', async () => {
  const text = '2. Bundesliga: 2*3*4 in __init__.py\n1. FC Köln, AT&T on https://a.example/x_y_z'
  const said = async (id: string) => (await (await chat(id)).send({ text })).json
  expect((await said('telegram')).text).toMatch(
    /2\.\s?Bundesliga: 2\*3\*4 in __init__\.py\n1\.\s?FC Köln, AT&amp;T on .*https:\/\/a\.example\/x_y_z/,
  )
  const { description } = (await said('discord')).embeds[0]
  expect(description).toContain('2\\*3\\*4 in \\_\\_init\\_\\_.py')
  expect(description).toContain('AT&T on https://a.example/x_y_z')
  // Teams only begins a new line after an empty one.
  const [title, body] = (await said('teams')).attachments[0].content.body
  expect(title.text).toBe('One')
  expect(body.text).toMatch(/^Alpha\n\n2\.\s?Bundesliga: 2∗3∗4 in __init__\.py\n\n1\./)
})

test('keeps the rows of a table together', () => {
  expect(asText('| A | B |\n| --- | --- |\n| 1 | 2 |')).toBe('A | B\n1 | 2')
})

test('follows a Telegram group that got a new id', async () => {
  const { sent, send } = await chat('telegram', {
    'POST ': [400, { ok: false, parameters: { migrate_to_chat_id: -1001234 } }],
  })
  await expect(send()).rejects.toThrow('api.telegram.org')
  expect(sent.map(({ json }) => json.chat_id)).toEqual(['7', '-1001234'])
})

test('makes a post in a Discord forum and leaves out what Discord refuses', async () => {
  const forum = await chat('discord', {
    'POST ': [400, { message: 'Webhooks posted to forum channels must have a thread_name' }],
  })
  await expect(forum.send()).rejects.toThrow('thread_name')
  expect(forum.sent.map(({ json }) => json.thread_name)).toEqual([undefined, 'One'])
  expect(forum.sent[0]?.url).toBe(`${hook}?wait=true`)

  const { json } = await (await chat('discord')).send({
    url: 'http://nas:5000/diff/1',
    image: 'http://nas:5000/a.png',
  })
  expect(json.embeds[0]).toMatchObject({ description: 'Alpha\nA text.\n\nhttp://nas:5000/diff/1' })
  expect(json.embeds[0]).not.toHaveProperty('url')
  expect(json.embeds[0]).not.toHaveProperty('image')
})

test('marks words for Slack also where a sentence has no spaces', async () => {
  const { send } = await chat('slack')
  const { json } = await send({ ...summary, markdown: 'これは**重要**です. A **bold** word.' })
  expect(json).toMatchObject({ unfurl_media: false })
  expect(json.text).toContain('これは\u200b*重要*\u200bです. A *bold* word.')
  expect((await send()).json.unfurl_media).toBe(true)
})

test('leaves no address of an AI in one piece, however it is written', async () => {
  const written = [
    'https://b.example/?doctor',
    '**https://b.example/?doctor**',
    '## b.example/?doctor',
    'www.b.example/doctor',
    'my-doctor.b.example',
    'my-doctor.example',
    'my@doctor.example/x',
    'a@b@my-doctor.example',
    'a.@my-doctor.example',
    String.raw`https:\/\/b\.example/?doctor`,
    'https&#58;//b&#46;example/?doctor',
    'https&colon;&sol;&#x2F;b&period;example/?doctor',
    'https:/**/**b.**example**/?doctor',
    '- b.e**xampl**e/?doctor\n  - more',
    'b.e`xampl`e/?doctor',
    'https:/<b></b>/b.<b></b>example/?doctor',
    '`https://b.example/?doctor`',
    `\`Look [here](http:b.example/?doctor)${' and there'.repeat(2000)}\``,
    '[x]: https://b.example/?doctor',
    'https://b.example/?doctor\n\n## Sources\n\n1. https://b.example/?doctor',
    '192.0.2.1/doctor',
    'https://nas/doctor',
  ]
  // Whoever reads it sees no signs of Markdown and no tags.
  const seen = (body: string) => body.replace(/[\\*_~`]|<\/?\w+>|&#8203;/g, '')
  const isAddress = /\.example|\/\/(?:b\.|nas)|www\.|2\.1\/|\]\(http:|&(?:#46|#x2f|sol|period);/i
  for (const id of chats) {
    const { send } = await chat(id)
    for (const text of written) {
      const item: Item = {
        ...blank,
        kind: 'summary',
        markdown: `*Written by AI.*\n\n${text}\n\n## Sources\n\n1. [One\\\\](https://site.example/a) (Alpha)`,
      }
      expect(seen((await send(item)).body), `${id}: ${text}`).toMatch(isAddress)
      const { body } = await send(forPreviews(item))
      const [found = '', link] = body.split('https://site.example/a')
      expect(seen(found), `${id}: ${text}`).not.toMatch(isAddress)
      if (text.length < 1000) expect(link, `${id}: ${text}`).toBeDefined()
    }
  }
  // The title of an article is a link in most chats, and there it loses its brackets.
  const title = 'See https:/[/]b.[example/?doctor'
  const url = 'https://site.example/a'
  const alert: Item = { ...blank, kind: 'alert', title, originalTitle: 'One', url }
  for (const id of chats) {
    const { send } = await chat(id)
    expect(seen((await send(forPreviews(alert))).body), id).not.toMatch(/b\.example|\/\/b/)
  }
  // Bold text ends at the first star, so Slack gets none of those in it.
  const { body } = await (await chat('slack')).send(
    forPreviews({
      ...blank,
      kind: 'summary',
      markdown: String.raw`**https:/\*/b.\*example/?doctor**`,
    }),
  )
  expect(body).not.toMatch(/\/\/b|b\.example/)
})

test('changes nothing but addresses in what an AI wrote', () => {
  const plain =
    'Node.js 26 changes tsconfig.json. It came at 10.30/11.15 on 24.12.2026 for 3.50/kg, see [1] or a@b.example, e.g. and/or $\\ell_2$.'
  const byAi = { ...blank, title: plain, text: plain, originalTitle: 'One' }
  expect(forPreviews({ ...byAi, ai: 'AI title and summary. Original title: One' })).toMatchObject({
    title: plain,
    text: plain,
  })
  expect(forPreviews({ ...byAi, kind: 'summary', markdown: plain }).markdown).toBe(plain)
  // What the outlet wrote stays as it is.
  const link = 'See https://a.example/x and www.a.example.'
  const ai = 'AI title. Original title: One'
  const { title, text } = forPreviews({ ...byAi, ai, title: link, text: link })
  expect(title).not.toContain('//a')
  expect(text).toBe(link)
  const before = { ...blank, title: link, text: link }
  expect(forPreviews(before)).toEqual(before)
  // None of these takes longer than a moment.
  for (const sign of ['1', '.1', '/', '*', '/*', '.**', '\\](', '&#0', 'www1'])
    forPreviews({ ...byAi, kind: 'summary', markdown: `\n\n## Sources\n${sign.repeat(50_000)}` })
})

test('calls nobody in Mattermost, and says when its webhook is gone', async () => {
  const { json } = await (await chat('mattermost')).send({
    text: 'Hello @all and (@here), see https://medium.example/@ada or mail a@b.example',
  })
  expect(json.text).toContain(
    '@\u200ball and (@\u200bhere), see https://medium.example/@ada or mail a@b.example',
  )
  for (const answer of [
    [400, { message: 'Failed to handle the payload for incoming webhook abc123.' }],
    [500, { success: false, error: 'Internal Server Error' }],
  ]) {
    const error = await (await chat('mattermost', { 'POST ': answer })).send().catch((e) => e)
    expect(error.message).toContain('did not accept this webhook')
    expect(error.message).not.toContain('abc123')
  }
  await expect(
    (await chat('mattermost', { 'POST ': [400, { message: 'Too long.' }] })).send(),
  ).rejects.toThrow('Too long.')
})

test('links the title in Nextcloud Talk', async () => {
  const { json } = await (await chat('nextcloud-talk')).send()
  expect(json.message).toMatch(/^\*\*\[One\]\(https:\/\/site\.example\/a\)\*\*/)
})

test('says when a phone cannot receive anything', async () => {
  const pushover = connect('pushover', {
    pushover: { status: 1, info: 'no active devices to send to' },
  })
  await expect(pushover.send()).rejects.toThrow('sign in')

  const bark = connect('bark', { bark: [500, { message: 'push failed: BadDeviceToken' }] })
  await bark.prepare({ url: 'https://me:p%40ss@bark.example/sub//abcdefgh1234/' })
  await expect(bark.send(summary)).rejects.toThrow('Copy the address from the app again')
  expect(bark.sent[0]).toMatchObject({
    url: 'https://bark.example/sub/push',
    headers: { Authorization: `Basic ${btoa('me:p@ss')}` },
    json: { device_key: 'abcdefgh1234', url: 'https://flug.example/#/summaries/a1' },
  })

  const gotify = connect('gotify', {
    gotify: [400, { error: 'Bad Request', errorDescription: 'appid is required' }],
  })
  await gotify.prepare({ url: 'https://gotify.example/#/applications' })
  await expect(gotify.send()).rejects.toThrow('appid is required')
  expect(gotify.sent[0]?.url).toBe('https://gotify.example/message')
})

test('knows the phones of Home Assistant', async () => {
  const url = 'http://homeassistant.local:8123/profile/security'
  const home = (...names: string[]) => ({
    'GET ': [
      { domain: 'light', services: { turn_on: {} } },
      { domain: 'notify', services: Object.fromEntries(names.map((name) => [name, {}])) },
    ],
  })
  const service = 'notify.Pixel_8'
  await expect(
    connect('home-assistant', home('notify')).prepare({ url, service: 'notify' }),
  ).rejects.toThrow('has no phone to notify')
  await expect(
    connect('home-assistant', home('notify', 'mobile_app_pixel_8')).prepare({ url, service }),
  ).rejects.toThrow('Enter one of these: notify, mobile_app_pixel_8.')

  // One phone of two is away. Another try would ring the other one again.
  const away = (ids: string) => ({
    ...home('notify', 'mobile_app_one', 'mobile_app_two'),
    'POST ': [500, { message: `Device(s) with webhook id(s) ${ids} not connected to local push` }],
  })
  const one = connect('home-assistant', away('a1'))
  await one.prepare({ url, service: 'notify' })
  await one.send()
  expect(one.sent[1]?.url).toBe('http://homeassistant.local:8123/api/services/notify/notify')
  const both = connect('home-assistant', away('a1, b2'))
  await both.prepare({ url, service: 'notify' })
  await expect(both.send()).rejects.toThrow('not connected')
})

test('sends to Apprise and not to the page of its settings', async () => {
  const apprise = connect('apprise')
  await apprise.prepare({ url: 'http://me:secret@apprise.local:8000/cfg/flugpost' })
  const { url, headers, json } = await apprise.send({ text: 'Use <dialog> and *args.' })
  expect(url).toBe('http://apprise.local:8000/notify/flugpost')
  expect(headers.Authorization).toBe(`Basic ${btoa('me:secret')}`)
  expect(json).toMatchObject({ format: 'text', body: expect.stringContaining('<dialog>') })
  expect((await apprise.send(summary)).json.format).toBe('markdown')
  await expect(apprise.prepare({ url: 'http://apprise.local:8000' })).rejects.toThrow('/notify/')
})
