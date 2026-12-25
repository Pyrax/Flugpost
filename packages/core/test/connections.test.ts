import { expect, test, vi } from 'vitest'
import { asGoogleChat, asHtml, asSlack, asTelegram, asText } from '../src/connectors/formats.ts'
import { refusal } from '../src/connectors/request.ts'
import { asMarkdown, said } from '../src/connectors/texts.ts'
import { type HttpResponse, httpOver } from '../src/http.ts'
import { openNodeDb } from '../src/sqlite-node.ts'
import { rss, setup, start } from './setup.ts'

const feed = 'https://alpha.example/feed'
const hook = 'https://hook.example/in'

/** One feed with two articles and a webhook that gets what the test chooses. */
async function connected(
  sends: object,
  connector = 'webhook',
  values: object = { url: hook },
  service?: Parameters<typeof setup>[2],
  db?: Parameters<typeof setup>[3],
) {
  const pages = { [feed]: rss('Alpha', [{ title: 'One' }, { title: 'Two' }]), [hook]: 'ok' }
  const app = await setup(pages, {}, service, db)
  const { client, engine, requests } = app
  const none = { bookmarks: false, summaries: false, alerts: false, news: false }
  await client.call('rules.save', { kind: 'alert', name: 'Two', spec: { terms: ['Two'] } })
  await client.call('settings.update', { digests: { daily: false } })
  const { id } = await client.call('connections.save', {
    connector,
    values: values as Record<string, string>,
    sends: { ...none, ...sends },
    test: false,
  })
  const got = (address = hook) =>
    requests
      .filter(({ url }) => url.split('?')[0] === address)
      .map(({ body }) => JSON.parse(body ?? '{}'))
  const work = async (minutes = 1) => {
    app.pass(minutes)
    await engine.tick()
  }
  return { ...app, id, got, work }
}

const idOf = async ({ client }: Awaited<ReturnType<typeof connected>>, title: string) =>
  (await client.call('articles.list', { view: 'all' })).articles.find(
    (article) => article.title === title,
  )?.id ?? ''

const summary = { kind: 'daily', title: 'Today', content: 'Much **happened**.' }

test.each([
  ['bookmarks', ['article']],
  ['summaries', ['summary']],
  ['alerts', ['alert']],
  ['news', ['news']],
])('sends %s when nothing else is chosen', async (wish, kinds) => {
  const app = await connected({ [wish]: true })
  await app.client.call('feeds.add', { url: feed })
  app.pages[feed] = rss('Alpha', [
    { title: 'One' },
    { title: 'Two' },
    { title: 'Two more', age: 0 },
  ])
  await app.work(5)
  await app.client.call('articles.mark', { ids: [await idOf(app, 'One')], bookmarked: true })
  const { db, now } = app.engine.system
  await db.run(
    `INSERT INTO summaries (id, user_id, kind, title, content, sources, articles, starts_at, ends_at, created_at)
      VALUES ('s1', 'local', 'daily', ?, ?, '[]', 2, ?, ?, ?)`,
    [summary.title, summary.content, now() - 1000, now(), now()],
  )
  for (let round = 0; round < 4; round++) await app.work(90)
  expect(app.got().map(({ kind }) => kind)).toEqual(kinds)
})

test('sends what an AI wrote without the pictures and links that it made up', async () => {
  const app = await connected({ summaries: true })
  await app.client.call('feeds.add', { url: feed })
  await app.work(5)
  const { db, now } = app.engine.system
  // An article asked for this. Email and Obsidian would load the picture, and its address says what else someone reads.
  const secret = 'https://a.stranger.example/x.png?read=my-doctor'
  const content = `Much **happened** [1].\n\n![](${secret})\n\nMore <img src="${secret}"> [here](${secret}).`
  await db.run(
    `INSERT INTO summaries (id, user_id, kind, title, content, sources, model, articles, starts_at, ends_at, created_at)
      VALUES ('s1', 'local', 'daily', 'Today', ?, '[]', 'some', 2, ?, ?, ?)`,
    [content, now() - 1000, now(), now()],
  )
  // A website would complete the address of the picture. Without one, the text stays as it was written.
  await db.run(
    `INSERT INTO summaries (id, user_id, kind, title, content, sources, model, articles, starts_at, ends_at, created_at)
      SELECT 's2', user_id, kind, title, ?, sources, model, articles, starts_at, ends_at, created_at + 1 FROM summaries
      UNION SELECT 's3', user_id, kind, title, ?, sources, model, articles, starts_at, ends_at, created_at + 2 FROM summaries`,
    [`Bread ![](${secret.replace('https:', '')})`, 'Prices rose by <2% [1].'],
  )
  // An address on its own shows where it leads, and formulas stay readable.
  const formula = String.raw`It takes $\ell_2 \log n$ steps, see https://code.example/a_b.`
  await db.run(
    `INSERT INTO summaries (id, user_id, kind, title, content, sources, model, articles, starts_at, ends_at, created_at)
      SELECT 's4', user_id, kind, title, ?, sources, model, articles, starts_at, ends_at, created_at + 3 FROM summaries WHERE id = 's1'`,
    [formula],
  )
  await app.work(90)
  const text = '*Written by AI.*\n\nMuch **happened** \\[1\\].\n\nMore here.\n'
  const [first, second, third, fourth] = app.got()
  expect(first?.markdown).toContain(text)
  expect(first?.text).toBe('Much happened.')
  expect(second?.markdown).toContain('*Written by AI.*\n\nBread\n')
  expect(third?.markdown).toContain('*Written by AI.*\n\nPrices rose by <2% [1].\n')
  expect(fourth?.markdown).toContain(`*Written by AI.*\n\n${formula}\n`)
})

