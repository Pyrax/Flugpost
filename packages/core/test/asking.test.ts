import { expect, test } from 'vitest'
import { describeCommands, type Pending } from '../src/index.ts'
import { fakeAi, rss, setup } from './setup.ts'

const address = (name: string) => `https://${name.toLowerCase()}.example/feed`

type Reply = Parameters<typeof fakeAi>[0]
type Run = [command: string, input: object]
const calls = (...runs: Run[]) =>
  runs.map(([command, input]) => ({ name: 'run', input: { command, input } }))

/** Someone who follows these feeds and has an assistant that answers with the next reply each time. */
async function withAssistant(names: string[], ...replies: (Run[] | string | Reply)[]) {
  const ai = fakeAi((body, url) => {
    const reply = replies.shift() ?? 'Done.'
    if (typeof reply === 'function') return reply(body, url)
    return typeof reply === 'string' ? reply : calls(...reply)
  })
  const pages = Object.fromEntries(
    names.map((name) => [address(name), rss(name, [{ title: `News of ${name}` }])]),
  )
  const world = await setup(pages, { fetch: ai.fetch })
  const { client } = world
  const ids: Record<string, string> = {}
  for (const name of names) ids[name] = (await client.call('feeds.add', { url: address(name) })).id
  await client.call('ai.connect', {
    provider: 'custom',
    baseUrl: 'https://ai.example/v1',
    key: 'k',
  })
  const read = async (chatId: string) => (await client.call('chat.get', { id: chatId })).messages
  return {
    ...world,
    ...ai,
    ids,
    replies,
    read,
    /** Sends a message and returns what the assistant asks then. */
    async ask(text = 'Please'): Promise<{ chatId: string; questions: Pending[] }> {
      const { chatId } = await client.call('chat.send', { text })
      return { chatId, questions: (await read(chatId)).at(-1)?.pending ?? [] }
    },
    allow: (chatId: string, questions: Pending[]) =>
      client.call('chat.confirm', { chatId, callIds: questions.map(({ callId }) => callId) }),
    /** The folders with the names of their feeds. */
    async folders() {
      const { feeds, folders } = await client.call('feeds.list', {})
      return folders.map(({ id, name }) => [
        name,
        ...feeds.filter(({ folderId }) => folderId === id).map(({ title }) => title),
      ])
    },
  }
}

test('asks before everything that changes something, also when a command is new', () => {
  const all = describeCommands()
  // Flugpost does these by itself all day. Whatever joins them can be started by an article.
  expect(
    all.filter(({ effect, asks }) => effect !== 'read' && !asks).map(({ name }) => name),
  ).toEqual(['articles.loadFull', 'feeds.refresh', 'sync.now'])
  expect(
    all.filter(({ effect, asks }) => effect === 'read' && asks).map(({ name }) => name),
  ).toEqual(['feeds.export'])
})

test('puts several feeds into a new folder after one question', async () => {
  const world = await withAssistant(['Alpha', 'Beta', 'Gamma'])
  const { ids, replies, client, ask, allow, folders } = world
  await client.call('feeds.move', { ids: [ids.Beta ?? ''], folder: 'News' })
  replies.push([['feeds.move', { ids: [ids.Alpha, ids.Beta], folder: 'Rarely updated' }]])
  const { chatId, questions } = await ask()
  expect(questions).toMatchObject([
    {
      name: 'feeds.move',
      names: { [ids.Alpha ?? '']: 'Alpha', [ids.Beta ?? '']: 'Beta' },
      before: { [ids.Beta ?? '']: 'News' },
      isNewFolder: true,
    },
  ])
  expect(await folders()).toEqual([['News', 'Beta']])

  await allow(chatId, questions)
  expect(await folders()).toEqual([['News'], ['Rarely updated', 'Alpha', 'Beta']])

  // The same name in other letters is the same folder.
  replies.push([
    ['feeds.move', { ids: [ids.Gamma], folder: 'rarely Updated' }],
    ['feeds.move', { ids: [ids.Alpha], folder: '' }],
  ])
  const next = await ask()
  expect(next.questions.map(({ isNewFolder }) => isNewFolder)).toEqual([false, undefined])
  await allow(next.chatId, next.questions)
  expect(await folders()).toEqual([['News'], ['Rarely updated', 'Beta', 'Gamma']])

  // Nor is a folder new that gets this name in the same answer.
  const { folders: known } = await client.call('feeds.list', {})
  replies.push([
    ['folders.update', { id: known[0]?.id, name: 'Letters' }],
    ['feeds.move', { ids: [ids.Alpha], folder: 'letters' }],
    ['packages.follow', { packages: [{ kind: 'npm', name: 'react' }] }],
  ])
  expect((await ask()).questions).toMatchObject([
    {},
    { isNewFolder: false },
    { input: { folder: 'Releases' }, isNewFolder: true },
  ])
})

