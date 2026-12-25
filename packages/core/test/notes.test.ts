import { expect, test } from 'vitest'
import { createUser, removeUser } from '../src/accounts.ts'
import { asHtml } from '../src/connectors/formats.ts'
import { fromMarkdown } from '../src/content/markdown.ts'
import { noteLine, withLines } from '../src/content/note.ts'
import { toText } from '../src/content/text.ts'
import { forUser } from '../src/context.ts'
import { joined, type Note, rewritten } from '../src/notes.ts'
import { createWebdav } from './services.ts'
import { rss, setup } from './setup.ts'

const feed = 'https://alpha.example/feed'
const place = {
  kind: 'webdav',
  user: 'ada',
  password: 'app password',
  url: 'https://cloud.example/dav',
} as const
const day = 24 * 60

/** Devices that share a storage, and an article that all of them have. Each clock is wrong by some minutes. */
async function devices(...clocks: number[]) {
  const storage = createWebdav()
  const pages = { [feed]: rss('Alpha', [{ title: 'One' }, { title: 'Two' }]) }
  const all = await Promise.all(
    clocks.map(async (ahead) => {
      const { client, engine, pass } = await setup(pages, { kind: 'phone' }, storage.http)
      pass(ahead)
      let id = ''
      return {
        client,
        engine,
        pass,
        connect: async () => {
          await client.call('sync.connect', place)
          await engine.tick()
          const { articles } = await client.call('articles.list', {})
          id = articles.find(({ title }) => title === 'One')?.id ?? ''
        },
        sync: async () => {
          expect(await client.call('sync.now', {})).toMatchObject({ error: undefined })
        },
        /** As in the app, which says what the text was written on. */
        write: async (text: string) => {
          const { noteText: before } = await client.call('articles.get', { id })
          return client.call('articles.note', { id, text, before })
        },
        note: async () => (await client.call('articles.get', { id })).noteText,
        isJoined: async () => (await client.call('articles.get', { id })).isNoteJoined,
      }
    }),
  )
  await all[0]?.client.call('feeds.add', { url: feed })
  for (const device of all) await device.connect()
  const pass = (minutes: number) => {
    for (const device of all) device.pass(minutes)
  }
  /** Until all of them know everything, and then some more. */
  const rounds = async (order = all) => {
    for (const device of [...order, ...order, ...order]) await device.sync()
    pass(5)
  }
  const notes = () => Promise.all(all.map(({ note }) => note()))
  return { storage, all, pass, rounds, notes }
}

test('a note that two devices change without knowing of each other keeps both texts', async () => {
  const { all, pass, rounds, notes } = await devices(0, 0)
  const [laptop, phone] = all as [(typeof all)[0], (typeof all)[0]]
  await laptop.write('Read this again')
  await rounds()
  await laptop.write('Read this again\n- Ask Anna')
  pass(1)
  await phone.write('Read this again\n- For the report')
  await rounds()
  const both = 'Read this again\n- Ask Anna\n\n- For the report'
  expect(await notes()).toEqual([both, both])
  expect(await phone.isJoined()).toBe(true)
  pass(2 * day)
  await rounds()
  expect(await notes()).toEqual([both, both])

  // From here on it is one text again, also when someone saves it as it is.
  await phone.write(both)
  await rounds()
  expect([await laptop.isJoined(), await phone.isJoined()]).toEqual([false, false])
  await laptop.write('Done')
  await rounds()
  expect(await notes()).toEqual(['Done', 'Done'])
})

test.each([
  ['in the order in which they wrote', [0, 1, 2], [0, 0, 0]],
  ['the other way round, with clocks that are wrong', [2, 1, 0], [90, 0, -90]],
])('three devices come to the same note: %s', async (_, order, clocks) => {
  const { all, pass, rounds, notes } = await devices(...clocks)
  await all[1]?.write('A')
  await rounds()
  for (const [at, text] of ['First thought', 'Second thought', 'Third thought'].entries()) {
    await all[at]?.write(text)
    pass(1)
  }
  await rounds(order.flatMap((at) => all[at] ?? []))
  const [text = '', ...others] = await notes()
  expect(others).toEqual([text, text])
  expect(text.split('\n\n').sort()).toEqual(['First thought', 'Second thought', 'Third thought'])
  await rounds()
  expect(await notes()).toEqual([text, text, text])
})

