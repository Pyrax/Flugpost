import { expect, test } from 'vitest'
import { connect, summary } from './connect.ts'

test('never cuts an emoji in half', async () => {
  const { prepare, send } = connect('discord')
  await prepare({ url: 'https://discord.com/api/webhooks/1/x' })
  for (const start of ['', 'a'])
    expect((await send({ title: start + '🚂'.repeat(200) })).body).not.toMatch(/\\ud83d(?!\\u)/i)
  const phone = connect('ntfy')
  await phone.prepare({ url: 'ntfy.sh/mine' })
  const { json } = await phone.send({ title: '🚂'.repeat(400) })
  expect(new TextEncoder().encode(json.title).length).toBeLessThanOrEqual(1000)
  expect(JSON.stringify(json.title)).not.toContain('\\ud83d')
})

test('finds the address, the room and the group behind what a person has', async () => {
  const matrix = connect('matrix', {
    '/.well-known/matrix/client': { 'm.homeserver': { base_url: 'https://matrix.example.org/' } },
    '/login': { access_token: 't' },
    '/join/': { room_id: '!abc:example.org' },
  })
  const ready = await matrix.prepare({
    url: 'example.org',
    user: '@bot:example.org',
    password: 'secret',
    room: 'https://matrix.to/#/!abc:example.org?via=example.org',
  })
  expect(ready).toMatchObject({ password: '', room: '!abc:example.org' })
  expect(matrix.sent.map(({ url }) => url)).toEqual([
    'https://example.org/.well-known/matrix/client',
    'https://matrix.example.org/_matrix/client/v3/login',
    'https://matrix.example.org/_matrix/client/v3/join/!abc%3Aexample.org',
  ])

  const zulip = connect('zulip')
  await zulip.prepare({ url: 'https://a.zulipchat.com/#narrow/channel/5-news', channel: '#news' })
  const { url, body } = await zulip.send({ title: '`npm audit` for @**all**' })
  expect(url).toBe('https://a.zulipchat.com/api/v1/messages')
  expect(decodeURIComponent(body)).not.toMatch(/\\|@\*\*all/)

  const signal = connect('signal', {
    '/v1/groups/': [
      { id: 'group.left', name: 'Family', member: false },
      { id: 'group.mine', name: 'Family', member: true },
    ],
  })
  await signal.prepare({ url: 'http://127.0.0.1:8080', from: '+49 (151) 123-45', to: 'family' })
  expect((await signal.send()).json).toMatchObject({
    number: '+4915112345',
    recipients: ['group.mine'],
  })
  await signal.prepare({ url: 'http://127.0.0.1:8080', from: '+4915112345', to: '+49 152 1' })
  expect((await signal.send()).json.recipients).toEqual(['+491521'])
})

test('finds a project that is not on the first page', async () => {
  const { sent, prepare } = connect(
    'vikunja',
    {
      'page=2': [{ id: 60, title: 'News' }],
      'page=1': [
        { id: -3, title: 'News' },
        { id: 4, title: 'Newsletter' },
      ],
    },
    { 'x-pagination-total-pages': '2' },
  )
  expect(await prepare({ url: 'https://tasks.example.org', project: 'news' })).toMatchObject({
    projectId: '60',
  })
  expect(sent).toHaveLength(2)
  const linear = connect('linear', {
    linear: { data: { teams: { nodes: [{ id: 't', name: 'Design' }] } } },
  })
  await linear.prepare({ key: 'k', team: 'design' })
  expect(linear.sent[0]?.json.variables).toEqual({ name: 'design' })
})

test('does not take the wrong address for the right one', async () => {
  const clickup = connect('clickup')
  await expect(
    clickup.prepare({ list: 'https://app.clickup.com/9012345678/v/l/5-90123456-1' }),
  ).rejects.toThrow('not the address of a list')
  for (const list of [
    'https://app.clickup.com/9001/v/l/8cb-901100123456-1',
    'https://app.clickup.com/9001/v/l/6-901100123456-1',
    'https://app.clickup.com/9001/v/l/li/901100123456',
  ])
    expect((await clickup.prepare({ list })).listId, list).toBe('901100123456')

  const jira = connect('jira')
  const board = 'https://company.atlassian.net/jira/software/projects/SEC/boards/1?x=y'
  await expect(jira.prepare({ url: board, key: 'k' })).rejects.toThrow('email address')
  await jira.prepare({ url: board, user: 'a@example.org', key: 'k' })
  expect((await jira.send()).url).toBe('https://company.atlassian.net/rest/api/2/issue')
  await jira.prepare({ url: 'https://jira.example.org/jira/', key: 'k' })
  expect((await jira.send()).url).toBe('https://jira.example.org/jira/rest/api/2/issue')
})