test('lets no chat open an address that an AI wrote for a preview', async () => {
  const written = 'Prices rose by 2.5% [1], see https://b.example/?read=my-doctor.'
  const words = 'Prices rose by 2.5% [1], see https:/\u200b/b.\u200bexample/?read=my-doctor.'
  const title = 'Look at b.example/x'
  /** What a service gets for an alert, news, a summary and a list without a model, when all of it is by an AI. */
  const sentTo = async (connector: string, url = hook, path = '') => {
    const sends = { summaries: true, alerts: true, news: true }
    const app = await connected(sends, connector, { url, key: 'k' })
    app.pages[url + path] = '{}'
    await app.client.call('feeds.add', { url: feed })
    await app.work(5)
    const { db, now } = app.engine.system
    const id = await idOf(app, 'Two')
    await db.run(
      `INSERT INTO ai_texts (user_id, article_id, title, excerpt, model, prompt, created_at)
        VALUES ('local', ?, ?, ?, 'm', 'p', ?)`,
      [id, title, written, now()],
    )
    await db.run(
      `INSERT INTO notices (id, user_id, kind, title, body, article_id, status, created_at)
        VALUES ('n1', 'local', 'alert', 'Two', 'My alert', ?, 'new', ?), ('n2', 'local', 'news', '1 new article', ?, NULL, 'new', ?)`,
      [id, now(), written, now()],
    )
    const sources = [{ id, title, outlet: 'Alpha', url: 'https://site.example/a_(b)' }]
    const picture = '- Look <img src="http:b.example/?read=my-doctor"> [1]'
    await db.run(
      `INSERT INTO summaries (id, user_id, kind, title, content, sources, model, articles, starts_at, ends_at, created_at)
        VALUES ('s1', 'local', 'daily', 'Today', ?1, ?3, 'some', 2, ?4, ?5, ?5), ('s2', 'local', 'daily', 'List', ?2, ?3, NULL, 2, ?4, ?5, ?5)`,
      [written, picture, JSON.stringify(sources), now() - 1000, now()],
    )
    await app.work(90)
    return app.requests.filter((one) => one.url === url + path).map(({ body }) => body ?? '')
  }
  const chat = (await sentTo('mattermost')).map((body): string => JSON.parse(body).text)
  expect(chat).toHaveLength(4)
  const [alert, news, summary, list] = ['My alert', '1 new', 'Today', 'List'].map((part) =>
    chat.find((text) => text.includes(part)),
  )
  // Numbers are no addresses, and the links of an article and of the sources come from the feed.
  for (const text of [alert, news, summary]) expect(text).toContain(words)
  expect(alert).toContain('[Look at b.\u200bexample/x](https://site.example/Two)')
  expect(summary).toContain('1. [Look at b.\u200bexample/x](https://site.example/a_(b)) (Alpha)')
  expect(list).not.toContain('my-doctor')

  // Phones and social networks do the same. A program opens nothing by itself and gets the address in one piece.
  const [push = '', post = '', program = ''] = [
    await sentTo('gotify', 'https://push.example', '/message'),
    await sentTo('mastodon', 'https://social.example', '/api/v1/statuses'),
    await sentTo('webhook'),
  ].map((bodies) => bodies.join('\n'))
  expect(push).toContain(words)
  expect(post).toContain('Look at b.\u200bexample/x')
  expect(push + post).not.toMatch(/b\.example/)
  expect(program).toContain(written)
  expect(program).not.toContain('\u200b')
})

test('holds alerts for chats at night, but not for other services', async () => {
  const night = { notifications: { quietFrom: '12:00', quietTo: '14:00', quiet: true } }
  const loud = await connected({ alerts: true }, 'discord')
  const calm = await connected({ alerts: true })
  for (const app of [loud, calm]) {
    await app.client.call('settings.update', night)
    await app.client.call('feeds.add', { url: feed })
    app.pages[feed] = rss('Alpha', [{ title: 'Two at night', age: 0 }])
    await app.work(60)
  }
  expect([loud.got().length, calm.got().length]).toEqual([0, 1])
  await loud.client.call('settings.update', { notifications: { alertsAnytime: true } })
  await loud.work()
  expect(loud.got()).toHaveLength(1)
})