test('subscribes to a feed and puts it into a folder by its name', async () => {
  const { client, pages, folders } = await withAssistant(['Alpha'])
  pages[address('Delta')] = rss('Delta', [{ title: 'One' }])
  await client.call('feeds.add', { url: address('Delta'), folder: 'Greek' })
  await client.call('feeds.add', { url: address('Alpha'), folder: 'greek' })
  // A feed that is there already stays where the person has it.
  expect(await folders()).toEqual([['Greek', 'Delta']])
  await expect(
    client.call('feeds.add', { url: 'nothing.example', folder: 'Empty' }),
  ).rejects.toThrow()
  expect(await folders()).toHaveLength(1)
})

test('asks about a task as a whole, and not before all of it can work', async () => {
  const { ids, replies, client, ask, allow, read, bodies, folders } = await withAssistant(['Alpha'])
  const move: Run = ['feeds.move', { ids: [ids.Alpha], folder: 'Tech' }]
  for (const wrong of [
    ['feeds.update', { id: 'made-up', title: 'Beta' }],
    ['settings.update', { darkMode: true }],
    ['settings.update', { mode: 'black' }],
    ['folders.create', { name: 'Tech' }],
  ] satisfies Run[]) {
    replies.push([move, wrong], [move, ['settings.update', { mode: 'dark' }]], 'All done.')
    const { chatId, questions } = await ask()
    expect(questions).toMatchObject([
      { name: 'feeds.move' },
      { name: 'settings.update', input: { mode: 'dark' }, before: { mode: 'system' } },
    ])
    expect(await folders()).toEqual([])
    const [first, second] = bodies.at(-1).messages.slice(-2)
    expect(first.content).toContain('the person was not asked yet')
    expect(second.content).toMatch(
      /no field darkMode|not valid|has the id made-up|no command named/,
    )
    // What was only held back is nothing that a person has to know.
    const steps = (await read(chatId)).flatMap(({ steps }) => steps)
    expect(steps.map(({ name, failed }) => [name, failed])).toEqual([[wrong[0], 'problem']])

    await client.call('chat.confirm', { chatId, callIds: [] })
    expect(await folders()).toEqual([])
  }
  replies.push([move])
  const { chatId, questions } = await ask()
  await allow(chatId, questions)
  expect(await folders()).toEqual([['Tech', 'Alpha']])
})

test('says what a change replaces, with names instead of ids', async () => {
  const { ids, replies, client, ask } = await withAssistant(['Alpha'])
  const { id: tech } = await client.call('folders.add', { name: 'Tech' })
  const rule = { kind: 'alert' as const, name: 'Flaws', spec: { terms: ['CVE'] } }
  const { id } = await client.call('rules.save', rule)
  replies.push([
    ['feeds.update', { id: ids.Alpha, title: 'First', folderId: tech }],
    ['folders.update', { id: tech, options: { ai: { titles: 'always' } } }],
    ['rules.save', { ...rule, id, spec: { terms: ['CVE', 'exploit'], folders: [tech] } }],
    ['settings.update', { digests: { topics: ['Space'] }, keepDays: 30 }],
  ])
  const { questions } = await ask()
  expect(questions.map(({ before }) => before)).toEqual([
    { id: ids.Alpha, title: 'Alpha', folderId: null },
    { id: tech, options: { ai: { titles: null } } },
    { ...rule, id, spec: { terms: ['CVE'], folders: [], feeds: [] } },
    { digests: { topics: [] }, keepDays: 90 },
  ])
  expect(questions[2]?.names).toEqual({ [id]: 'Flaws', [tech]: 'Tech' })
})

