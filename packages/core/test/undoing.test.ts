import { expect, test } from 'vitest'
import { createSession, readSession } from '../src/accounts.ts'
import { type Client, describeCommands } from '../src/index.ts'
import { readSettings } from '../src/settings.ts'
import { fakeAi, rss, setup } from './setup.ts'

const address = (name: string) => `https://${name.toLowerCase()}.example/feed`
type Run = [command: string, input: object]

/** An empty group of choices is the same as none. */
const chosen = ({ ai, ...options }: { ai?: object }) =>
  Object.keys(ai ?? {}).length > 0 ? { ai, ...options } : options

/** Everything that the assistant can change, without the times at which it was. */
async function state(client: Client) {
  const { feeds, aside, folders } = await client.call('feeds.list', {})
  const { articles } = await client.call('articles.list', { view: 'all' })
  const { articles: bookmarks } = await client.call('articles.list', { view: 'bookmarks' })
  const notes = articles.map(async ({ id }) => (await client.call('articles.get', { id })).noteText)
  return {
    feeds: feeds.map(({ id, title, folderId, options }) => ({
      id,
      title,
      folderId,
      options: chosen(options),
    })),
    aside: aside.map(({ id }) => id),
    folders: folders.map(({ id, name, options }) => ({ id, name, options: chosen(options) })),
    // An empty question is none.
    rules: (await client.call('rules.list', {})).map(({ spec, ...rule }) => [
      rule,
      { ...spec, question: spec.question ?? '' },
    ]),
    settings: await client.call('settings.get', {}),
    articles: articles.map(({ id, title, read, bookmarked }) => [id, title, read, bookmarked]),
    bookmarks: bookmarks.map(({ id }) => id),
    notes: await Promise.all(notes),
  }
}

/** Someone with feeds, folders, rules and marks, whose assistant runs what it is given after a yes. */
async function withAssistant() {
  const replies: Run[][] = []
  const ai = fakeAi(({ tools }) => {
    // Only the assistant has some.
    if (!tools) return '{"title": "New", "text": "Other words"}'
    const runs = replies.shift()?.map(([command, input]) => ({ command, input }))
    return runs?.map((input) => ({ name: 'run', input })) ?? 'Done.'
  })
  const names = ['Alpha', 'Beta', 'Gamma']
  const pages = Object.fromEntries(
    [...names, 'Delta'].map((name) => [
      address(name),
      rss(name, [{ title: `${name} One` }, { title: `${name} Two`, age: 2 }]),
    ]),
  )
  const world = await setup(pages, { fetch: ai.fetch })
  const { client, pass } = world
  const ids: Record<string, string> = {}
  for (const name of names) ids[name] = (await client.call('feeds.add', { url: address(name) })).id
  await client.call('ai.connect', {
    provider: 'custom',
    baseUrl: 'https://ai.example/v1',
    key: 'k',
  })
  for (const name of ['Work', 'Home']) ids[name] = (await client.call('folders.add', { name })).id
  await client.call('feeds.move', { ids: [ids.Alpha ?? '', ids.Beta ?? ''], folder: 'Work' })
  ids.rule = (
    await client.call('rules.save', { kind: 'alert', name: 'Flaws', spec: { terms: ['CVE'] } })
  ).id
  const { articles } = await client.call('articles.list', {})
  for (const { id, title } of articles) ids[title] = id
  pass(1)
  await client.call('articles.mark', { ids: [ids['Beta One'] ?? ''], bookmarked: true })
  pass(1)
  await client.call('articles.mark', { ids: [ids['Beta Two'] ?? ''], bookmarked: true, read: true })
  await client.call('articles.note', { id: ids['Beta Two'] ?? '', text: 'Mine' })
  pass(1)
  const stepsOf = async (chatId: string) =>
    (await client.call('chat.get', { id: chatId })).messages.flatMap(({ steps }) => steps)
  const changeIn = async (browser: Pick<Client, 'call'>, ...runs: Run[]) => {
    replies.push(runs)
    const { chatId } = await browser.call('chat.send', { text: 'Please' })
    const { messages } = await browser.call('chat.get', { id: chatId })
    const pending = messages.at(-1)?.pending ?? []
    expect(pending).toHaveLength(runs.length)
    await browser.call('chat.confirm', { chatId, callIds: pending.map(({ callId }) => callId) })
    pass(1)
    const steps = await stepsOf(chatId)
    expect(steps.map(({ name, failed }) => [name, failed])).toEqual(
      runs.map(([name]) => [name, undefined]),
    )
    const all = steps.map(({ undo = '' }) => undo)
    return { chatId, steps, all, before: pending.map(({ before }) => before) }
  }
  return {
    ...world,
    bodies: ai.bodies,
    ids: ids as Record<string, string> & Record<'Alpha' | 'Beta' | 'Gamma' | 'Work', string>,
    stepsOf,
    /** Lets the assistant change something and returns the steps that say so. */
    change: (...runs: Run[]) => changeIn(client, ...runs),
    changeIn,
  }
}

