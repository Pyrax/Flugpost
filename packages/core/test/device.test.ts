import { expect, test } from 'vitest'
import type { DeviceAi, DeviceAnswer, DeviceState } from '../src/ai/device.ts'
import { languageOf } from '../src/ai/language.ts'
import { splitText } from '../src/ai/rewrite.ts'
import type { Host } from '../src/index.ts'
import { fakeAi, type Item, rss, setup } from './setup.ts'

const feed = 'https://alpha.example/feed'

/** A phone with an AI that answers like `reply`. */
async function withPhone(
  reply: (text: string, system: string) => string | DeviceAnswer | Promise<DeviceAnswer>,
  items: Item[] = [{ title: 'You will not believe this phone' }, { title: 'Budget passes' }],
  host: Partial<Host> = {},
) {
  const now: DeviceState = { state: 'ready', isAwake: true }
  const asked: { system: string; text: string }[] = []
  const lights: boolean[] = []
  const deviceAi: DeviceAi = {
    provider: 'gemini-nano',
    look: async () => ({ ...now }),
    load: async () => {
      now.state = 'loading'
    },
    async stayAwake(on) {
      lights.push(on)
    },
    async ask({ system, text }) {
      asked.push({ system, text })
      const answer = await reply(text, system)
      return typeof answer === 'string' ? { text: answer } : answer
    },
  }
  const world = await setup({ [feed]: rss('Alpha', items) }, { kind: 'phone', deviceAi, ...host })
  await world.client.call('feeds.add', { url: feed })
  await world.client.call('settings.update', { digests: { daily: false } })
  return { ...world, now, asked, lights }
}

const titled = (title: string | null, summary: string | null = null) =>
  `\`\`\`json\n${JSON.stringify([{ id: 'a0', title, summary, reason: null }])}\n\`\`\``

test('says whether the phone has an AI, and lets it load its model', async () => {
  const none = await setup({}, { kind: 'phone' })
  expect(await none.client.call('ai.device', {})).toEqual({ device: null })
  await expect(none.client.call('ai.useDevice', {})).rejects.toThrow('not available here')

  const { client, now } = await withPhone(() => '')
  now.state = 'never'
  expect((await client.call('ai.device', {})).device).toMatchObject({
    name: 'Gemini Nano',
    state: 'never',
  })
  await expect(client.call('ai.useDevice', {})).rejects.toThrow('not ready')
  expect((await client.call('ai.state', {})).ready).toEqual({})

  now.state = 'missing'
  await client.call('ai.useDevice', {})
  Object.assign(now, { loaded: 1, total: 4 })
  const { device } = await client.call('ai.device', {})
  expect(device).toMatchObject({ state: 'loading', progress: 0.25 })
  expect(device?.connection).toBeTruthy()

  // Twice is once. It writes texts and is never the assistant.
  now.state = 'ready'
  await client.call('ai.useDevice', {})
  const { own, providers } = await client.call('ai.state', {})
  expect(own.connections).toHaveLength(1)
  expect(Object.keys(own.roles)).toEqual(['texts'])
  expect(providers.map(({ id }) => id)).not.toContain('gemini-nano')
  await expect(
    client.call('ai.assign', { role: 'chat', connection: device?.connection }),
  ).rejects.toThrow('too small')
  await client.call('ai.disconnect', { id: device?.connection ?? '' })
  expect((await client.call('ai.device', {})).device?.connection).toBeUndefined()
})