test('says which one of two feeds with the same name is meant', async () => {
  const { ids, replies, client, ask } = await withAssistant(['Alpha', 'Beta', 'Gamma'])
  const names = async (id = '') => {
    replies.push([['feeds.remove', { id }]])
    return (await ask()).questions.flatMap(({ names }) => Object.values(names ?? {}))
  }
  await client.call('feeds.update', { id: ids.Beta ?? '', title: 'alpha' })
  expect(await names(ids.Alpha)).toEqual(['Alpha (alpha.example)'])
  expect(await names(ids.Beta)).toEqual(['alpha (beta.example)'])
  expect(await names(ids.Gamma)).toEqual(['Gamma'])
})

test('keeps what the assistant leaves out when it changes a rule', async () => {
  const { client, replies, bodies, ask, allow } = await withAssistant(['Alpha'])
  const { id: tech } = await client.call('folders.add', { name: 'Tech' })
  const spec = { terms: ['CVE'], match: 'all' as const, folders: [tech], question: 'Is it bad?' }
  const rule = { kind: 'mute' as const, name: 'Flaws', enabled: false }
  const { id } = await client.call('rules.save', { ...rule, spec: { ...spec, maxPerDay: 7 } })
  replies.push(
    [['rules.list', {}]],
    [['rules.save', { id, spec: { terms: ['CVE', 'exploit'] } }]],
    'Done.',
  )
  const { chatId, questions } = await ask()
  expect(JSON.parse(bodies.at(-1).messages.at(-1).content)).toMatchObject([{ enabled: false }])
  await allow(chatId, questions)
  expect(await client.call('rules.list', {})).toMatchObject([
    { ...rule, id, spec: { ...spec, terms: ['CVE', 'exploit'], maxPerDay: 7 } },
  ])

  // The folder is gone, but a rule that names it can still be changed.
  await client.call('folders.remove', { id: tech })
  replies.push([['rules.save', { id, enabled: true, spec: { folders: [tech] } }]])
  const next = await ask()
  expect(next.questions).toMatchObject([
    { input: { enabled: true }, before: { enabled: false }, names: { [tech]: 'Tech' } },
  ])
  await allow(next.chatId, [])

  // Some models fill every field, so an empty id stands for something new.
  const coffee = { id: '', kind: 'alert' as const, name: 'Coffee', spec: { terms: ['coffee'] } }
  replies.push([
    ['rules.save', coffee],
    ['rules.save', { ...coffee, name: 'Tea', spec: { terms: ['tea'] } }],
  ])
  const two = await ask()
  await allow(two.chatId, two.questions)
  const names = (await client.call('rules.list', {})).map(({ name }) => name)
  expect(names.sort()).toEqual(['Coffee', 'Flaws', 'Tea'])

  await client.call('rules.save', { id, spec: { question: '' } })
  const rules = await client.call('rules.list', {})
  expect(rules.find((one) => one.id === id)?.spec.question).toBe('')
  await expect(client.call('rules.save', { name: 'New' })).rejects.toThrow('needs a kind')
})

