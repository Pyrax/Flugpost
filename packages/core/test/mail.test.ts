import { describe, expect, test, vi } from 'vitest'
import { createUser } from '../src/accounts.ts'
import type { Mailbox } from '../src/mail/imap.ts'
import { loadPictures } from '../src/mail/pictures.ts'
import { openPost } from '../src/mail/post.ts'
import type { Part } from '../src/mail/structure.ts'
import { saveValue } from '../src/settings.ts'
import { fakePost, type Letter, password } from './post.ts'
import { fakeAi, rss, setup, start } from './setup.ts'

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
    // Copied from a page that puts a sign around it that nobody sees.
    password: `${password}\u200b`,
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

  test('keeps what still fits another choice, also when the mailbox no longer has it', async () => {
    const { post, client, id, titles, mailbox } = await withFeed(
      [letter('Issue 1', 900), letter('Issue 2', 800), letter('Offer', 2)],
      { subject: ['Issue'] },
    )
    post.folders.INBOX?.splice(0, 1, letter('Something else', 900))
    await client.call('mail.follow', { id, mailbox, subject: ['Issue'] })
    const words = { id, mailbox, subject: ['Issue', 'Offer'] }
    await client.call('mail.follow', words)
    expect(await titles()).toEqual(['Offer', 'Issue 2', 'Issue 1'])
    const { articles } = await client.call('articles.list', { feedId: id })
    expect(articles.map(({ read }) => read)).toEqual([false, false, false])

    // Nothing goes when nobody can look for the others.
    post.state.isAway = true
    const other = client.call('mail.follow', { id, mailbox, subject: ['Nothing'] })
    await expect(other).rejects.toThrow(/could not be reached/)
    expect(await titles()).toHaveLength(3)
  })

  test('has an email that is in two feeds of a person only once, and shares nothing with others', async () => {
    const post = fakePost({
      INBOX: [
        letter('Issue 212', 2),
        letter('Issue 213', 1, { from: 'me@else.example' }),
        letter('Issue 212', 1),
      ],
    })
    const { engine } = await setup({}, { openMail: post.openMail })
    const people = await Promise.all(
      ['Ada', 'Ben'].map(async (name) =>
        engine.client(await createUser(engine.system, { name, role: 'member' }), 'member'),
      ),
    )
    const [ada, ben] = await Promise.all(
      people.map(async (client) => {
        const server = 'imap.mail.example'
        const { id: mailbox } = await client.call('mail.connect', { address, password, server })
        await client.call('mail.follow', { mailbox, name: 'All' })
        const from = ['news@paper.example']
        const { id } = await client.call('mail.follow', { mailbox, name: 'Favourites', from })
        const list = async () => (await client.call('articles.list', { view: 'unread' })).articles
        return { client, id, list }
      }),
    )
    if (!ada || !ben) throw new Error('Nobody is here')
    const titles = async ({ list }: typeof ada) => (await list()).map(({ title }) => title)
    expect((await titles(ada)).sort()).toEqual(['Issue 212', 'Issue 212', 'Issue 213'])
    const { articles } = await ada.client.call('articles.list', { feedId: ada.id })
    const { id, others } = await ada.client.call('articles.get', { id: articles[0]?.id ?? '' })
    expect(others).toHaveLength(1)
    await ada.client.call('articles.mark', { ids: [id, ...others.map(({ id }) => id)], read: true })
    expect((await titles(ada)).sort()).toEqual(['Issue 212', 'Issue 213'])
    expect(await titles(ben)).toHaveLength(3)
    const stories = async ({ list }: typeof ada) => (await list()).map(({ storyId }) => storyId)
    const own = await stories(ada)
    expect((await stories(ben)).filter((story) => own.includes(story))).toEqual([])
  })

  test('takes another choice and another password while a visit is under way', async () => {
    const { post, engine, client, id, titles, mailbox, pass } = await withFeed(
      [letter('Offer', 2), letter('News', 1)],
      { subject: ['Offer'] },
    )
    pass(60)
    const visits = engine.tick()
    await client.call('mail.follow', { id, mailbox, subject: ['News'] })
    await visits
    expect(await titles()).toEqual(['News'])

    post.state.password = 'changed'
    pass(24 * 60)
    const more = engine.tick()
    const mine = { address, password: 'changed', server: 'imap.mail.example' }
    await client.call('mail.connect', mine)
    await more
    expect((await client.call('feeds.list', {})).feeds[0]?.error).toBeNull()
  })

  test('reads letters that only the page of the email names', async () => {
    const { client } = await withFeed([
      letter('One', 1, {
        html: '<meta charset="koi8-r"><p>ä</p>',
        structure: '("TEXT" "HTML" ("CHARSET" "US-ASCII") NIL NIL "8BIT" 9 1)',
      }),
    ])
    const { articles } = await client.call('articles.list', {})
    // The invented server sends UTF-8, and this is how KOI8-R reads its two bytes.
    expect(articles[0]?.excerpt).toBe('ц╓')
  })

  test('loses no email to a strange one', async () => {
    const same = { messageId: '<always@same.example>' }
    const { post, client, id, titles, pass } = await withFeed([letter('One', 2, same)])
    const deep = `${'('.repeat(70)}"TEXT"${')'.repeat(70)}`
    post.folders.INBOX?.push(
      letter('Two', 1, same),
      letter('Broken', 1, { structure: deep }),
      letter(`=?utf-8?Q?${'A'.repeat(200_000)}?=`, 1, { name: 'B'.repeat(9000) }),
      letter('From a camera', 0, { sent: Date.UTC(2000, 0) }),
      letter('Moved here', 24 * 200),
    )
    pass(60)
    await client.call('feeds.refresh', { id })
    expect((await titles()).map((title) => title.slice(0, 13))).toEqual([
      'From a camera',
      '=?utf-8?Q?AAA',
      'Broken',
      'Two',
      'One',
      'Moved here',
    ])
    const { articles } = await client.call('articles.list', { query: 'Broken' })
    expect(articles[0]?.excerpt).toMatch(/cannot read/)
    // Lists show it, and a screen reader reads all of it.
    const { articles: all } = await client.call('articles.list', {})
    expect(Math.max(...all.map(({ author }) => author?.length ?? 0))).toBe(200)
  })

  test('goes on without an email that the server refuses, and gets it once it comes', async () => {
    const [head, structure, text] = ['ENVELOPE', 'BODYSTRUCTURE', 'BODY.PEEK'].map((refuses) =>
      letter(`Without ${refuses}`, 0, { refuses }),
    ) as [Letter, Letter, Letter]
    const { post, client, id, titles, pass } = await withFeed([letter('One', 3), head, text])
    const visit = async (days = 0) => {
      pass(days * 24 * 60 + 60)
      await client.call('feeds.refresh', { id })
    }
    expect(await titles()).toEqual(['One'])
    post.folders.INBOX?.push(letter('Two', 2), structure, letter('Three', 1))
    await visit()
    expect(await titles()).toEqual(['Three', 'Two', 'One'])
    head.refuses = undefined
    await visit()
    expect(await titles()).toHaveLength(4)
    // After a few days, the others are shown as far as they are known.
    await visit(3)
    expect(await titles()).toHaveLength(6)
    const { articles } = await client.call('articles.list', { query: 'Without' })
    expect(articles.filter(({ excerpt }) => /cannot read/.test(excerpt))).toHaveLength(2)
  })

  test('goes on when the server hangs up over an email', async () => {
    const bad = letter('Bad', 2, { refuses: 'BODY.PEEK', hangsUp: true })
    const { post, client, id, titles, pass } = await withFeed([letter('One', 3), bad])
    expect(await titles()).toEqual(['One'])
    post.folders.INBOX?.push(letter('Two', 1))
    pass(4 * 24 * 60)
    await client.call('feeds.refresh', { id })
    expect(await titles()).toEqual(['Two', 'Bad', 'One'])
  })

  test('loses no email while the server refuses all of them', async () => {
    const { post, client, id, titles, pass } = await withFeed([letter('One', 3)])
    const more = [letter('Two', 2), letter('Three', 1)]
    post.folders.INBOX?.push(...more)
    for (const refuses of ['ENVELOPE', 'BODY.PEEK']) {
      for (const one of more) one.refuses = refuses
      pass(5 * 24 * 60)
      await client.call('feeds.refresh', { id }).catch(() => {})
      expect((await client.call('feeds.list', {})).feeds[0]?.error).toMatch(/could not be fetched/)
    }
    for (const one of more) one.refuses = undefined
    pass(24 * 60)
    await client.call('feeds.refresh', { id })
    expect(await titles()).toEqual(['Three', 'Two', 'One'])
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
    const from = ['friend.example', 'friend', 'jo']
    expect((await client.call('mail.look', { mailbox, from })).unknown).toEqual(['friend'])
    const many = await withFeed(Array.from({ length: 60 }, (_, index) => letter(`${index}`, index)))
    const all = await many.client.call('mail.look', { mailbox: many.mailbox })
    expect(all.found).toBe(60)
    expect(await many.titles()).toHaveLength(all.atFirst)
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
      address: 'Me@Mail.example',
      password: 'changed',
      server: 'imap.mail.example',
    })
    expect(again.id).toBe(mailbox)
    expect((await client.call('mail.list', {})).mailboxes).toHaveLength(1)
    expect(await errorOf()).toBeNull()
  })

  test('goes with its mailbox, except for what was kept', async () => {
    const { client, engine, id, mailbox, titles } = await withFeed([
      letter('Kept', 2),
      letter('Other', 1),
    ])
    const { articles } = await client.call('articles.list', {})
    const kept = articles.find(({ title }) => title === 'Kept')
    await client.call('articles.mark', { ids: [kept?.id ?? ''], bookmarked: true })
    await client.call('feeds.setAside', { id })
    const { db, now } = engine.system
    // A part of a translation that never became finished.
    await saveValue({ db, now, userId: 'local' }, 'device:draft', { texts: ['Sesame Teil 1'] })
    await client.call('mail.disconnect', { id: mailbox })
    expect(await client.call('feeds.list', {})).toMatchObject({ feeds: [], aside: [] })
    expect(await titles()).toEqual([])
    const saved = await client.call('articles.list', { view: 'bookmarks' })
    expect(saved.articles.map(({ title }) => title)).toEqual(['Kept'])
    const secrets = await db.all("SELECT * FROM settings WHERE value LIKE '%sesame%'")
    expect(secrets).toEqual([])
  })
})