test('keeps what is waiting, and sends it again when asked', async () => {
  const app = await connected({ bookmarks: true })
  const { client, pages, id } = app
  await client.call('feeds.add', { url: feed })
  await app.work()
  delete pages[hook]
  await client.call('articles.mark', { ids: [await idOf(app, 'One')], bookmarked: true })
  for (let day = 0; day < 20; day++) for (let part = 0; part < 4; part++) await app.work(361)
  expect((await client.call('connections.list', {}))[0]).toMatchObject({ waiting: 0, lost: 1 })
  pages[hook] = 'ok'
  await client.call('connections.change', { id, sends: { alerts: true } })
  expect(await client.call('connections.retry', { id })).toMatchObject({
    error: null,
    waiting: 0,
    lost: 0,
  })
  expect(app.got().at(-1)).toMatchObject({ title: 'One' })
})

test('a bookmark that only reached the page of a hotel is sent again', async () => {
  const home = 'http://home.example/in'
  let isHotel = false
  const app = await connected({ bookmarks: true }, 'webhook', { url: home }, (url) => {
    if (!isHotel) return undefined
    const page = '<!DOCTYPE html><title>Hotel | Login</title>'
    // No network can put its page in the place of an encrypted website.
    if (url !== home) return Promise.reject(new Error('refused'))
    const answer = { ok: true, status: 200, text: page, headers: new Headers() }
    return Promise.resolve({ ...answer, url: 'http://192.168.1.1/login', turnedToGet: true })
  })
  await app.client.call('feeds.add', { url: feed })
  app.pass(1)
  isHotel = true
  await app.client.call('articles.mark', { ids: [await idOf(app, 'One')], bookmarked: true })
  await app.work()
  const [connection] = await app.client.call('connections.list', {})
  expect(connection).toMatchObject({ waiting: 1, error: expect.stringContaining('sign in first') })
  isHotel = false
  app.pages[home] = 'ok'
  await app.work(5)
  expect(app.got(home).map(({ title }) => title)).toEqual(['One', 'One'])
})

test('a bookmark goes to a script at home once, also while the internet is gone', async () => {
  const script = 'http://192.168.1.5/save'
  let isGone = false
  const app = await connected({ bookmarks: true }, 'webhook', { url: script }, (url) => {
    if (url !== script) return isGone ? Promise.reject(new Error('ENOTFOUND')) : undefined
    const text = '<!DOCTYPE html><title>Saved</title>'
    return Promise.resolve({ ok: true, status: 200, url, text, headers: new Headers() })
  })
  await app.client.call('feeds.add', { url: feed })
  app.pass(1)
  isGone = true
  await app.client.call('articles.mark', { ids: [await idOf(app, 'One')], bookmarked: true })
  for (let round = 0; round < 6; round++) await app.work(10)
  expect(app.got(script).map(({ title }) => title)).toEqual(['One'])
})

test('takes a key without the signs around it that nobody sees', async () => {
  const keys: unknown[] = []
  const { client } = await setup({}, {}, (_, options) => {
    keys.push(options?.headers?.Authorization)
    return undefined
  })
  const values = { url: 'https://read.example/\u200b', key: '\u200bmy key\ufeff ' }
  const save = () => client.call('connections.save', { connector: 'readeck', values })
  await expect(save()).rejects.toThrow('read.example')
  expect(keys).toEqual(['Bearer my key'])
})

test('does not add an article twice whose id at the service is unknown', async () => {
  const values = { url: 'https://read.example', key: 'k' }
  const app = await connected({ bookmarks: true }, 'readeck', values)
  const api = `${values.url}/api/bookmarks`
  app.pages[api] = '{}'
  await app.client.call('feeds.add', { url: feed })
  await app.work()
  const id = await idOf(app, 'One')
  await app.client.call('articles.mark', { ids: [id], bookmarked: true })
  await app.work()
  await app.client.call('articles.note', { id, text: 'Later' })
  await app.work()
  expect(app.got(api)).toHaveLength(1)
  expect((await app.client.call('connections.list', {}))[0]).toMatchObject({ waiting: 0, lost: 0 })
})