test('asks nothing that would do nothing, and tells the assistant why', async () => {
  const { ids, client, engine, pages, replies, bodies, ask } = await withAssistant(['Alpha'])
  const { id: tech } = await client.call('folders.add', { name: 'Tech' })
  pages[address('Beta')] = rss('Beta', [{ title: 'Only for Eve' }])
  const eve = engine.client('eve', 'member')
  await eve.call('feeds.add', { url: address('Beta') })
  const foreign = (await eve.call('articles.list', {})).articles[0]?.id
  const run = (input: unknown) => () => [{ name: 'run', input }]
  // Services end an answer that gets too long in the middle.
  const cut = { id: 'c', function: { name: 'run', arguments: '{"command": "feeds.mo' } }
  const cutOff = { choices: [{ message: { tool_calls: [cut] } }] }
  const wrong: [reply: Run[] | Reply, reason: string][] = [
    [[['folders.remove', { id: ids.Alpha }]], 'None of the folders has the id'],
    [[['rules.save', { id: ids.Alpha, enabled: true }]], 'None of the rules has the id'],
    [[['feeds.update', { id: ids.Alpha, folderId: ids.Alpha }]], 'None of the folders has the id'],
    [[['articles.mark', { ids: [foreign], read: true }]], 'None of the articles has the id'],
    [[['settings.update', { mode: 'system' }]], 'would change nothing'],
    [[['settings.update', {}]], 'would change nothing'],
    [[['settings.update', { theme: 'Night market' }]], 'No theme here has this id'],
    [[['feeds.move', { ids: [ids.Alpha], folder: '' }]], 'would change nothing'],
    [[['articles.mark', { ids: [ids.Alpha] }]], 'Set read or bookmarked'],
    [[['rules.save', { kind: 'mute', name: 'All', spec: {} }]], 'Add at least one word'],
    [run({ command: 'settings.update', input: "{mode: 'dark'}" }), 'not valid JSON'],
    [() => cutOff, 'send only a part of the changes now'],
    [run({ command: { name: 'feeds.list' } }), 'no command named'],
  ]
  for (const [reply, reason] of wrong) {
    replies.push(reply, 'Oh.')
    expect((await ask()).questions).toEqual([])
    expect(bodies.at(-1).messages.at(-1).content).toContain(reason)
  }
  // Fields beside the input count as well, and the question shows them the way they are used.
  replies.push(run({ command: 'folders.update', id: tech, name: ' Space ' }))
  expect((await ask()).questions).toMatchObject([
    { input: { id: tech, name: 'Space' }, before: { name: 'Tech' }, names: { [tech]: 'Tech' } },
  ])
})

test('tells the assistant why a list is empty or not the one it wanted', async () => {
  const { ids, engine, client, replies, bodies, ask } = await withAssistant(['Alpha'])
  await client.call('feeds.move', { ids: [ids.Alpha ?? ''], folder: 'Science & Tech' })
  await client.call('settings.update', {
    timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone,
  })
  replies.push([['articles.list', {}]], 'One.')
  await ask()
  const heard = JSON.parse(bodies.at(-1).messages.at(-1).content).articles[0].publishedAt
  const wrong: [reply: Run, reason: string][] = [
    [['articles.list', { search: 'climate' }], 'There is no field search'],
    [['articles.list', { folderId: 'Tech' }], 'None of the folders has the id Tech'],
    [['articles.countUnread', { feedId: 'Alpha' }], 'None of the feeds has the id Alpha'],
    [['articles.list', { query: 'folder:Sports' }], 'There is no folder called “Sports”'],
    [['articles.list', { query: 'news after:lastweek' }], 'Write a date such as'],
    [['articles.list', { query: 'folder:"science & TECH" after:2026-12-01' }], '"title"'],
    [['articles.list', { feedId: ids.Alpha }], '"title"'],
    // The assistant puts a time that it was told into its next search.
    [['articles.list', { query: `after:${heard}` }], '"title"'],
  ]
  for (const [reply, answer] of wrong) {
    replies.push([reply], 'Oh.')
    await ask()
    expect(bodies.at(-1).messages.at(-1).content).toContain(answer)
  }

  // The id of a feed is made from its address, so nobody may learn this way what others here follow.
  const eve = { userId: 'eve', role: 'member', isAi: true } as const
  const search = engine.call(eve, 'articles.list', { feedId: ids.Alpha })
  await expect(search).rejects.toThrow('None of the feeds has the id')
})