test('what only one device did to a note stands there once, or is gone', async () => {
  const { all, pass, rounds, notes } = await devices(0, 30)
  const [laptop, phone] = all as [(typeof all)[0], (typeof all)[0]]
  await phone.write('Begun on the phone')
  await rounds()
  // Its clock is behind, and it writes without a connection several times.
  await laptop.write('Begun on the phone, and gone on')
  await laptop.write('Written anew')
  await rounds()
  expect(await notes()).toEqual(['Written anew', 'Written anew'])
  expect(await phone.isJoined()).toBe(false)

  await laptop.write('')
  pass(1)
  await phone.write('Written anew, with more')
  await rounds()
  expect(await notes()).toEqual(['Written anew, with more', 'Written anew, with more'])
  await phone.write('Changed first')
  pass(60)
  await laptop.write('')
  await rounds()
  expect(await notes()).toEqual(['Changed first', 'Changed first'])
  await laptop.write('')
  await rounds()
  expect(await notes()).toEqual(['', ''])
})

test('two long notes both stay, and can be made shorter bit by bit', async () => {
  const { all, rounds, notes } = await devices(0, 1)
  const [laptop, phone] = all as [(typeof all)[0], (typeof all)[0]]
  await laptop.write('a'.repeat(20_000))
  await phone.write('b'.repeat(20_000))
  await rounds()
  const both = `${'a'.repeat(20_000)}\n\n${'b'.repeat(20_000)}`
  expect(await notes()).toEqual([both, both])
  await expect(laptop.write(`${both}c`)).rejects.toThrow('too long')
  await laptop.write(both.slice(0, 30_000))
  await rounds()
  expect(await phone.note()).toHaveLength(30_000)
})

test('an older version and a newer one understand the notes of each other', async () => {
  const { all, pass, rounds } = await devices(0, 0)
  const [laptop, phone] = all as [(typeof all)[0], (typeof all)[0]]
  await laptop.write('From the laptop')
  pass(1)
  await phone.write('From the phone')
  await rounds()
  const both = 'From the laptop\n\nFrom the phone'
  const { notes: _, ...file } = await laptop.client.call('data.export', {})
  const [mark = []] = file.marks.filter(([, , , , , , note]) => note)
  expect(mark[6]).toBe(both)
  // It only takes a note that is later than its own, and sends it back as it got it.
  expect(mark[8]).toBeGreaterThan(file.savedAt - 10 * 60_000)
  const sendBack = (text: string, minutes: number) => {
    const marks = file.marks.map((one) =>
      one === mark ? one.with(6, text).with(8, Number(mark[8]) + minutes * 60_000) : one,
    )
    return phone.client.call('sync.exchange', { data: { ...file, marks } as typeof file })
  }
  await sendBack(both, 0)
  expect([await phone.note(), await phone.isJoined()]).toEqual([both, true])
  await sendBack(`${both}\n\nAnd more`, 1)
  expect([await phone.note(), await phone.isJoined()]).toEqual([`${both}\n\nAnd more`, false])
  // What came before it is known.
  await sendBack('From the laptop', -1)
  expect(await phone.note()).toBe(`${both}\n\nAnd more`)
})

test('what an older version sends takes the place of a note only when it seems to know it', () => {
  const older = (text: string, at: number): Note => ({ text, at, past: null })
  const newer = (text: string, at: number) => rewritten(older('', 0), text, at)
  const text = (here: Note, sent: Note) => {
    const both = joined(here, sent).text
    expect(joined(sent, here).text).toBe(both)
    return both
  }
  expect(text(newer('Read the book', 1), older('Ask the boss', 2))).toBe(
    'Read the book\n\nAsk the boss',
  )
  expect(text(newer('Read the book', 1), older('Read the long book', 2))).toBe('Read the long book')
  expect(text(newer('Read the book, then ask Anna', 1), older('Ask Anna', 2))).toBe('Ask Anna')
  // Without spaces, and without any word.
  for (const [before, after] of [
    ['東京へ行く', '東京へ行く予定'],
    ['⭐⭐⭐⭐', '⭐⭐⭐'],
  ] as const)
    expect(text(newer(before, 1), older(after, 2))).toBe(after)
  for (const [one, other] of [
    ['あとで読む', 'あとで買い物に行くつもりです。それから母に電話する'],
    ['YouTube見る', 'YouTube検索'],
  ] as const)
    expect(text(newer(one, 1), older(other, 2))).toBe(`${one}\n\n${other}`)
  // Two from before the update, of which nobody knows which is the later one.
  expect(text(older('One', 1), older('Two', 1)).split('\n\n').sort()).toEqual(['One', 'Two'])
})