/** Everything that can be undone, one after the other. */
const changes: Record<string, (ids: Record<string, string>) => Run[]> = {
  articles: ({ Alpha, 'Alpha One': one, 'Beta Two': two, 'Beta One': bookmark }) => [
    ['articles.mark', { ids: [one, two], read: true, bookmarked: true }],
    ['articles.mark', { ids: [two, bookmark], read: false, bookmarked: false }],
    ['articles.markAllRead', { feedId: Alpha }],
    ['articles.note', { id: one, text: 'By an AI' }],
    ['articles.note', { id: two, text: '' }],
  ],
  feeds: ({ Alpha, Beta, Gamma }) => [
    ['feeds.add', { url: address('Delta'), folder: 'Greek' }],
    ['feeds.move', { ids: [Alpha, Gamma], folder: 'New' }],
    ['feeds.move', { ids: [Alpha, Beta], folder: '' }],
    ['feeds.remove', { id: Alpha }],
    ['feeds.setAside', { id: Beta }],
    [
      'feeds.update',
      { id: Gamma, title: 'G', options: { notify: false, ai: { titles: 'never' } } },
    ],
  ],
  folders: ({ Work, Home }) => [
    ['folders.add', { name: 'Empty' }],
    ['folders.remove', { id: Work }],
    ['folders.sort', { ids: [Home, Work] }],
    ['folders.update', { id: Work, name: 'Job', options: { onHome: false } }],
  ],
  'rules and settings': ({ rule }) => [
    ['rules.save', { kind: 'mute', name: 'Quiet', spec: { terms: ['Gamma'] } }],
    ['rules.save', { id: rule, enabled: false, spec: { terms: ['CVE', 'bug'], question: 'Bad?' } }],
    ['rules.remove', { id: rule }],
    ['settings.update', { mode: 'dark', ai: { titles: 'never' }, digests: { topics: ['Space'] } }],
    ['settings.update', { ownLook: true, mode: 'dark' }],
  ],
}

test.each(Object.entries(changes))(
  'undoes what the assistant has done with %s',
  async (_, runsFor) => {
    const { client, ids, change, stepsOf, pass } = await withAssistant()
    const { Beta } = ids
    const before = await state(client)
    for (const run of runsFor(ids)) {
      const { chatId, all } = await change(run)
      expect(await state(client), run[0]).not.toEqual(before)
      expect(await client.call('chat.undo', { chatId, steps: all })).toEqual({ isWhole: true })
      expect(await state(client), run[0]).toEqual(before)
      // It is said in the chat from now on, also after the app was closed, and nothing happens a second time.
      expect(await stepsOf(chatId)).toMatchObject([{ undone: 'all' }])
      expect((await stepsOf(chatId))[0]?.undo).toBeUndefined()
      await client.call('feeds.update', { id: Beta, title: 'Other' })
      await client.call('chat.undo', { chatId, steps: all })
      await client.call('feeds.update', { id: Beta, title: '' })
      expect(await state(client), run[0]).toEqual(before)
      pass(1)
    }
  },
)