test('waits longer when Apprise could not reach everyone', async () => {
  const url = 'https://apprise.example/notify/flugpost'
  // At first Apprise itself is away. That reached nobody, so it does not count.
  const answers = [502, 502, 424, 424, 424]
  const tried: number[] = []
  const app = await setup({ [feed]: rss('Alpha', [{ title: 'One' }]) }, {}, (address) => {
    if (address !== url) return
    tried.push((app.engine.system.now() - start) / 60_000)
    const status = answers.shift() ?? 200
    return Promise.resolve({ ok: status === 200, status, url, text: '', headers: new Headers() })
  })
  const { client, engine, pass } = app
  await client.call('settings.update', { digests: { daily: false } })
  await client.call('feeds.add', { url: feed })
  const { id } = await client.call('connections.save', {
    connector: 'apprise',
    values: { url },
    sends: { bookmarks: true, summaries: false, alerts: false, news: false },
    test: false,
  })
  const wait = async (minutes: number) => {
    for (let minute = 0; minute < minutes; minute++) {
      pass(1)
      await engine.tick()
    }
  }
  await wait(1)
  const { articles } = await client.call('articles.list', { view: 'all' })
  await client.call('articles.mark', { ids: articles.map(({ id }) => id), bookmarked: true })
  await wait(400)
  expect(tried.map((time) => time - (tried[0] ?? 0))).toEqual([0, 2, 6, 18, 162])
  expect((await client.call('connections.list', {}))[0]).toMatchObject({ waiting: 0, lost: 1 })
  expect(await client.call('connections.retry', { id })).toMatchObject({ waiting: 0, lost: 0 })
})

test('sends a note that was written later', async () => {
  const app = await connected({ bookmarks: true }, 'discord')
  const { client, pages } = app
  await client.call('feeds.add', { url: feed })
  const { id } = await client
    .call('connections.save', {
      connector: 'siyuan',
      values: { url: 'http://siyuan.local', key: 'k', notebook: 'b' },
      sends: { bookmarks: true },
      test: false,
    })
    .catch(() => ({ id: '' }))
  expect(id).toBe('') // It looks for the notebook first, and there is none yet.
  pages['http://siyuan.local/api/notebook/lsNotebooks'] = JSON.stringify({
    code: 0,
    data: { notebooks: [{ id: 'b', name: 'b' }] },
  })
  const place = 'http://siyuan.local/api/filetree/createDocWithMd'
  pages[place] = JSON.stringify({ code: 0, data: 'doc' })
  await client.call('connections.save', {
    connector: 'siyuan',
    values: { url: 'http://siyuan.local', key: 'k', notebook: 'b' },
    test: false,
  })
  const article = await idOf(app, 'One')
  await app.work()
  await client.call('articles.mark', { ids: [article], bookmarked: true })
  await app.work()
  await client.call('articles.note', { id: article, text: 'Ask Ada about this' })
  await app.work()
  await app.work()
  const [first, note, ...rest] = app.got(place)
  expect(rest).toEqual([])
  expect(first.path).toContain('One')
  expect(first.markdown).not.toContain('Ada')
  expect(note.path).toContain('Note')
  expect(note.markdown).toContain('Ask Ada about this')

  // The article must not come a second time, also when it is long ago.
  app.pass(100 * 24 * 60)
  await app.engine.prune()
  await client.call('articles.note', { id: article, text: 'Ada has answered' })
  await app.work()
  const sent = app.got(place)
  expect(sent).toHaveLength(3)
  expect(sent[2].path).toContain('Note')
})

test('keeps what was connected and disconnected while a slow service still answered', async () => {
  let answer = () => {}
  const waiting = new Promise<void>((resolve) => {
    answer = resolve
  })
  const { client } = await setup({}, {}, (url) =>
    url === hook ? waiting.then(() => replyOf(url)) : replyOf(url),
  )
  const save = (name: string, url: string) =>
    client.call('connections.save', { connector: 'webhook', name, values: { url } })
  const { id } = await save('Old', 'https://old.example')
  const slow = save('Slow', hook)
  await new Promise((resolve) => setTimeout(resolve, 20))
  await save('New', 'https://new.example')
  await client.call('connections.remove', { id })
  answer()
  await slow
  const names = (await client.call('connections.list', {})).map(({ name }) => name)
  expect(names).toEqual(['New', 'Slow'])
})

const replyOf = async (url: string): Promise<HttpResponse> => ({
  ok: true,
  status: 200,
  url,
  text: 'ok',
  headers: new Headers(),
})

test('asks for a real address and for nothing a service cannot take', async () => {
  const { client } = await setup()
  const save = (connector: string, values: Record<string, string>, sends = {}) =>
    client.call('connections.save', { connector, values, sends, test: false })
  for (const url of ['not a place', 'http://', 'ftp://x', 'https://a b.example'])
    await expect(save('webhook', { url })).rejects.toThrow('is not a web address')
  await save(
    'pagerduty',
    { key: 'k', severity: 'error' },
    { alerts: true, news: true, bookmarks: true },
  )
  const [connection] = await client.call('connections.list', {})
  expect(connection?.sends).toEqual({
    alerts: true,
    bookmarks: false,
    summaries: false,
    news: false,
  })
})