describe('pictures inside of an email', () => {
  const png =
    'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg=='
  const gif = 'R0lGODlhAQABAAAAACw='
  const svg = '<svg xmlns="http://www.w3.org/2000/svg"><image href="https://t.example/x"/></svg>'
  /** A design with pictures at the places 2, 3 and so on, whose names are their numbers. */
  const design = (html: string, parts: Record<string, string>, more: Partial<Letter> = {}) =>
    letter('Regatta', 1, {
      html,
      structure: `(("TEXT" "HTML" NIL NIL NIL "8BIT" 99 1)${Object.entries(parts)
        .map(([path, { length }]) => `("IMAGE" "PNG" NIL "<${path}@x>" NIL "BASE64" ${length})`)
        .join('')} "RELATED")`,
      parts,
      ...more,
    })
  const open = async ({ client }: Awaited<ReturnType<typeof withFeed>>) => {
    const { articles } = await client.call('articles.list', {})
    const { id = '' } = articles[0] ?? {}
    const [{ content, excerpt }, pictures] = await Promise.all([
      client.call('articles.get', { id }),
      client.call('mail.pictures', { id }),
    ])
    return { id, content, excerpt, pictures }
  }

  test('come with it, and nothing in their place asks a server', async () => {
    const app = await withFeed([
      design(
        `<p>Look:</p><img src="cid:2%40x" alt="The winner"><img src="data:image/gif;base64,${gif}">
        <img src="cid:3@x" alt="A drawing"><img src="data:image/svg+xml,${encodeURIComponent(svg)}" alt="A line">
        <img src="data:image/png,https://t.example/x"><img src="cid:https://t.example/x">
        <img src="https://t.example/web.png">`,
        // A server breaks long lines, and the kind of a picture may be a lie.
        { 2: png.replace(/(.{40})/g, '$1\r\n'), 3: btoa(svg) },
      ),
    ])
    const { id, content, pictures } = await open(app)
    expect(pictures).toEqual({
      'cid:1': `data:image/png;base64,${png}`,
      'cid:2': `data:image/gif;base64,${gif}`,
    })
    expect([...content.matchAll(/src="([^"]*)"/g)].map(([, src]) => src)).toEqual([
      'cid:1',
      'cid:2',
      'https://t.example/web.png',
    ])
    expect(content).toMatch(/A drawing\s+A line/)
    expect(content).toContain('Not all pictures')

    const { client, engine, mailbox } = app
    const other = { userId: 'local', role: 'owner' as const, isForOthers: true }
    await expect(engine.call(other, 'mail.pictures', { id })).rejects.toThrow(/private/)
    const stranger = { userId: 'someone-else', role: 'member' as const }
    expect(await engine.call(stranger, 'mail.pictures', { id })).toEqual({})
    await client.call('feeds.update', { id: app.id, options: { outside: true } })
    // Whoever may read it now gets no picture with its text.
    const { content: outside } = await engine.call(other, 'articles.get', { id })
    expect(outside).toBe(content)
    expect(outside).not.toContain('data:')

    await client.call('mail.disconnect', { id: mailbox })
    expect(await engine.system.db.all('SELECT * FROM mail_pictures')).toEqual([])
  })

  test('keep no email away when they are missing, refused or too large', async () => {
    const html = '<p>Look:</p><img src="cid:2@x" alt="The winner">'
    const huge = design(html, { 2: png })
    const strange = [
      design(html, {}),
      design(html, { 2: png }, { refuses: 'BODY.PEEK[2]' }),
      { ...huge, structure: huge.structure?.replace(`"BASE64" ${png.length}`, '"BASE64" 9000000') },
    ]
    for (const one of strange) {
      const { content, excerpt, pictures } = await open(await withFeed([one]))
      expect(pictures).toEqual({})
      expect(excerpt).toBe('Look: The winner')
      expect(content).toMatch(/Look:.*The winner.*Not all pictures/s)
    }
    const { content } = await open(await withFeed([design(html, { 2: png })]))
    expect(content).not.toContain('Not all pictures')
  })

  test('never fill a database that takes little', async () => {
    // Letters that are not packed for the journey, and become longer than what was announced.
    const photo = new Uint8Array(1_850_000).fill(120)
    photo.set([0xff, 0xd8, 0xff])
    const mailbox = { parts: async () => new Map([[1, photo]]) } as unknown as Mailbox
    const named = [{ id: 'a', path: '2', size: photo.length, encoding: '8BIT' } as Part]
    const tiny = Array.from({ length: 3000 }, (_, at) => `data:image/gif;base64,${gif}${at}`)
    const load = async (addresses: string[], visitsAtOnce?: number) => {
      const numbers = new Map(addresses.map((address, at) => [address, at + 1]))
      const host = { kind: 'server', fetch, visitsAtOnce } as const
      return (await loadPictures(mailbox, [{ uid: 1, addresses: numbers, named }], host))[0]
    }
    expect((await load(['cid:a']))?.size).toBe(1)
    expect((await load(['cid:a'], 15))?.size).toBe(0)
    expect((await load(tiny))?.size).toBe(200)
  })

  test('go with a feed that was left before their email was stored', async () => {
    const app = await withFeed([letter('One', 2)])
    const { client, engine, post, id, pass } = app
    const { db } = engine.system
    post.folders.INBOX?.push(design('<img src="cid:2@x">', { 2: png }))
    pass(60)
    const { batch } = db
    // The app is closed between the two.
    db.batch = async (statements) => {
      if (statements.some(({ sql }) => sql.includes('INTO articles '))) throw new Error('Closed')
      return batch.call(db, statements)
    }
    await client.call('feeds.refresh', { id }).catch(() => {})
    db.batch = batch
    const count = async () => (await db.all('SELECT * FROM mail_pictures')).length
    await engine.prune()
    expect(await count()).toBe(1)
    await client.call('feeds.remove', { id })
    await engine.prune()
    expect(await count()).toBe(0)
  })

  test('are given up when the server says nothing more, and the next feed gets a new line', async () => {
    vi.useFakeTimers()
    const silent = { parts: () => new Promise(() => {}) } as unknown as Mailbox
    const named = [{ id: 'a', path: '2', size: 9, encoding: 'BASE64' } as Part]
    const letters = [{ uid: 1, addresses: new Map([['cid:a', 1]]), named }]
    const loading = loadPictures(silent, letters, { kind: 'phone', fetch })
    await vi.advanceTimersByTimeAsync(61_000)
    vi.useRealTimers()
    expect(await loading).toEqual([new Map()])
    expect(silent.isLost).toBe(true)

    const { openMail, state } = fakePost({ INBOX: [] })
    const post = openPost({ kind: 'phone', fetch, openMail }, () => 0)
    const account = { id: 'a', address, user: 'me', password, host: 'imap.mail.example', port: 993 }
    for (const isLost of [false, true, false])
      await post.use('me', account, async (mailbox) => {
        mailbox.isLost = isLost
      })
    expect(state.connections).toBe(2)
    post.close()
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

  test('are private again as soon as the person says so', async () => {
    const { client, engine, id } = await app()
    const other = { userId: 'local', role: 'owner' as const, isForOthers: true }
    const { articles } = await client.call('articles.list', {})
    const [source] = articles.map(({ id, title }) => ({ id, title, url: null, outlet: 'Paper' }))
    await engine.system.db.run(
      `INSERT INTO summaries (id, user_id, kind, title, content, sources, model, articles, starts_at, ends_at, created_at)
        VALUES ('day', 'local', 'day', 'A day', 'A diagnosis [1]', ?, 'small', 1, ?, ?, ?)`,
      [JSON.stringify([source]), start, start, start],
    )
    const known = async () => {
      const { files } = await engine.call(other, 'markdown.changes', { since: 0 })
      const [listed, teaser] = await Promise.all([
        engine.call(other, 'summaries.list', {}),
        engine.call(other, 'summaries.teaser', {}),
      ])
      return [...files, ...listed, ...(teaser ? [teaser] : [])].length
    }
    await client.call('feeds.update', { id, options: { outside: true } })
    expect(await known()).toBe(3)
    await client.call('feeds.update', { id, options: { outside: false } })
    expect(await known()).toBe(0)
    await expect(engine.call(other, 'markdown.get', { summaryId: 'day' })).rejects.toThrow(
      /private/,
    )
  })

  test('have rules that count whoever changes them, and stay on the device', async () => {
    const { client, engine, id, titles } = await app()
    const other = { userId: 'local', role: 'owner' as const, isForOthers: true }
    const spec = { terms: ['diagnosis'], feeds: [id] }
    const rule = await client.call('rules.save', { kind: 'mute', name: 'Quiet', spec })
    expect(await titles()).toEqual([])
    await engine.call(other, 'rules.remove', { id: rule.id })
    expect(await titles()).toEqual(['Diagnosis'])

    const phone = await app()
    const laptop = await setup()
    const alpha = 'https://alpha.example/feed'
    phone.pages[alpha] = rss('Alpha', [{ title: 'One' }])
    const { id: news } = await phone.client.call('feeds.add', { url: alpha })
    const save = (name: string, feeds: string[]) =>
      phone.client.call('rules.save', { kind: 'alert', name, spec: { feeds } })
    await save('Paper', [phone.id])
    const { id: both } = await save('Alpha, Paper', [news, phone.id])
    // Older versions told each other everything.
    for (const row of await phone.engine.system.db.all<object>('SELECT * FROM rules'))
      await laptop.engine.system.db.run(
        `INSERT INTO rules (${Object.keys(row)}) VALUES (${Object.keys(row).map(() => '?')})`,
        Object.values(row),
      )
    const rulesOf = async ({ client }: typeof laptop) =>
      (await client.call('rules.list', {})).map(({ name, spec }) => [name, spec.terms, spec.feeds])
    const send = async (from: typeof laptop, to: typeof laptop) => {
      const data = await from.client.call('data.export', {})
      await to.client.call('sync.exchange', { data })
      return data
    }
    const sent = await send(phone, laptop)
    expect(JSON.stringify(sent)).not.toMatch(/mail-|Paper/)
    expect(await rulesOf(laptop)).toEqual([['Alpha', [], [news]]])

    // An older version may also have removed the alert that seemed to be of no use there.
    laptop.pass(1)
    await laptop.client.call('rules.save', { id: both, spec: { terms: ['trains'] } })
    await send(laptop, phone)
    const rules = sent.rules.map((rule) => ({ ...rule, deleted: true, updatedAt: start * 2 }))
    await phone.client.call('sync.exchange', {
      data: { ...sent, rules: rules.filter(({ id }) => id !== both) },
    })
    expect(await rulesOf(phone)).toEqual([
      ['Alpha, Paper', ['trains'], [news, phone.id]],
      ['Paper', [], [phone.id]],
    ])
    expect(await send(phone, laptop)).toMatchObject({ rules: [{}, { spec: { feeds: [news] } }] })
    expect(await rulesOf(laptop)).toEqual([['Alpha', ['trains'], [news]]])

    // Then the feed of emails is gone, and only the rule still has its name.
    await phone.client.call('mail.disconnect', { id: phone.mailbox })
    expect(JSON.stringify(await send(phone, laptop))).not.toMatch(/mail-|Paper/)
  })
})