test('tells the assistant times as the person sees them, and what undoes a change as it is', async () => {
  const { client, replies, bodies, ask, allow } = await withAssistant(['Alpha'])
  await client.call('settings.update', { timeZone: 'Asia/Tokyo' })
  const id = (await client.call('articles.list', {})).articles[0]?.id ?? ''
  const heard = () => bodies.at(-1).messages.at(-1).content as string
  // It came an hour before noon in London.
  for (const [command, input] of [
    ['articles.list', {}],
    ['articles.get', { id }],
  ] satisfies Run[]) {
    replies.push([[command, input]], 'It came at eight.')
    await ask()
    expect(JSON.stringify(JSON.parse(heard()))).toContain('"publishedAt":"2026-12-23T20:00+09:00"')
  }
  // The search may run on a server in another zone.
  for (const timeZone of ['Asia/Tokyo', 'America/New_York', 'Asia/Kathmandu', 'UTC']) {
    await client.call('settings.update', { timeZone })
    replies.push([['articles.list', {}]], 'One.')
    await ask()
    const [{ publishedAt }] = JSON.parse(heard()).articles
    const find = async (query: string) =>
      (await client.call('articles.list', { query })).articles.length
    expect([await find(`after:${publishedAt}`), await find(`before:${publishedAt}`)]).toEqual([
      1, 0,
    ])
  }

  const saved = { ids: [id], bookmarkedAt: Date.UTC(2026, 11, 1), bookmarked: true }
  await client.call('articles.mark', saved)
  replies.push([['articles.mark', { ids: [id], bookmarked: false }]], 'Removed.')
  const { chatId, questions } = await ask()
  await allow(chatId, questions)
  expect(JSON.parse(heard())).toEqual({ bookmarkedAt: saved.bookmarkedAt })
})

test('shows the assistant every service that can be connected, and says when there is nothing', async () => {
  const { client, replies, bodies, ask } = await withAssistant(['Alpha'])
  const heard = () => bodies.at(-1).messages.at(-1).content as string
  const { connectors } = await client.call('connections.catalog', {})
  // It goes to another thread, where no function can go.
  expect(structuredClone(connectors)).toHaveLength(connectors.length)
  replies.push([['connections.catalog', {}]], 'All of these.')
  await ask()
  const known = (JSON.parse(heard()) as { name: string }[]).map(({ name }) => name)
  expect(known).toEqual(connectors.map(({ name }) => name))

  replies.push([['summaries.teaser', {}]], 'None yet.')
  await ask()
  expect(heard()).toBe('There is none.')
})

test('shows the assistant every feed of someone who has hundreds', async () => {
  let seen = ''
  const { client, replies, ask } = await withAssistant(['Alpha'], [['feeds.list', {}]], (body) => {
    seen = body.messages.at(-1).content
    return 'Seen.'
  })
  const outline = (index: number) =>
    `<outline type="rss" text="Outlet ${index}" xmlUrl="https://www.outlet-${index}.example/blog/feed.xml"/>`
  await client.call('feeds.import', {
    opml: `<opml><body>${Array.from({ length: 500 }, (_, index) => outline(index)).join('')}</body></opml>`,
  })
  await client.call('folders.add', { name: 'Tech' })
  await ask()
  expect(replies).toEqual([])
  const { feeds, folders } = JSON.parse(seen)
  expect(folders).toMatchObject([{ name: 'Tech' }])
  expect(feeds).toHaveLength(501)
  expect(feeds[0]).toMatchObject({
    title: 'Alpha',
    site: 'alpha.example',
    lastArticle: '2026-12-23',
  })
})