test('gives the texts back to who wrote them before the phone did', async () => {
  const { fetch } = fakeAi(() => 'ready')
  const { client, now } = await withPhone(() => '', [], { fetch })
  const connect = () => client.call('ai.connect', { provider: 'mistral', key: 'k' })
  const texts = async () => (await client.call('ai.state', {})).ready.texts?.connection
  const phone = async () => (await client.call('ai.device', {})).device?.connection ?? ''

  // The other AI was there first, or came later.
  const first = await connect()
  await client.call('ai.useDevice', {})
  expect(await texts()).toBe(await phone())
  await client.call('ai.disconnect', { id: await phone() })
  expect(await texts()).toBe(first.id)
  await client.call('ai.useDevice', {})
  await client.call('ai.disconnect', { id: first.id })
  const second = await connect()
  expect(await texts()).toBe(await phone())
  await client.call('ai.disconnect', { id: await phone() })
  expect(await texts()).toBe(second.id)

  // Loading the model again changes no choice. The switch is off when the phone has nothing to do.
  await client.call('ai.useDevice', {})
  const connection = await phone()
  await client.call('ai.assign', { role: 'decisions', connection })
  await client.call('ai.assign', { role: 'texts', connection: second.id })
  now.state = 'missing'
  await client.call('ai.useDevice', {})
  expect(await texts()).toBe(second.id)
  await client.call('ai.assign', { role: 'decisions' })
  expect(await phone()).toBe('')
  now.state = 'ready'
  await client.call('ai.useDevice', {})
  expect(await texts()).toBe(connection)
})

test('stops nobody else when the phone cannot answer', async () => {
  const { fetch, bodies } = fakeAi(() =>
    JSON.stringify([{ id: 'a0', title: 'Phone lasts a week', summary: null }]),
  )
  const { client, engine, now, asked, pass } = await withPhone(() => 'No.', undefined, { fetch })
  const { id } = await client.call('ai.connect', { provider: 'mistral', key: 'k' })
  await client.call('ai.useDevice', {})
  const connection = (await client.call('ai.device', {})).device?.connection
  await client.call('ai.assign', { role: 'decisions', connection })
  await client.call('ai.assign', { role: 'texts', connection: id })
  now.state = 'missing'
  bodies.length = 0
  await engine.tick()
  expect(asked).toHaveLength(0)
  expect(bodies).toHaveLength(1)

  // The same when it only fails as soon as someone asks.
  const other = await withPhone(() => ({ problem: 'busy' }), undefined, { fetch })
  const cloud = await other.client.call('ai.connect', { provider: 'mistral', key: 'k' })
  await other.client.call('ai.useDevice', {})
  await other.client.call('ai.assign', {
    role: 'decisions',
    connection: (await other.client.call('ai.device', {})).device?.connection,
  })
  await other.client.call('ai.assign', { role: 'texts', connection: cloud.id })
  bodies.length = 0
  await other.engine.tick()
  expect(other.asked).toHaveLength(1)
  expect(bodies).toHaveLength(1)

  // Without the other one, the settings say what is wrong.
  await client.call('ai.disconnect', { id })
  await client.call('ai.assign', { role: 'texts', connection })
  pass(1)
  await engine.tick()
  expect((await client.call('ai.state', {})).trouble).toContain('is not ready')
})

test('says nothing when the person switches the AI off while it works', async () => {
  const phone = await withPhone(
    () => {
      void phone.client.call('ai.disconnect', { id })
      return titled('Phone lasts a week')
    },
    [1, 2, 3].map((number) => ({ title: `Title ${number}` })),
  )
  const { client, engine, asked } = phone
  await client.call('settings.update', { ai: { titles: 'always' } })
  await client.call('ai.useDevice', {})
  const id = (await client.call('ai.device', {})).device?.connection ?? ''
  await engine.tick()
  expect(asked.length).toBeLessThan(3)
  const { ready, trouble } = await client.call('ai.state', {})
  expect({ ready, trouble }).toEqual({ ready: {}, trouble: undefined })
})