test('stays below what Webex takes, and shows words in angle brackets', async () => {
  const { prepare, send } = connect('webex', { '/rooms': { items: [{ id: 'r', title: 'News' }] } })
  await prepare({ key: 'k', room: 'news' })
  const { json } = await send({ title: 'The <dialog> element' })
  expect(json.markdown).toContain('The &lt;dialog> element')
  // Other chats know no HTML and would show the code. A summary comes with it.
  const today = { ...summary, markdown: json.markdown }
  expect((await send(today)).json.markdown).toContain('The &lt;dialog> element')
  for (const id of ['discord', 'teams', 'mattermost', 'zulip']) {
    const chat = connect(id)
    await chat.prepare({ url: 'https://chat.example/hook' })
    const { body } = await chat.send(today)
    expect(decodeURIComponent(body.replaceAll('+', ' '))).toContain('The <dialog> element')
  }
  const long = await send({ ...summary, markdown: 'Поезд '.repeat(2000) })
  expect(new TextEncoder().encode(long.json.markdown).length).toBeLessThanOrEqual(7439)
})

test('writes notes the way each program reads them', async () => {
  const markdown =
    '## Politics\n\n- One\n- Two\n\n```\n- code\n```\n\nText ![pic](https://x.example/i.jpg) more'
  const item = { markdown, tags: ['My rule', 'news'] }
  const logseq = await connect('logseq').send(item)
  const [, text] = logseq.json.args
  expect(text).toContain('#[[My rule]] #news')
  expect(text).toContain('**Politics**\n\n* One\n* Two\n\n```\n- code\n```')

  const notion = await connect('notion').send(item)
  expect(notion.json).toMatchObject({
    markdown: expect.stringContaining('![pic](https://x.example/i.jpg)\n\nText  more'),
    markdown_version: 'v2',
  })
  const picture = '![pic](https://x.example/i.jpg)'
  for (const [text, better] of [
    // An example of how to write a picture is no picture.
    ['Write `![a](b.png)` here.', 'Write `![a](b.png)` here.'],
    [`Write \`${picture}\` for ${picture}.`, `${picture}\n\nWrite \`${picture}\` for .`],
    [`\`\`\`\n${picture}\n\n${picture}\n\`\`\``, `\`\`\`\n${picture}\n\n${picture}\n\`\`\``],
    [`- ${picture}\n- ${picture}\n\nEnd.`, `${picture}\n\n${picture}\n\nEnd.`],
    [`1. ${picture}\n    \n    First.\n2. Second.`, `${picture}\n\n1. First.\n2. Second.`],
  ])
    expect((await connect('notion').send({ markdown: text })).json.markdown).toContain(better)
  const wallabag = connect('wallabag', { '/token': { access_token: 't' } })
  expect((await wallabag.send({ tags: ['Tesla, Musk', 'news'] })).json.tags).toBe('Tesla Musk,news')
})

test('saves a page in Confluence although its title is taken', async () => {
  const taken = 'A page with this title already exists'
  const wiki = connect('confluence', {
    '/spaces?keys=NEWS': { results: [{ id: '5' }] },
    '/pages': [400, { message: taken }],
  })
  await expect(
    wiki.prepare({ url: 'https://a.atlassian.net/wiki/spaces/NEWS', key: 'k', space: 'NEWS' }),
  ).rejects.toThrow('email address')
  await wiki.prepare({
    url: 'https://a.atlassian.net/wiki/spaces/NEWS',
    user: 'a@example.org',
    key: 'k',
    space: 'NEWS',
  })
  await expect(wiki.send({ publishedAt: 86_400_000 })).rejects.toThrow(taken)
  expect(wiki.sent.map(({ url }) => url.replace('https://a.atlassian.net', ''))).toEqual([
    '/wiki/api/v2/spaces?keys=NEWS',
    '/wiki/api/v2/pages',
    '/wiki/api/v2/pages',
  ])
  expect(wiki.sent.slice(1).map(({ json }) => json.title)).toEqual([
    'One (1970-01-02)',
    'One (2026-09-21 14:13:20)',
  ])
  const outline = connect('outline', { list: { data: [{ id: 'c', name: 'News' }] } })
  await outline.prepare({ url: 'https://wiki.example.org/api', key: 'k', collection: 'news' })
  expect(outline.sent[0]).toMatchObject({
    url: 'https://wiki.example.org/api/collections.list',
    json: { query: 'news' },
  })
})