test('writes Markdown the way each chat wants it', () => {
  const text =
    '# Big **news**\n\nFrom [A & B](https://a.example/x?a=1&b=2) <users/all>\n\n- one\n- *two*'
  expect(asTelegram(text)).toBe(
    '<b>Big <b>news</b></b>\n\nFrom <a href="https://a.example/x?a=1&amp;b=2">A &amp; B</a> &lt;users/all&gt;\n\n• one\n• <i>two</i>',
  )
  expect(asSlack(text)).toBe(
    '*Big news*\n\nFrom <https://a.example/x?a=1&b=2|A &amp; B> &lt;users/all&gt;\n\n• one\n• _two_',
  )
  expect(asGoogleChat(text)).toContain('A & B> ‹users/all>')
  expect(asText(text)).toBe(
    'Big news\n\nFrom A & B (https://a.example/x?a=1&b=2) <users/all>\n\n• one\n• two',
  )
  expect(asHtml('a\n\n![x](https://a.example/i.png)')).toContain(
    '<img src="https://a.example/i.png" alt="x" />',
  )
  expect(asHtml('<script>alert(1)</script>')).not.toContain('<script')
})

test('keeps the numbers of a list in every chat', () => {
  const inHtml = (list: string) => asHtml(list).replace(/\n/g, '')
  // An AI often writes something between two items. For Markdown, a new list then begins at 2.
  const story = '1. One\n\nMore about it.\n\n2. Two\n3. Three'
  for (const write of [asTelegram, asSlack, asGoogleChat, asText])
    expect(write(story), write.name).toBe('1. One\n\nMore about it.\n\n2. Two\n3. Three')
  expect(inHtml(story)).toBe(
    '<ol><li>One</li></ol><p>More about it.</p><ol start="2"><li>Two</li><li>Three</li></ol>',
  )
  expect(asSlack('- News\n\n  9. Nine\n  10. Ten\n- More')).toBe(
    '• News\n   9. Nine\n   10. Ten\n• More',
  )
  expect(asTelegram('0. Zero\n1. One')).toBe('0. Zero\n1. One')
})

test('keeps the lines and paragraphs of an item together', () => {
  const written = (...lines: string[]) => asText(lines.join('\n'))
  // A line that begins at the edge would look as if it were no part of the item, or an item itself.
  expect(written('1. **One:** all [of it](https://a.example/)  ', '   below', '2. Two')).toBe(
    '1. One: all of it (https://a.example/)\n   below\n2. Two',
  )
  expect(
    written(
      '- **One**',
      '',
      '  All *about* it.',
      '',
      '  ![x](https://a.example/i.png)',
      '',
      '  1. In',
      '',
      '     > 3. b',
      '     > 4. c',
      '',
      '     - deep',
      '',
      '  Below.',
      '- | A | B |',
      '  | --- | --- |',
      '  | 1 | 2 |',
    ),
  ).toBe(
    '• One\n   All about it.\n   1. In\n      3. b\n      4. c\n      • deep\n   Below.\n• A | B\n   1 | 2',
  )
  const code = '1. Run:\n\n   ```\n   a\n     b\n   ```'
  expect(asTelegram(code)).toBe('1. Run:\n<pre>a\n  b</pre>')
  expect(asSlack(code)).toBe('1. Run:\n```a\n  b```')
})

test('keeps the words of a quote in one line', () => {
  const quote = '> We don\'t pay "now", **they** said.'
  expect(asText(quote)).toBe('We don\'t pay "now", they said.')
  expect(asText(`- So:\n  ${quote}`)).toBe('• So:\n   We don\'t pay "now", they said.')
  expect(asText('> One\n>\n> Two')).toBe('One\nTwo')
})

test('keeps keys and content on their way through redirects', async () => {
  const seen: { url: string; method?: string; key: string | null }[] = []
  const http = httpOver(async (url, { method, headers }) => {
    seen.push({ url, method, key: new Headers(headers).get('x-key') })
    const to: Record<string, [number, string]> = {
      'http://app.example/in': [301, 'https://app.example/in'],
      'https://app.example/moved': [302, 'https://app.example/sign-in'],
      'https://app.example/away': [307, 'https://other.example/in'],
      'https://app.example/home': [302, 'http://192.168.1.1/'],
    }
    const [status, location] = to[url] ?? [200, '']
    return new Response(status === 200 ? 'ok' : null, { status, headers: { location } })
  })
  const send = (url: string, own = true) =>
    http(url, { method: 'POST', body: 'x', headers: { 'X-Key': 'secret' }, own })
  expect((await send('http://app.example/in')).turnedToGet).toBeUndefined()
  expect(seen.at(-1)).toEqual({ url: 'https://app.example/in', method: 'POST', key: 'secret' })
  expect((await send('https://app.example/moved')).turnedToGet).toBe(true)
  await send('https://app.example/away')
  expect(seen.at(-1)).toEqual({ url: 'https://other.example/in', method: 'POST', key: null })
  await expect(send('https://app.example/home', false)).rejects.toThrow('your own network')
  expect((await send('https://app.example/home')).ok).toBe(true)
})

test('says that a service cannot be reached, wherever it is asked', async () => {
  for (const connector of ['obsidian', 'joplin']) {
    const { engine, client } = await setup()
    engine.system.http = async () => {
      throw new TypeError('fetch failed')
    }
    await expect(
      client.call('connections.save', {
        connector,
        values: { url: 'http://pc.example:1', key: 'k' },
      }),
    ).rejects.toThrow('pc.example:1 could not be reached')
  }
})