test('gives a phone one article at a time, and only while the app is open', async () => {
  const { client, engine, now, asked, pass } = await withPhone((text, system) =>
    system.includes('You answer one question')
      ? text.includes('believe')
        ? 'Yes.'
        : 'No.'
      : titled('Phone battery lasts a week', 'Nobody asked for this.'),
  )
  await client.call('ai.useDevice', {})
  now.isAwake = false
  await engine.tick()
  expect(asked).toHaveLength(0)
  expect((await client.call('ai.state', {})).trouble).toBeUndefined()

  now.isAwake = true
  pass(1)
  await engine.tick()
  // Two questions about clickbait and one title.
  expect(asked).toHaveLength(3)
  expect(JSON.parse(asked[2]?.text ?? '')).toHaveLength(1)
  const { articles } = await client.call('articles.list', {})
  expect(articles.map(({ excerpt }) => excerpt)).not.toContain('Nobody asked for this.')
  expect(articles.map(({ title }) => title).sort()).toEqual([
    'Budget passes',
    'Phone battery lasts a week',
  ])
  // It costs nothing, so there is nothing to count.
  expect(await client.call('ai.state', {})).toMatchObject({ used: 0, usage: [] })
  pass(1)
  await engine.tick()
  expect(asked).toHaveLength(3)
})

test('goes on where the person left the app, and past articles the phone refuses', async () => {
  const answers: (string | DeviceAnswer)[] = [
    { problem: 'refused' },
    { problem: 'asleep' },
    titled('Two'),
  ]
  const { client, engine, asked, pass } = await withPhone(() => answers.shift() ?? 'No idea.')
  await client.call('settings.update', { ai: { titles: 'always' } })
  await client.call('ai.useDevice', {})
  await engine.tick()
  expect(asked).toHaveLength(2)
  expect((await client.call('ai.state', {})).trouble).toBeUndefined()
  pass(1)
  await engine.tick()
  expect(asked).toHaveLength(3)
  expect(asked[2]?.text).toBe(asked[1]?.text)
  pass(1)
  await engine.tick()
  expect(asked).toHaveLength(3)
})

test('answers the question of an alert for each article alone', async () => {
  const { client, engine, pages, pass, asked } = await withPhone(
    (text, system) =>
      system.includes('You prepare news') ? titled(null) : text.includes('Recall') ? 'Yes.' : 'No.',
    [{ title: 'Old car' }],
  )
  await client.call('ai.useDevice', {})
  await client.call('rules.save', {
    kind: 'alert',
    name: 'Recalls',
    spec: { question: 'Is a product recalled?' },
  })
  pass(120)
  pages[feed] = rss('Alpha', [
    { title: 'Recall of a car', age: -2 },
    { title: 'New car', age: -2 },
  ])
  await engine.tick()
  expect((await client.call('notices.list', {})).map(({ title }) => title)).toEqual([
    'Recall of a car',
  ])
  expect(asked.filter(({ text }) => text.includes('Recall') && text.includes('New car'))).toEqual(
    [],
  )
})

test('lets an alert through when the phone gives no clear answer', async () => {
  const says: [string, string | DeviceAnswer][] = [
    ['Yes, but', { text: 'Yes, because the', isCut: true }],
    ['Attack', { problem: 'refused' }],
    ['Rückruf', 'Ja.'],
    ['Garden', { text: 'No, it does not say yes', isCut: true }],
  ]
  const { client, engine, pages, pass } = await withPhone(
    (text, system) =>
      system.includes('You prepare news')
        ? titled(null)
        : (says.find(([title]) => text.startsWith(title))?.[1] ?? 'No.'),
    [{ title: 'Old' }],
  )
  await client.call('ai.useDevice', {})
  await client.call('rules.save', { kind: 'alert', name: 'A', spec: { question: 'Is it?' } })
  pass(120)
  pages[feed] = rss(
    'Alpha',
    says.map(([title]) => ({ title, age: -2 })),
  )
  await engine.tick()
  const notices = await client.call('notices.list', {})
  // What the phone refused is listed. Nothing else speaks for it, so it takes the place of no other alert.
  expect(notices.map(({ title, status }) => `${title}: ${status}`).sort()).toEqual([
    'Attack: unsure',
    'Rückruf: new',
    'Yes, but: new',
  ])
})

