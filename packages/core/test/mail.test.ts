import { describe, expect, test } from 'vitest'
import { fits } from '../src/mail/choice.ts'
import { readDesign, readPlain } from '../src/mail/letter.ts'
import { providerOf } from '../src/mail/servers.ts'
import { contentsOf, readStructure } from '../src/mail/structure.ts'
import { Lines, readTokens } from '../src/mail/wire.ts'
import { decode, folderName, readHeader, unpack } from '../src/mail/words.ts'
import { fakePost, type Letter, password } from './post.ts'
import { fakeAi, setup, start } from './setup.ts'

const hour = 3_600_000
const letter = (subject: string, age: number, more: Partial<Letter> = {}): Letter => ({
  from: 'news@paper.example',
  name: 'The Paper',
  subject,
  text: `${subject}: secret words.`,
  at: start - age * hour,
  ...more,
})
const address = 'me@mail.example'

/** A person whose mailbox holds these letters, and a feed of the ones that fit. */
async function withFeed(letters: Letter[], choice = {}, ...more: Parameters<typeof setup>) {
  const post = fakePost({ INBOX: letters, Work: [] })
  const [pages, host, ...rest] = more
  const app = await setup(pages, { openMail: post.openMail, ...host }, ...rest)
  const { id: mailbox } = await app.client.call('mail.connect', {
    address,
    password,
    server: 'imap.mail.example',
  })
  const { id } = await app.client.call('mail.follow', { mailbox, name: 'Paper', ...choice })
  const titles = async () => {
    const { articles } = await app.client.call('articles.list', { feedId: id })
    return articles.map(({ title }) => title)
  }
  return { ...app, post, mailbox, id, titles }
}