test('tells the assistant when it gets only the beginning of an article', async () => {
  const { client, replies, bodies, ask, pages, pass } = await withAssistant(['Alpha'])
  const text = (count: number) => `<p>${'The train came late. '.repeat(count)}</p><p>The end.</p>`
  pages[address('Alpha')] = rss('Alpha', [
    { title: 'Long', text: text(4000) },
    { title: 'Short', text: text(100) },
  ])
  pass(60)
  await client.call('feeds.refresh', {})
  const { articles } = await client.call('articles.list', {})
  const read = async (title: string) => {
    const id = articles.find((article) => article.title === title)?.id
    replies.push([['articles.get', { id }]])
    await ask()
    const seen = JSON.parse(bodies.at(-1).messages.at(-1).content).text
    // The same goes for the article beside the chat.
    await client.call('chat.send', { text: 'What does it say?', articleId: id })
    expect(bodies.at(-1).messages[0].content).toContain(JSON.stringify(seen))
    return seen.slice(-300)
  }
  expect(await read('Long')).toMatch(
    /late\.\n\n\(It goes on: up to here, this is 71 % of its 84009 characters\. Read on with articles\.get, the same id and from: 59\d\d\d\. /,
  )
  expect(await read('Short')).toMatch(/late\.\n\nThe end\.$/)
})

test('tells the assistant what is switched off, and that a feed was there already', async () => {
  const { ids, client, replies, bodies, ask, allow } = await withAssistant(['Alpha'])
  await client.call('feeds.update', { id: ids.Alpha ?? '', options: { notify: false } })
  await client.call('settings.update', { sounds: false, notifications: { quiet: false } })
  const told = async (...run: Run) => {
    replies.push([run])
    const { chatId, questions } = await ask()
    if (questions.length > 0) await allow(chatId, questions)
    return JSON.parse(bodies.at(-1).messages.at(-1).content)
  }
  expect(await told('settings.get', {})).toMatchObject({
    sounds: false,
    notifications: { quiet: false },
  })
  expect(await told('feeds.list', {})).toMatchObject({ feeds: [{ options: { notify: false } }] })
  expect(await told('feeds.add', { url: address('Alpha') })).toMatchObject({ isNew: false })
  // A long list has no room for what is not so.
  expect((await told('articles.list', {})).articles[0]).not.toHaveProperty('bookmarked')
})

test('undoes that everything was marked as read, however much it was', async () => {
  const { client, pages, pass, replies, bodies, ask, allow } = await withAssistant(['Alpha'])
  const items = Array.from({ length: 1200 }, (_, index) => ({ title: `News ${index}` }))
  pages[address('Alpha')] = rss('Alpha', items)
  pass(60)
  await client.call('feeds.refresh', {})
  const { articles } = await client.call('articles.list', {})
  const [old = '', opened = '', again = ''] = articles.map(({ id }) => id)
  const unread = async () => (await client.call('feeds.list', {})).unread
  await client.call('articles.mark', { ids: [old], read: true })
  const before = await unread()
  expect(before).toBeGreaterThan(1000)

  pass(1)
  replies.push([['articles.markAllRead', {}]])
  const first = await ask()
  await allow(first.chatId, first.questions)
  expect(await unread()).toBe(0)
  const { count, at, ...rest } = JSON.parse(bodies.at(-1).messages.at(-1).content)
  expect([count, rest]).toEqual([before, {}])

  // What the person has read since then stays read.
  pass(1)
  await client.call('articles.track', { id: opened, seconds: 20 })
  await client.call('articles.mark', { ids: [again], read: true })
  replies.push([['articles.markAllRead', { undo: at }]])
  const { chatId, questions } = await ask()
  await allow(chatId, questions)
  expect(await unread()).toBe(before - 2)
  const { articles: left } = await client.call('articles.list', { ids: [old, opened, again] })
  expect(left.map(({ read }) => read)).toEqual([true, true, true])

  // A place beside it would sound as if only that was undone.
  await expect(client.call('articles.markAllRead', { undo: at, query: 'x' })).rejects.toThrow(
    'Send undo alone',
  )
  // Small models fill in what they leave out. It would mark everything, under a question about “these”.
  await expect(client.call('articles.markAllRead', { undo: 0 })).rejects.toThrow('“undo”')
})