test('shows the original again, and lets a feed go that the assistant has brought back', async () => {
  const { client, ids, change } = await withAssistant()
  const [id, feed] = [ids['Alpha One'] ?? '', ids.Gamma]
  const undo = async (run: Run) => {
    const { chatId, all } = await change(run)
    const between = await state(client)
    await client.call('chat.undo', { chatId, steps: all })
    return between
  }
  const before = await state(client)
  const rewritten = await undo(['articles.rewrite', { id, style: 'translate', language: 'Latin' }])
  expect(rewritten.articles).toContainEqual([id, 'New', false, false])
  expect(await state(client)).toEqual(before)
  await client.call('articles.showOriginal', { id, original: false })
  expect(await undo(['articles.showOriginal', { id, original: true }])).toEqual(before)
  expect(await state(client)).toEqual(rewritten)

  await client.call('feeds.remove', { id: feed })
  const without = await state(client)
  expect((await undo(['feeds.restore', { id: feed }])).feeds).toHaveLength(3)
  expect(await state(client)).toEqual(without)
})

test('undoes a rewritten article also when an AI had read its title before and left it as it was', async () => {
  const { client, engine, change } = await withAssistant()
  await engine.tick()
  const before = await state(client)
  // The AI has read all of them and written one title.
  const titles = before.articles.map(([, title]) => title)
  expect(titles.filter((title) => title === 'New')).toHaveLength(1)
  const [id] = before.articles.find(([, title]) => title !== 'New') ?? []
  const { chatId, all } = await change(['articles.rewrite', { id, style: 'shorten' }])
  expect((await client.call('articles.get', { id: `${id}` })).change?.hidden).toBe(false)
  expect(await client.call('chat.undo', { chatId, steps: all })).toEqual({ isWhole: true })
  expect((await client.call('articles.get', { id: `${id}` })).change?.hidden).toBe(true)
  expect(await state(client)).toEqual(before)
})

test('an article that is gone by now holds up nothing', async () => {
  const { client, engine, ids, change } = await withAssistant()
  const [one = '', two = ''] = [ids['Beta One'], ids['Beta Two']]
  const { chatId, all } = await change(['articles.mark', { ids: [one, two], bookmarked: false }])
  await engine.system.db.run('DELETE FROM articles WHERE id = ?', [one])
  expect(await client.call('chat.undo', { chatId, steps: all })).toEqual({ isWhole: false })
  const { articles } = await client.call('articles.list', { view: 'bookmarks' })
  expect(articles.map(({ id }) => id)).toEqual([two])
})

/** The theme and the mode that all devices share, and those that are only here. */
async function withLooks() {
  const world = await withAssistant()
  const { client, engine } = world
  const lookIn = async (browser: Pick<Client, 'call'>) => {
    const { theme, mode, ownLook } = await browser.call('settings.get', {})
    return [theme, mode, ownLook]
  }
  return {
    ...world,
    lookIn,
    here: () => lookIn(client),
    async shared() {
      const { theme, mode } = await readSettings(engine.system.db, 'local')
      return [theme, mode]
    },
    undo: ({ chatId, all }: { chatId: string; all: string[] }, browser = client as Look) =>
      browser.call('chat.undo', { chatId, steps: all }),
    /** As it comes from another device. */
    chooseThere: (theme: string) =>
      engine.system.db.run(
        `INSERT INTO settings (user_id, key, value, updated_at) VALUES ('local', 'theme', json_quote(?1), 5)
          ON CONFLICT DO UPDATE SET value = json_quote(?1)`,
        [theme],
      ),
  }
}
type Look = Pick<Client, 'call'>
const again = 'changed again since then'

test('undoes a look of its own without a trace on the other devices', async () => {
  const { client, change, undo, here, shared, chooseThere } = await withLooks()
  const on = await change(['settings.update', { ownLook: true, theme: 'station', mode: 'dark' }])
  await chooseThere('nord')
  expect(await undo(on)).toEqual({ isWhole: true })
  expect(await here()).toEqual(['nord', 'system', false])

  await client.call('settings.update', { ownLook: true, theme: 'archive', textSize: 'huge' })
  const own = await client.call('settings.get', {})
  const off = await change(['settings.update', { ownLook: false }])
  expect(await here()).toEqual(['nord', 'system', false])
  await chooseThere('archive')
  expect(await undo(off)).toEqual({ isWhole: true })
  expect(await client.call('settings.get', {})).toEqual(own)
  expect(await shared()).toEqual(['archive', 'system'])

  // What was chosen since then stays, and so does the switch that keeps it here.
  await client.call('settings.update', { ownLook: false })
  const next = await change(['settings.update', { ownLook: true, mode: 'dark' }])
  await client.call('settings.update', { theme: 'station' })
  await expect(undo(next)).rejects.toThrow(again)
  expect(await here()).toEqual(['station', 'dark', true])
})