describe('a feed of emails', () => {
  test('has only emails from the chosen senders with the chosen words in the subject', async () => {
    const { post, client, id, titles, pass, mailbox } = await withFeed(
      [
        letter('Morning briefing: Tuesday', 3),
        letter('Our new offers', 2),
        letter('Morning briefing: fake', 2, { from: 'fake-news@paper.example' }),
        letter('MORNING BRIEFING: Wednesday', 1),
      ],
      { from: ['news@paper.example'], subject: ['morning briefing'] },
    )
    expect(await titles()).toEqual(['MORNING BRIEFING: Wednesday', 'Morning briefing: Tuesday'])

    post.folders.INBOX?.push(letter('Invoice', 0), letter('Morning briefing: Thursday', 0))
    pass(60)
    await client.call('feeds.refresh', { id })
    expect((await titles())[0]).toBe('Morning briefing: Thursday')
    expect(await titles()).toHaveLength(3)

    await client.call('mail.follow', { id, mailbox, from: ['paper.example'], subject: ['offers'] })
    expect(await titles()).toEqual(['Our new offers'])
  })

  test('never changes anything in the mailbox', async () => {
    const { post, client, mailbox, id } = await withFeed([letter('One', 1)])
    await client.call('mail.folders', { id: mailbox })
    await client.call('mail.look', { mailbox })
    await client.call('feeds.refresh', { id })
    const words = new Set(
      post.commands.map((command) => command.replace(/^UID /, '').split(' ')[0]),
    )
    expect([...words].sort()).toEqual([
      'CAPABILITY',
      'EXAMINE',
      'FETCH',
      'LIST',
      'LOGIN',
      'LOGOUT',
      'SEARCH',
    ])
    expect(post.commands.filter((command) => /BODY\[/.test(command))).toEqual([])
  })

  test('shows who sent emails and which ones fit before there is a feed', async () => {
    const { client, mailbox } = await withFeed([
      letter('First', 3),
      letter('Second', 2),
      letter('Hello', 1, { from: 'jo@friend.example', name: 'Jo' }),
    ])
    const { senders, emails, found } = await client.call('mail.look', {
      mailbox,
      from: ['The Paper'],
    })
    expect(senders).toEqual([
      { address: 'jo@friend.example', name: 'Jo', count: 1 },
      { address: 'news@paper.example', name: 'The Paper', count: 2 },
    ])
    expect(emails.map(({ subject }) => subject)).toEqual(['Second', 'First'])
    expect(found).toBe(2)
  })

  test('asks once when a password no longer works, and goes on with the new one', async () => {
    const { client, post, id, mailbox, pass, engine } = await withFeed([letter('One', 1)])
    await client.call('mail.follow', { mailbox, subject: ['One'] })
    post.state.password = 'changed'
    pass(24 * 60)
    post.commands.length = 0
    await engine.tick()
    expect(post.commands.filter((command) => command.startsWith('LOGIN'))).toHaveLength(1)
    const errorOf = async () =>
      (await client.call('feeds.list', {})).feeds.find((feed) => feed.id === id)?.error
    expect(await errorOf()).toMatch(/Check the address and the password/)
    expect(await errorOf()).not.toContain(password)

    const again = await client.call('mail.connect', {
      address,
      password: 'changed',
      server: 'imap.mail.example',
    })
    expect(again.id).toBe(mailbox)
    expect(await errorOf()).toBeNull()
  })

  test('goes with its mailbox, except for what was kept', async () => {
    const { client, engine, mailbox, titles } = await withFeed([
      letter('Kept', 2),
      letter('Other', 1),
    ])
    const { articles } = await client.call('articles.list', {})
    const kept = articles.find(({ title }) => title === 'Kept')
    await client.call('articles.mark', { ids: [kept?.id ?? ''], bookmarked: true })
    await client.call('mail.disconnect', { id: mailbox })
    expect((await client.call('feeds.list', {})).feeds).toEqual([])
    expect(await titles()).toEqual([])
    const saved = await client.call('articles.list', { view: 'bookmarks' })
    expect(saved.articles.map(({ title }) => title)).toEqual(['Kept'])
    const secrets = await engine.system.db.all("SELECT * FROM settings WHERE value LIKE '%sesame%'")
    expect(secrets).toEqual([])
  })
})

describe('private emails', () => {
  const text =
    'Diagnosis: secret words. The doctor has said that it is not clear when the results will be there.'
  const app = () =>
    withFeed([letter('Diagnosis', 1, { text })], {}, {}, { kind: 'server' as const, ...ai })
  const seen: string[] = []
  const { fetch } = fakeAi((body) => {
    seen.push(JSON.stringify(body))
    return '[]'
  })
  const ai = { fetch }
  const connectAi = (client: Awaited<ReturnType<typeof app>>['client']) =>
    client.call('ai.connect', { provider: 'openrouter', key: 'k' })

  test('stay out of synced data, backups and lists for other readers', async () => {
    const { client } = await app()
    const { articles } = await client.call('articles.list', {})
    await client.call('articles.note', { id: articles[0]?.id ?? '', text: 'My note' })
    await expect(client.call('feeds.export', {})).rejects.toThrow(/no feed/)
    const everything = JSON.stringify(await client.call('data.export', {}))
    for (const word of ['Diagnosis', 'secret words', 'My note', 'sesame', 'mail-', address])
      expect(everything).not.toContain(word)
    expect((await client.call('mail.list', {})).mailboxes[0]).not.toHaveProperty('password')
  })

  test('reach no AI, plugin or script until the person allows it for the feed', async () => {
    const { client, engine, id } = await app()
    await connectAi(client)
    await client.call('settings.update', {
      ai: { titles: 'always', summaries: true, articles: true, language: 'German' },
    })
    const other = { userId: 'local', role: 'owner' as const, isForOthers: true }
    const { articles } = await client.call('articles.list', {})
    const email = articles[0]?.id ?? ''
    const translated = async () => (await client.call('articles.get', { id: email })).translateInto

    seen.length = 0
    expect(await translated()).toBeUndefined()
    expect((await client.call('articles.translate', { id: email })).change).toBeUndefined()
    await engine.tick()
    await client.call('chat.send', { text: 'What does this say?', articleId: email })
    expect(seen.join()).not.toMatch(/Diagnosis|secret words/)
    await expect(client.call('articles.rewrite', { id: email })).rejects.toThrow(/private/)
    for (const input of [{}, { view: 'unread' as const }, { query: 'Diagnosis' }])
      expect((await engine.call(other, 'articles.list', input)).articles).toEqual([])
    expect(await engine.call(other, 'articles.countUnread', {})).toMatchObject({ total: 0 })
    expect((await engine.call(other, 'feeds.list', {})).feeds).toEqual([])
    await expect(engine.call(other, 'articles.get', { id: email })).rejects.toThrow(/private/)
    await expect(engine.call(other, 'markdown.get', { articleId: email })).rejects.toThrow(
      /private/,
    )
    const allow = { id, options: { outside: true } }
    await expect(engine.call(other, 'feeds.update', allow)).rejects.toThrow(/private/)

    await client.call('feeds.update', allow)
    expect((await engine.call(other, 'articles.list', {})).articles).toHaveLength(1)
    expect(await translated()).toBe('German')
    await engine.tick()
    expect(seen.join()).toMatch(/Diagnosis/)
  })
})

describe('reading emails', () => {
  test('tells senders apart', () => {
    const isFrom = (wanted: string, address: string, name = '') =>
      fits({ from: [wanted], subject: [] }, { from: { name, address }, subject: '' })
    expect(isFrom('Paper.example', 'news@paper.example')).toBe(true)
    expect(isFrom('@paper.example', 'x@mail.paper.example')).toBe(true)
    expect(isFrom('paper.example', 'x@notpaper.example')).toBe(false)
    expect(isFrom('news@paper.example', 'x-news@paper.example')).toBe(false)
    expect(isFrom('the paper', 'x@y.example', 'Jo at The Paper')).toBe(true)
  })

  test('reads what old and new programs write', () => {
    expect(readHeader('=?utf-8?Q?Gr=C3=BC=C3=9Fe?= =?ISO-8859-1?B?5PY=?= aus Z')).toBe(
      'Grüßeäö aus Z',
    )
    expect(folderName('Entw&APw-rfe &- mehr')).toBe('Entwürfe & mehr')
    const bytes = new TextEncoder().encode('Gr=FC=\r\n=DFe')
    expect(decode(unpack(bytes, 'quoted-printable'), 'iso-8859-1')).toBe('Grüße')
    expect(readPlain('Hello <b>\n\n> old\n\nhttps://a.example/x?y=1&z=2.', false)).toContain(
      '<a href="https://a.example/x?y=1&amp;z=2">',
    )
  })

  test('takes the text out of a design, without tracking pictures and layout', () => {
    const { html, preview } = readDesign(`<style>p{color:red}</style>
      <div style="display:none">In short: storks are back.</div>
      <table><tr><td><h1>Storks</h1><img src="https://t.example/o.gif" width="1" height="1">
      <img src="http://192.168.0.1/x.png" width="300"><p onclick="x()">They <b>fly</b>.</p>
      <img src="https://cdn.example/stork.jpg" alt="A stork" width="560"></td></tr></table>`)
    expect(preview).toBe('In short: storks are back.')
    expect(html).toBe(
      '<h2>Storks</h2><p>They <strong>fly</strong>.</p><img src="https://cdn.example/stork.jpg" alt="A stork">',
    )
  })

  test('prefers the design to the plain text and names the files', () => {
    const [token] = readTokens([
      '((("TEXT" "PLAIN" NIL NIL NIL "7BIT" 9 1)("TEXT" "HTML" ("CHARSET" "UTF-8") NIL NIL "BASE64" 99 1) "ALTERNATIVE")("APPLICATION" "PDF" ("NAME" "bill.pdf") NIL NIL "BASE64" 5000 NIL ("ATTACHMENT" ("FILENAME" "bill.pdf"))) "MIXED")',
    ])
    const { texts, files } = contentsOf(readStructure(token))
    expect(texts.map(({ path, type }) => [path, type])).toEqual([['1.2', 'text/html']])
    expect(files).toEqual(['bill.pdf'])
  })

  test('puts an answer together from any pieces, and stops at one without end', async () => {
    const wire = (chunks: string[]) => ({
      send: async () => {},
      receive: async () => new TextEncoder().encode(chunks.shift() ?? ''),
      close: () => {},
    })
    const lines = new Lines(wire(['* 1 FET', 'CH (BODY[1] {5', '}\r\na)\r', '\nb)\r\na1 OK\r\n']))
    const pieces = await lines.next()
    expect(readTokens(pieces)[3]).toMatchObject(['BODY[1]', new TextEncoder().encode('a)\r\nb')])
    expect(await lines.next()).toEqual(['a1 OK'])
    await expect(lines.next()).rejects.toThrow()
    const endless = wire(Array.from({ length: 200 }, () => 'x'.repeat(100_000)))
    await expect(new Lines(endless).next()).rejects.toThrow()
  })

  test('knows what the large providers need', () => {
    expect(providerOf('a@gmail.com')).toMatchObject({ server: 'imap.gmail.com', needs: 'app' })
    expect(providerOf('a@outlook.com')).toMatchObject({ isClosed: true })
    expect(providerOf('a@mail.example')).toBeUndefined()
  })
})