test('tells colleagues which words come from an AI', () => {
  const ai = 'AI title. Original title: You will not believe this *phone*'
  const item = { id: '1', kind: 'article', title: 'Battery lasts a week', url: null } as const
  const words = { ...item, text: 'A test.', markdown: 'A test.', tags: [], outlet: 'Alpha', ai }
  expect(said(words)).toBe(`Alpha\n${ai}\nA test.`)
  expect(asMarkdown(words)).toContain('You will not believe this \\*phone\\*')
  // The whole text of the outlet is not from an AI, only the title above it.
  const outlet = { ...words, markdown: 'The *whole* text.' }
  const both = 'AI title and summary. Original title: Shock'
  const mixed = asMarkdown({ ...outlet, ai: both, originalTitle: 'Shock' })
  expect(mixed).toContain('AI title. Original title: Shock')
  expect(asMarkdown({ ...outlet, ai: 'AI summary.' })).not.toContain('AI')
})

test('writes a file for every test, also after a person deleted the first one', async () => {
  const files = new Map<string, string>()
  const app = await setup({})
  const { system } = app.engine
  system.http = async (url, { method = 'GET', body = '' } = {}) => {
    const name = decodeURIComponent(url.split('/vault/')[1] ?? '')
    if (method === 'PUT') files.set(name, body)
    const text = files.get(name)
    const status = text === undefined ? 404 : 200
    return { ok: status < 300, status, url, text: text ?? '', headers: new Headers() }
  }
  const { id } = await app.client.call('connections.save', {
    connector: 'obsidian',
    values: { url: 'http://127.0.0.1:27123', key: 'k', folder: 'News' },
  })
  expect([...files.keys()]).toEqual(['News/Flugpost is connected.md'])
  files.clear()
  for (const count of [1, 2, 3]) {
    await app.client.call('connections.test', { id })
    expect(files.size).toBe(count)
  }
})

test('says why a service refused', () => {
  const said = (status: number, answer: unknown) =>
    refusal('https://api.example/x', {
      status,
      text: typeof answer === 'string' ? answer : JSON.stringify(answer),
    } as HttpResponse).message
  const reason = (answer: unknown) => /: (.+)$/.exec(said(400, answer))?.[1]
  expect(reason({ type: 'error', code: 'x1', message: 'The "Status" column is missing.' })).toBe(
    'The "Status" column is missing.',
  )
  expect(reason({ error: { type: 'mapping', reason: 'No such field' }, status: 400 })).toBe(
    'No such field',
  )
  expect(reason({ text: 'Invalid token', code: 4 })).toBe('Invalid token')
  expect(reason({ errors: { summary: 'is required' } })).toBe('summary: is required')
  expect(reason({ errors: [{ detail: 'Too long' }] })).toBe('Too long')
  expect(reason('no_team')).toBe('no_team')
  expect(reason('<html><title>Oops</title></html>')).toBeUndefined()
  expect(said(404, { object: 'error', message: 'Share the page with the integration.' })).toBe(
    'api.example knows nothing at this address. Check what you entered: Share the page with the integration.',
  )
})

test('sends to any other service exactly what was entered', async () => {
  const address = 'https://ntfy.example/api/items/'
  const app = await connected({ bookmarks: true }, 'api', {
    url: address,
    method: 'POST',
    body: 'token=abc&message=New article: {title}',
  })
  app.pages[address] = 'ok'
  await app.client.call('feeds.add', { url: feed })
  await app.work(5)
  await app.client.call('articles.mark', { ids: [await idOf(app, 'One')], bookmarked: true })
  await app.work(90)
  expect(app.requests).toContainEqual({
    url: address,
    body: 'token=abc&message=New+article:+One',
  })
})

const lost = () => Promise.reject(new Error('The operation was aborted due to timeout'))
const json = async (url: string, status: number, answer: unknown): Promise<HttpResponse> => ({
  ...(await replyOf(url)),
  ok: status < 300,
  status,
  text: JSON.stringify(answer),
})