test('gives all devices their look back when one had shared its own', async () => {
  const { client, change, undo, here, shared } = await withLooks()
  await client.call('settings.update', { theme: 'nord' })
  await client.call('settings.update', { ownLook: true, theme: 'station', mode: 'dark' })
  const step = await change([
    'settings.update',
    { ownLook: false, theme: 'station', sounds: false },
  ])
  // Nothing changes on this device, but the others get another theme. So the question has to say that.
  expect(step.before).toEqual([{ ownLook: true, theme: 'nord', sounds: true }])
  expect(await shared()).toEqual(['station', 'system'])
  expect(await undo(step)).toEqual({ isWhole: true })
  expect(await shared()).toEqual(['nord', 'system'])
  expect(await here()).toEqual(['station', 'dark', true])
  expect(await client.call('settings.get', {})).toMatchObject({ sounds: true })
})

test('undoes a look where it was changed, also when the switch is another way by now', async () => {
  const { client, change, undo, here, shared } = await withLooks()
  const forAll = await change(['settings.update', { mode: 'dark' }])
  await client.call('settings.update', { ownLook: true })
  expect(await undo(forAll)).toEqual({ isWhole: true })
  expect(await shared()).toEqual(['airship', 'system'])
  expect(await here()).toEqual(['airship', 'dark', true])

  const forThis = await change(['settings.update', { mode: 'light', sounds: false }])
  await client.call('settings.update', { ownLook: false, mode: 'light' })
  expect(await undo(forThis)).toEqual({ isWhole: false })
  expect(await shared()).toEqual(['airship', 'light'])
  expect(await client.call('settings.get', {})).toMatchObject({ sounds: true })
})

test('undoes the look of the browser that had it, also in another one', async () => {
  const { engine, changeIn, undo, lookIn } = await withLooks()
  const { system } = engine
  await system.db.run("INSERT INTO users (id, name, created_at) VALUES ('local', 'Ada', 0)")
  const signIn = async (): Promise<Look & { id: string }> => {
    const token = await createSession(system, 'local', 'web', 'Browser')
    const { id = '' } = (await readSession(system, token)) ?? {}
    const who = { userId: 'local', role: 'owner', id } as const
    return { id, call: (name, input) => engine.call(who, name, input) }
  }
  const [laptop, phone] = [await signIn(), await signIn()]
  const looks = async () => [await lookIn(laptop), await lookIn(phone)]

  const on = await changeIn(phone, ['settings.update', { ownLook: true, theme: 'station' }])
  const dark = await changeIn(phone, ['settings.update', { mode: 'dark' }])
  const forAll = await changeIn(laptop, ['settings.update', { theme: 'archive', mode: 'dark' }])
  expect(await undo(dark, laptop)).toEqual({ isWhole: true })
  expect(await looks()).toEqual([
    ['archive', 'dark', false],
    ['station', 'system', true],
  ])
  expect(await undo(forAll, phone)).toEqual({ isWhole: true })
  expect(await undo(on, laptop)).toEqual({ isWhole: true })
  expect(await looks()).toEqual(Array(2).fill(['airship', 'system', false]))

  // A browser that is signed out has no look any more.
  await phone.call('settings.update', { ownLook: true, theme: 'station' })
  const off = await changeIn(phone, ['settings.update', { ownLook: false, mode: 'dark' }])
  await system.db.run('DELETE FROM sessions WHERE id = ?', [phone.id])
  expect(await undo(off, laptop)).toEqual({ isWhole: false })
  expect(await lookIn(laptop)).toEqual(['airship', 'system', false])
})