test('only believes that something was saved when the service says so', async () => {
  const siyuan = connect('siyuan', {
    lsNotebooks: {
      data: {
        notebooks: [
          { id: 'old', name: 'News', closed: true },
          { id: 'mine', name: 'News', closed: false },
        ],
      },
    },
    createDocWithMd: { code: -1, msg: 'Query notebook failed', data: null },
  })
  expect(
    (await siyuan.prepare({ url: 'http://127.0.0.1:6806', notebook: 'news' })).notebookId,
  ).toBe('mine')
  await expect(siyuan.send({ markdown: 'From $5 to $10, `$x`' })).rejects.toThrow(
    'Query notebook failed',
  )
  expect(siyuan.sent.at(-1)?.json.markdown).toContain('From \\$5 to \\$10, `$x`')

  const page = '<!doctype html><title>Welcome</title>'
  const plain = connect('wordpress', { rest_route: [201, { id: 1 }], 'blog.example': page })
  await plain.prepare({ url: 'https://blog.example/wp-admin/profile.php', user: 'ada', key: 'k' })
  expect(await plain.send({ title: 'The <dialog> element' })).toMatchObject({
    url: 'https://blog.example/?rest_route=/wp/v2/posts',
    json: { title: 'The &lt;dialog&gt; element' },
  })
  const pretty = connect('wordpress', { '/posts': [200, page], '/wp-json/': { name: 'Blog' } })
  await pretty.prepare({ url: 'https://wp-admin.example/', user: 'ada', key: 'k' })
  await expect(pretty.send()).rejects.toThrow('saved no draft')
  expect(pretty.sent.at(-1)?.url).toBe('https://wp-admin.example/wp-json/wp/v2/posts')
})

test('writes to old and new versions of Memos', async () => {
  const removed = { message: 'API v1 has been removed.' }
  for (const [answers, path] of [
    [{ '/api/v1/': [410, removed] }, '/api/memos'],
    [{}, '/api/v1/memos'],
  ] as const) {
    const memos = connect('memos', answers)
    await memos.prepare({ url: 'https://memos.example/setting#access-token', key: 'k' })
    const { url, json } = await memos.send({
      title: 'The <dialog> element',
      tags: ['Solar power, Wind'],
    })
    expect(url).toBe(`https://memos.example${path}?memoId=${'0123456789abcdef'.repeat(2)}`)
    expect(json.content).toMatch(/^# The &lt;dialog> element.*#Solar-power-Wind$/s)
    // Some feeds put a whole list of words into one tag, which must not leave the rest without room.
    const long = await memos.send({ tags: ['wind '.repeat(2000)], markdown: 'Text. '.repeat(2000) })
    expect(long.json.content).toContain('Text. Text.')
    expect(new TextEncoder().encode(long.json.content).length).toBeLessThan(8000)
  }
  // Every page of Memos answers with success.
  const page = connect('memos', { 'POST ': '<!doctype html>' })
  await page.prepare({ url: 'https://memos.example', key: 'k' })
  await expect(page.send()).rejects.toThrow('does not understand')
})

test('takes the address of any page of Nextcloud and Trilium', async () => {
  const notes = '/index.php/apps/notes/api/v1/notes'
  for (const [url, server] of [
    ['https://cloud.example/apps/notes/#/note/1', 'https://cloud.example'],
    [
      'https://cloud.example/nextcloud/index.php/apps/notes/note/123',
      'https://cloud.example/nextcloud',
    ],
    ['https://apps.example/', 'https://apps.example'],
  ] as const) {
    const cloud = connect('nextcloud')
    await cloud.prepare({ url })
    const { url: address, json } = await cloud.send({ title: 'こ'.repeat(200) })
    expect(address).toBe(server + notes)
    expect(new TextEncoder().encode(json.title).length).toBeLessThanOrEqual(230)
  }
  for (const url of ['http://localhost:8080/#root/pFqD', 'http://localhost:8080/etapi/']) {
    const trilium = connect('trilium')
    await trilium.prepare({ url, key: 'k' })
    expect((await trilium.send()).url).toBe('http://localhost:8080/etapi/create-note')
  }
})

test('repeats what a service says for people', async () => {
  const errors = [
    { message: 'usage-limit', extensions: { userPresentableMessage: 'Your plan is full.' } },
  ]
  await expect(connect('linear', { linear: { errors } }).send()).rejects.toThrow(
    'Linear did not accept this: Your plan is full.',
  )
  const clickup = connect('clickup', {
    clickup: [401, { err: 'Team not authorized', ECODE: 'OAUTH_027' }],
  })
  await expect(clickup.send()).rejects.toThrow('Team not authorized')
  const { prepare, send } = connect('ntfy', {
    'ntfy.sh': [429, { code: 42908, error: 'limit reached: daily message quota reached' }],
  })
  await prepare({ url: 'https://ntfy.sh/mine' })
  await expect(send()).rejects.toThrow(
    'ntfy.sh wants fewer requests at a time: limit reached: daily message quota reached',
  )
})