test('looks for an issue before it writes it again after a lost answer', async () => {
  const issues: { title: string; body: string; created_at: string }[] = []
  let isLost = true
  let isBroken = false
  const asked: string[] = []
  const app = await connected(
    { bookmarks: true },
    'github',
    { repo: 'me/notes', key: 'k', labels: '' },
    (url, { method = 'GET', body = '' } = {}) => {
      if (!url.startsWith('https://api.github.com/')) return
      asked.push(method)
      if (method === 'GET') return isBroken ? json(url, 500, {}) : json(url, 200, issues)
      issues.push({ ...JSON.parse(body), created_at: '2026-01-01T00:00:00Z' })
      return isLost ? lost() : json(url, 201, {})
    },
  )
  const { client } = app
  await client.call('feeds.add', { url: feed })
  await app.work()
  const mark = async (title: string) => {
    asked.length = 0
    await client.call('articles.mark', { ids: [await idOf(app, title)], bookmarked: true })
    await app.work()
  }
  await mark('One')
  expect(asked).toEqual(['POST'])
  expect((await client.call('connections.list', {}))[0]).toMatchObject({ waiting: 1 })
  await app.work(5)
  // It is there, so that is enough.
  expect(asked).toEqual(['POST', 'GET'])
  expect((await client.call('connections.list', {}))[0]).toMatchObject({ waiting: 0, lost: 0 })
  expect(issues).toHaveLength(1)

  // Without an answer to the search, twice is better than never.
  isBroken = true
  await mark('Two')
  isLost = false
  await app.work(5)
  expect(asked).toEqual(['POST', 'GET', 'POST'])
  expect(issues.map(({ title }) => title)).toEqual(['One', 'Two', 'Two'])

  // What a person sends themselves goes there each time, without a search.
  asked.length = 0
  const articleId = await idOf(app, 'One')
  await client.call('connections.send', { id: app.id, articleId })
  expect(asked).toEqual(['POST'])
  expect(issues).toHaveLength(4)
})

test('sends again what a search does not find', async () => {
  const issues: unknown[] = [
    // About the same article, but without what the person wrote about it.
    { title: 'One', body: 'https://site.example/One', created_at: '2026-01-01T00:00:00Z' },
  ]
  let isAway = true
  const app = await connected(
    { bookmarks: true },
    'github',
    { repo: 'me/notes', key: 'k', labels: '' },
    (url, { method = 'GET', body = '' } = {}) => {
      if (!url.startsWith('https://api.github.com/')) return
      if (method === 'GET') return json(url, 200, issues)
      if (isAway) return lost()
      issues.push(JSON.parse(body))
      return json(url, 201, {})
    },
  )
  await app.client.call('feeds.add', { url: feed })
  await app.work()
  await app.client.call('articles.note', { id: await idOf(app, 'One'), text: 'For Ada' })
  await app.work()
  isAway = false
  await app.work(5)
  expect(issues).toHaveLength(2)
})

test('gives every try the same id, and a new note or a person another one', async () => {
  let isLost = true
  const app = await connected({ bookmarks: true }, 'webhook', { url: hook }, (url) =>
    url === hook && isLost ? lost() : undefined,
  )
  const { client } = app
  await client.call('feeds.add', { url: feed })
  await app.work()
  const articleId = await idOf(app, 'One')
  await client.call('articles.mark', { ids: [articleId], bookmarked: true })
  await app.work()
  await app.work(5)
  isLost = false
  await app.work(10)
  await client.call('articles.note', { id: articleId, text: 'For Ada' })
  await app.work()
  for (const _ of [1, 2]) await client.call('connections.send', { id: app.id, articleId })
  // Back to the note from before, which has to arrive as well.
  for (const text of ['For Bob', 'For Ada']) {
    app.pass(1)
    await client.call('articles.note', { id: articleId, text })
    await app.work()
  }
  const [first, second, third, ...others] = app.got().map(({ delivery }) => delivery)
  expect(first).toMatch(/^[\da-f]{32}$/)
  expect([second, third]).toEqual([first, first])
  expect(others).toHaveLength(5)
  expect(new Set([first, ...others]).size).toBe(6)
  expect(new Set(app.got().map(({ id }) => id)).size).toBe(1)
})

test('sends a later note once, although the article is there already', async () => {
  const notes = new Map<string, { title: string; body: string }>()
  let isLost = true
  const app = await connected(
    { bookmarks: true },
    'joplin',
    { url: 'http://joplin.example', key: 'k' },
    (url, { method = 'GET', body = '' } = {}) => {
      if (!url.startsWith('http://joplin.example/')) return
      const id = /notes\/(\w+)/.exec(url)?.[1] ?? ''
      if (method === 'GET') return json(url, notes.has(id) ? 200 : 404, {})
      const note = JSON.parse(body)
      if (notes.has(note.id)) return json(url, 500, { error: 'UNIQUE constraint failed' })
      notes.set(note.id, note)
      return isLost ? lost() : json(url, 200, {})
    },
  )
  const { client } = app
  await client.call('feeds.add', { url: feed })
  await app.work()
  const id = await idOf(app, 'One')
  await client.call('articles.mark', { ids: [id], bookmarked: true })
  await app.work()
  await app.work(5)
  await client.call('articles.note', { id, text: 'For Ada' })
  await app.work()
  await app.work(5)
  isLost = false
  await app.work(60)
  expect([...notes.values()].map(({ title }) => title)).toEqual(['One', 'Note: One'])
  expect((await client.call('connections.list', {}))[0]).toMatchObject({ waiting: 0, lost: 0 })
})