test('leaves what has changed again since then, and says so', async () => {
  const { client, ids, change, stepsOf, pass, bodies } = await withAssistant()
  const { Alpha, Beta, Gamma } = ids
  const [one = '', two = ''] = [ids['Alpha One'], ids['Alpha Two']]
  const undo = ({ chatId, all }: { chatId: string; all: string[] }) =>
    client.call('chat.undo', { chatId, steps: all })
  const again = 'This has changed again since then, so it stays as it is.'

  // The person has chosen something else by hand. One setting of two is still as the assistant left it.
  const settings = await change(['settings.update', { mode: 'dark', textSize: 'large' }])
  await client.call('settings.update', { mode: 'light' })
  expect(await undo(settings)).toEqual({ isWhole: false })
  expect(await client.call('settings.get', {})).toMatchObject({ mode: 'light', textSize: 'medium' })
  expect(await stepsOf(settings.chatId)).toMatchObject([{ undone: 'part' }])

  const note = await change(['articles.note', { id: one, text: 'By an AI' }])
  await client.call('articles.note', { id: one, text: 'By an AI, and more by me' })
  await expect(undo(note)).rejects.toThrow(again)
  expect((await client.call('articles.get', { id: one })).noteText).toContain('more by me')
  // It can still be undone when the person goes back to what the assistant wrote.
  expect(await stepsOf(note.chatId)).toEqual(note.steps)
  await client.call('articles.note', { id: one, text: 'By an AI' })
  await undo(note)
  expect((await client.call('articles.get', { id: one })).noteText).toBe('')

  // Whoever has opened an article since then has read it.
  const marks = await change(['articles.mark', { ids: [one, two], read: true }])
  await client.call('articles.track', { id: one, seconds: 20 })
  await undo(marks)
  const { articles } = await client.call('articles.list', { ids: [one, two] })
  expect(new Map(articles.map(({ id, read }) => [id, read]))).toEqual(
    new Map([
      [one, true],
      [two, false],
    ]),
  )

  const added = await change(['feeds.add', { url: address('Delta'), folder: 'Greek' }])
  const { feeds, folders } = await client.call('feeds.list', {})
  const greek = folders.find(({ name }) => name === 'Greek')?.id ?? ''
  const delta = feeds.find(({ title }) => title === 'Delta')?.id ?? ''
  await client.call('feeds.update', { id: delta, title: 'My Delta' })
  await expect(undo(added)).rejects.toThrow(again)
  await client.call('feeds.update', { id: delta, title: '' })
  // The folder that the assistant made has something else in it by now.
  await client.call('feeds.move', { ids: [Gamma], folder: 'Greek' })
  await undo(added)
  const places = async () =>
    new Map((await client.call('feeds.list', {})).feeds.map(({ id, folderId }) => [id, folderId]))
  expect([...(await places())].filter(([, folder]) => folder === greek)).toEqual([[Gamma, greek]])

  // The folder where one of these feeds was is gone, and the other one has moved on.
  const moved = await change(['feeds.move', { ids: [Alpha, Beta, Gamma], folder: '' }])
  await client.call('folders.remove', { id: greek })
  await client.call('feeds.move', { ids: [Alpha], folder: 'Home' })
  expect(await undo(moved)).toEqual({ isWhole: false })
  expect(await places()).toEqual(
    new Map([
      [Alpha, ids.Home],
      [Beta, ids.Work],
      [Gamma, null],
    ]),
  )

  // What was taken back by hand counts as undone, and the assistant hears of all this with the next question.
  const rule = await change(['rules.save', { id: ids.rule, name: 'Bugs' }])
  await client.call('rules.save', { id: ids.rule, name: 'Flaws' })
  expect(await undo(rule)).toEqual({ isWhole: true })
  pass(1)
  for (const [{ chatId }, said] of [
    [rule, 'Everything is as it was before'],
    [settings, 'except for what had changed again'],
  ] as const) {
    await client.call('chat.send', { chatId, text: 'What now?' })
    const { messages } = bodies.at(-1)
    const [result] = messages.filter(({ role }: { role: string }) => role === 'tool')
    expect(result.content).toContain(said)
    expect(JSON.stringify(messages)).not.toContain('"before"')
  }
})