test('a backup does not bring back what a note was before', async () => {
  const { all, rounds, notes } = await devices(0, 0)
  const [laptop, phone] = all as [(typeof all)[0], (typeof all)[0]]
  await laptop.write('An early thought')
  await rounds()
  const data = await laptop.client.call('data.export', {})
  await phone.write('Something else')
  await rounds()
  await laptop.client.call('data.import', { data })
  await laptop.client.call('data.import', { data })
  await rounds()
  expect(await notes()).toEqual(['Something else', 'Something else'])
})

test('a search finds articles by the words of the notes', async () => {
  const whole = '<p>The harbour is closed.</p>'
  const items = ['Storm', 'Calm', 'Wind'].map((title) => ({ title, text: whole }))
  const { client } = await setup({ [feed]: rss('Alpha', items) })
  await client.call('feeds.add', { url: feed })
  const { articles } = await client.call('articles.list', {})
  const idOf = (name: string) => articles.find(({ title }) => title === name)?.id ?? ''
  const search = async (query: string) => {
    const found = await client.call('articles.list', { query })
    return found.articles.map(({ title, noteLine }) => [title, noteLine])
  }
  const long = `${'Nothing of interest here. '.repeat(30)}Then I met [Zoë](https://zoe.example) by the sea`
  await client.call('articles.note', {
    id: idOf('Storm'),
    text: '## Ask **Anna**\n- [ ] about C++\n- 東京へ行く',
  })
  await client.call('articles.note', { id: idOf('Calm'), text: long })

  const line = 'Ask Anna · about C++ · 東京へ行く'
  for (const query of ['anna', 'storm ask', '"anna about"', 'ann', 'c++', '京へ', 'anna OR wind'])
    expect(await search(query)).toContainEqual(['Storm', line])
  expect(await search('anna storm')).toHaveLength(1)
  expect(await search('"ask about"')).toEqual([])
  expect(await search('harbour -anna -interest')).toEqual([['Wind', undefined]])
  // Only a row that is here because of the note shows it, and from the place that was found.
  expect(await search('harbour storm')).toEqual([['Storm', undefined]])
  expect(await search('zoe')).toEqual([['Calm', '… here. Then I met Zoë by the sea']])
  expect((await search('zoe.example'))[0]?.[1]).toMatch(/^Nothing of interest/)
  expect(await search('has:note')).toHaveLength(2)

  await client.call('articles.note', {
    id: idOf('Wind'),
    text: `Islands ${'海まで散歩に行きました。'.repeat(9)}明日は東京へ行く`,
  })
  expect(await search('東京')).toContainEqual(['Wind', '… 東京へ行く'])
  // The article has this word, and the note only one that begins like it.
  expect(await search('is wind')).toEqual([['Wind', undefined]])
  await client.call('articles.note', { id: idOf('Storm'), text: 'Ask Ben' })
  expect([await search('anna'), await search('ben')]).toEqual([[], [['Storm', 'Ask Ben']]])
  await client.call('articles.note', { id: idOf('Storm'), text: '' })
  expect([await search('ben'), await search('storm')]).toEqual([[], [['Storm', undefined]]])
})

test('keeps the lines of a note below each other', () => {
  const html = (note: string) => asHtml(withLines(note))
  expect(html('Milk \nEggs\n\nCall *Tom*\nor Anna')).toBe(
    '<p>Milk<br />Eggs</p>\n<p>Call <em>Tom</em><br />or Anna</p>',
  )
  expect(toText(fromMarkdown(withLines('To do\n- one\n- two\n  more')))).toBe(
    'To do\none\ntwo\nmore',
  )
  // Code has its lines already.
  expect(withLines('a\nb\n```\nc\nd\n```\ne')).toBe('a  \nb  \n```\nc\nd\n```  \ne')
  expect(noteLine('Milk\nEggs\nTom')).toBe('Milk · Eggs · Tom')
})

test('nobody finds the notes of someone else, and they go with their person', async () => {
  const { engine } = await setup({ [feed]: rss('Alpha', [{ title: 'One' }]) })
  const { system } = engine
  const person = async (name: string) => {
    const userId = await createUser(system, { name, role: 'member' })
    const client = engine.client(userId, 'member')
    await client.call('feeds.add', { url: feed })
    const find = async (query: string) => (await client.call('articles.list', { query })).articles
    return { userId, client, find }
  }
  const [ada, ben] = [await person('Ada'), await person('Ben')]
  const id = (await ada.find('one'))[0]?.id ?? ''
  await ada.client.call('articles.note', { id, text: 'A private thought' })
  expect([await ada.find('private'), await ben.find('private')]).toMatchObject([[{ id }], []])
  await removeUser(forUser(system, ada.userId), ada.userId)
  expect(await system.db.all('SELECT note FROM notes_fts')).toEqual([])
})