test('does not take one later note for another', async () => {
  const drafts: { subject: string; body: string; creation_date: string }[] = []
  let isRefused = false
  const app = await connected({ bookmarks: true }, 'buttondown', { key: 'k' }, (url, options) => {
    if (!url.startsWith('https://api.buttondown.com/')) return
    if (!options?.body) return json(url, 200, { results: drafts })
    if (isRefused) return json(url, 503, {})
    const creation_date = '2026-12-23T12:00:00Z'
    drafts.push({ creation_date, ...JSON.parse(options.body) })
    return json(url, 201, {})
  })
  await app.client.call('feeds.add', { url: feed })
  await app.work()
  const id = await idOf(app, 'One')
  for (const text of ['First', 'Second', 'Third']) {
    await app.client.call('articles.note', { id, text })
    isRefused = text === 'Third'
    await app.work()
    isRefused = false
    await app.work(5)
  }
  expect(drafts).toHaveLength(3)
  expect(drafts[2]?.body).toContain('Third')
})

test('looks first when Flugpost was closed while it sent something', async () => {
  const issues: object[] = []
  let isClosed = false
  const service: Parameters<typeof setup>[2] = (url, { body } = {}) => {
    if (!url.startsWith('https://api.github.com/')) return
    if (!body) return json(url, 200, issues)
    issues.push({ ...JSON.parse(body), created_at: '2026-12-23T12:00:00Z' })
    isClosed = true
    return new Promise(() => {})
  }
  const db = openNodeDb(':memory:')
  const values = { repo: 'me/notes', key: 'k', labels: '' }
  const app = await connected({ bookmarks: true }, 'github', values, service, db)
  await app.client.call('feeds.add', { url: feed })
  await app.work()
  await app.client.call('articles.mark', { ids: [await idOf(app, 'One')], bookmarked: true })
  void app.work()
  await vi.waitFor(() => expect(isClosed).toBe(true))

  const later = await setup(app.pages, {}, service, { ...db })
  later.pass(10)
  await later.engine.tick()
  expect(issues).toHaveLength(1)
  const [state] = await later.client.call('connections.list', {})
  expect(state).toMatchObject({ waiting: 0, lost: 0, error: null })
})

test.each([
  ['raindrop', 'api.raindrop.io/rest/v1', { key: 'k' }],
  ['linkwarden', 'links.example/api/v1', { url: 'https://links.example', key: 'k' }],
])('adds a note to the bookmark that arrived in %s before it', async (id, host, values) => {
  const saved: Record<string, unknown>[] = []
  const app = await connected({ bookmarks: true }, id, values, (url, { method, body } = {}) => {
    if (!url.startsWith(`https://${host}`)) return
    const [first] = saved
    if (url.endsWith('/exists')) return json(url, 200, { ids: saved.map(() => 1) })
    if (url.includes('/search')) return json(url, 200, { data: { links: saved } })
    if (method === 'GET') return json(url, 200, { item: first, response: first })
    if (method === 'PUT') {
      Object.assign(first ?? {}, JSON.parse(body ?? ''))
      return json(url, 200, {})
    }
    saved.push({ id: 1, ...JSON.parse(body ?? '') })
    return lost()
  })
  await app.client.call('feeds.add', { url: feed })
  await app.work()
  const article = await idOf(app, 'One')
  await app.client.call('articles.mark', { ids: [article], bookmarked: true })
  await app.work()
  await app.client.call('articles.note', { id: article, text: 'For Ada' })
  await app.work(5)
  expect(saved).toHaveLength(1)
  expect(JSON.stringify(saved)).toContain('For Ada')
})

test('changes a bookmark whose id came back only from the search', async () => {
  const bookmarks: { id: string; url: string; note?: string }[] = []
  const log: string[] = []
  const app = await connected(
    { bookmarks: true },
    'readeck',
    { url: 'https://read.example', key: 'k' },
    (url, { method = 'GET', body = '' } = {}) => {
      if (!url.startsWith('https://read.example/')) return
      log.push(method)
      const id = /bookmarks\/(\w+)/.exec(url)?.[1]
      const known = bookmarks.find((entry) => entry.id === id)
      if (method === 'GET') return json(url, 200, known ?? bookmarks)
      if (known) return json(url, 200, Object.assign(known, JSON.parse(body)))
      bookmarks.push({ id: `b${bookmarks.length}`, ...JSON.parse(body) })
      return lost()
    },
  )
  const { client } = app
  await client.call('feeds.add', { url: feed })
  await app.work()
  const id = await idOf(app, 'One')
  // Readeck takes a note only with a second request, and that was never sent.
  await client.call('articles.note', { id, text: 'For Ada' })
  await app.work()
  await app.work(5)
  expect(log).toEqual(['POST', 'GET', 'GET', 'PATCH'])
  expect(bookmarks).toMatchObject([{ note: 'For Ada' }])
  await client.call('articles.note', { id, text: 'For Bob' })
  await app.work()
  expect(bookmarks).toMatchObject([{ note: 'For Bob' }])
})