test('undoes several changes one by one or all at once', async () => {
  const { client, ids, change, stepsOf } = await withAssistant()
  const { Alpha, Beta, Gamma, Work, rule } = ids
  const runs: Run[] = [
    ['folders.add', { name: 'New' }],
    ['feeds.move', { ids: [Alpha, Gamma], folder: 'New' }],
    ['feeds.update', { id: Gamma, title: 'G' }],
    ['feeds.remove', { id: Beta }],
    ['folders.remove', { id: Work }],
    ['rules.remove', { id: rule }],
    ['articles.mark', { ids: [ids['Gamma One']], read: true }],
    ['articles.mark', { ids: [ids['Gamma One']], bookmarked: true }],
  ]
  const before = await state(client)
  const { chatId, all } = await change(...runs)
  // The first of them has the others in it, so it waits for them.
  await expect(client.call('chat.undo', { chatId, steps: all.slice(0, 1) })).rejects.toThrow(
    'changed again',
  )
  await client.call('chat.undo', { chatId, steps: all.slice(3, 4) })
  const undone = (await stepsOf(chatId)).map(({ undone }) => undone)
  expect(undone).toEqual(runs.map((_, index) => (index === 3 ? 'all' : undefined)))
  expect((await state(client)).feeds.map(({ title }) => title)).toEqual(['Alpha', 'Beta', 'G'])
  expect(await client.call('chat.undo', { chatId, steps: all })).toEqual({ isWhole: true })
  expect(await state(client)).toEqual(before)
})

test('a feed that was removed and added again gets back its name and folder', async () => {
  const { client, ids, change } = await withAssistant()
  await client.call('feeds.update', { id: ids.Beta, title: 'My own name' })
  const before = await state(client)
  const { chatId, all } = await change(
    ['feeds.remove', { id: ids.Beta }],
    ['feeds.add', { url: address('Beta') }],
  )
  const { feeds } = await state(client)
  expect(feeds.find(({ id }) => id === ids.Beta)).toMatchObject({ title: 'Beta', folderId: null })
  expect(await client.call('chat.undo', { chatId, steps: all })).toEqual({ isWhole: true })
  expect(await state(client)).toEqual(before)
})

test('tells apart what was marked in one answer', async () => {
  const { client, ids, change } = await withAssistant()
  const { Alpha, Gamma, 'Alpha One': one = '', 'Alpha Two': two = '' } = ids
  const before = await state(client)
  const unread = async () => (await client.call('feeds.list', {})).feeds.map(({ unread }) => unread)
  expect(await unread()).toEqual([2, 1, 2])
  const { chatId, all } = await change(
    ['articles.markAllRead', { feedId: Alpha }],
    ['articles.markAllRead', { feedId: Gamma }],
  )
  expect(await unread()).toEqual([0, 1, 0])
  await client.call('chat.undo', { chatId, steps: all.slice(0, 1) })
  expect(await unread()).toEqual([2, 1, 0])
  await client.call('chat.undo', { chatId, steps: all.slice(1) })
  expect(await state(client)).toEqual(before)

  // All but one of them, and one that is unread again after it was read.
  for (const runs of [
    [
      ['articles.markAllRead', { feedId: Alpha }],
      ['articles.mark', { ids: [one], read: false }],
    ],
    [
      ['articles.mark', { ids: [one, two], read: true }],
      ['articles.mark', { ids: [one], read: false }],
      ['articles.mark', { ids: [one], read: true }],
    ],
  ] satisfies Run[][]) {
    const { chatId, all } = await change(...runs)
    expect(await client.call('chat.undo', { chatId, steps: all })).toEqual({ isWhole: true })
    expect(await state(client)).toEqual(before)
  }
})

test('offers no way back where there is none, and only to the person whose chat it is', async () => {
  const { client, engine, ids, change } = await withAssistant()
  const nothing = await change(
    ['summaries.create', {}],
    ['articles.mark', { ids: [ids['Beta Two']], read: true }],
  )
  expect(nothing.steps.map(({ undo }) => undo)).toEqual([undefined, undefined])

  const { chatId, all } = await change(['settings.update', { mode: 'dark' }])
  const other = engine.client('ada', 'member').call('chat.undo', { chatId, steps: all })
  await expect(other).rejects.toThrow('This chat no longer exists.')
  // Such as in another window.
  await client.call('chat.remove', { id: chatId })
  await expect(client.call('chat.undo', { chatId, steps: all })).rejects.toThrow('no longer exists')
  expect((await client.call('settings.get', {})).mode).toBe('dark')
  expect(describeCommands().map(({ name }) => name)).not.toContain('chat.undo')
})