test('leaves articles in the wanted language alone, also when the feed does not name it', async () => {
  const { client, engine, asked } = await withPhone(
    () => 'No.',
    [
      {
        title: 'Bahn sperrt die Strecke nach Hannover',
        text: 'Die Bahn sperrt die Strecke für zehn Wochen und das ist nicht das erste Mal.',
      },
    ],
  )
  await client.call('settings.update', { ai: { language: 'German' } })
  await client.call('ai.useDevice', {})
  await engine.tick()
  // Only whether the title is clickbait.
  expect(asked).toHaveLength(1)
  expect(asked[0]?.system).toContain('clickbait')
  // A larger AI on another device may still improve what the small one left alone.
  const snapshot = await client.call('data.export', {})
  expect(JSON.stringify(snapshot)).not.toContain('Gemini Nano')
  const [{ id = '', title = '' } = {}] = (await client.call('articles.list', {})).articles
  const better = { id, title: 'Kürzer', excerpt: null, reason: null, model: 'large', prompt: 'p' }
  const written = {
    ...better,
    content: null,
    contentModel: null,
    contentPrompt: null,
    createdAt: 1,
  }
  expect(title).toContain('Bahn sperrt')
  await client.call('data.import', { data: { ...snapshot, aiTexts: [written] } })
  expect((await client.call('articles.list', {})).articles[0]?.title).toBe('Kürzer')
})

const paragraph = `<p>${'A sentence about the sea. '.repeat(100)}</p>`

test('goes on with an article where the phone fell asleep, and keeps the screen on', async () => {
  const { fetch, bodies } = fakeAi(() => '{"title": "The sea", "text": "All by the large one."}')
  const answers: DeviceAnswer[] = [{ text: 'One.' }, { problem: 'asleep' }, { text: 'Short.' }]
  let during = async () => {}
  const { client, asked, lights } = await withPhone(
    async () => {
      await during()
      return answers.shift() ?? { text: 'Two.' }
    },
    [{ title: 'The sea', text: paragraph.repeat(2) }, { title: 'A fish' }],
    { fetch },
  )
  const { id: large } = await client.call('ai.connect', { provider: 'mistral', key: 'k' })
  await client.call('ai.useDevice', {})
  const { articles } = await client.call('articles.list', {})
  const rewrite = async (title: string) => {
    const id = articles.find((article) => article.title === title)?.id ?? ''
    return (await client.call('articles.rewrite', { id, style: 'simplify' })).change
  }
  await expect(rewrite('The sea')).rejects.toThrow('while Flugpost is open')
  expect((await rewrite('A fish'))?.content).toBe('Short.')
  expect((await rewrite('The sea'))?.content).toBe('One.\n\nTwo.')
  expect(asked).toHaveLength(4)

  // It goes dark only after the last of them.
  lights.length = 0
  await Promise.all([rewrite('The sea'), rewrite('A fish')])
  expect(lights).toEqual([true, true, true, false])

  // Whoever chooses another AI in the middle of it gets everything from that one.
  bodies.length = 0
  during = async () => {
    await client.call('ai.assign', { role: 'texts', connection: large })
  }
  const change = await rewrite('The sea')
  expect(change?.content).toBe('All by the large one.')
  expect(change?.contentModel).not.toBe('Gemini Nano')
  expect(bodies.at(-1).messages.at(-1).content.length).toBeGreaterThan(5000)
})

test('rewrites an article in parts, and says when it is too long', async () => {
  const { client, asked } = await withPhone(
    (text, system) =>
      system.includes('Say this title')
        ? '**“Das Meer”**'
        : `\`\`\`markdown\nTeil mit ${text.length} Zeichen.\n\`\`\``,
    [
      { title: 'The sea', text: paragraph.repeat(3) },
      { title: 'The ocean', text: paragraph.repeat(12), age: 2 },
    ],
  )
  await client.call('ai.useDevice', {})
  const { articles } = await client.call('articles.list', {})
  const rewrite = (title: string, style: 'translate' | 'points') =>
    client.call('articles.rewrite', {
      id: articles.find((article) => article.title === title)?.id ?? '',
      style,
      language: 'German',
    })
  const { title, change } = await rewrite('The sea', 'translate')
  expect(title).toBe('Das Meer')
  expect(change?.content?.split('\n\n')).toHaveLength(3)
  expect(change?.model).toBe('Gemini Nano')
  expect(asked.every(({ text }) => text.length <= 4000)).toBe(true)
  expect(asked.at(-1)?.system).toContain('Write in German.')
  const points = await rewrite('The sea', 'points')
  expect(asked.at(-1)?.system).toContain('at most 3 short')
  expect([change?.style, points.change?.style]).toEqual(['translate', 'points'])
  await expect(rewrite('The ocean', 'translate')).rejects.toThrow('too long for the AI')
})

test('splits a text between paragraphs and sentences', () => {
  expect(splitText('one\ntwo\nthree', 7)).toEqual(['one\ntwo', 'three'])
  expect(splitText('One two. Three four. Five', 12)).toEqual(['One two.', 'Three four.', 'Five'])
  expect(splitText('abcdefgh', 3)).toEqual(['abc', 'def', 'gh'])
  expect(splitText('', 3)).toEqual([])
})

test('takes no apology for an article, and leaves the marks around a part of a title', async () => {
  const text = 'Der Kanzler hat die Pläne der Opposition nicht für gut befunden. '.repeat(9)
  const answers = [
    '„Das ist falsch“, sagt Merz',
    'Das ist der Text.',
    'Sorry, I can’t help with that.',
  ]
  const { client, asked } = await withPhone(() => answers.shift() ?? '', [{ title: 'Merz', text }])
  await client.call('settings.update', { ai: { titles: 'never' } })
  await client.call('ai.useDevice', {})
  const id = (await client.call('articles.list', {})).articles[0]?.id ?? ''
  const { title } = await client.call('articles.rewrite', {
    id,
    style: 'translate',
    language: 'German',
  })
  expect(title).toBe('„Das ist falsch“, sagt Merz')
  await expect(client.call('articles.rewrite', { id, style: 'shorten' })).rejects.toThrow(
    'does not want to answer',
  )
  // Nobody has said that it is German, but a small model has to be told.
  expect(asked.at(-1)?.system).toContain('Write in German.')
})

test('knows the language of a few sentences, or says nothing', () => {
  for (const [code, text] of [
    ['en', 'Bristol closes its oldest pool after cracks are found in the roof of the building.'],
    ['de', 'Die Bahn sperrt die Strecke zwischen Hamburg und Hannover bis zum 10. Juli.'],
    [
      'fr',
      'La Bourse de Paris termine en baisse, car les rendements de la dette de l’État montent.',
    ],
    ['es', 'El Real Madrid gana en Sevilla con un gol en el minuto 90 y se coloca a tres puntos.'],
    ['da', 'Politiet leder efter en mand, der er forsvundet fra sit hjem. Der er indsat hunde.'],
    ['sv', 'Tre personer har förts till sjukhus efter en olycka, och de som ska norrut får vänta.'],
    ['nl', 'Het kabinet wil dat de prijzen van de energie dalen, maar het is niet klaar.'],
    [null, 'Update dringend empfohlen'],
    [null, 'Regeringen föreslår sänkta skatter för hushållen före sommaren.'],
  ])
    expect(languageOf(text ?? '')).toBe(code)
  // What a feed declares is wrong now and then. Croatian looks like Czech from here, so it is believed.
  expect(languageOf('Die Bahn sperrt die Strecke und das ist nicht gut.', 'en-US')).toBe('de')
  expect(languageOf('Vlada je na sjednici za to da se to sve više ne radi.', 'hr')).toBe('hr')
})
