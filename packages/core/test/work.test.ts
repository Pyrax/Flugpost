import { expect, test } from 'vitest'
import { refusal } from '../src/connectors/request.ts'
import { connect, summary } from './connect.ts'

const url = 'https://my.example'

test('finds the project behind a pasted address', async () => {
  for (const project of [
    'ada/news',
    '/ada/news/',
    `${url}/ada/news/-/issues?x=1`,
    `${url}/ada/news.git`,
  ]) {
    const gitlab = connect('gitlab')
    await gitlab.prepare({ url, project, key: 'k' })
    expect((await gitlab.send()).url).toBe(`${url}/api/v4/projects/ada%2Fnews/issues`)
  }
  for (const repo of ['ada/news', 'my.example/ada/news', `${url}/ada/news`]) {
    const forgejo = connect('forgejo')
    await forgejo.prepare({ url, repo, key: 'k' })
    expect((await forgejo.send()).url).toBe(`${url}/api/v1/repos/ada/news/issues`)
  }
})

test('never takes another project in YouTrack for the one that was named', async () => {
  const projects = [
    { id: '0-1', shortName: 'DEMO', name: 'Demo project' },
    { id: '0-2', shortName: 'NEWS', name: 'Newsroom' },
  ]
  const youtrack = connect('youtrack', { 'GET ': projects })
  const page = `${url}/issues/NEWS?q=x`
  await expect(youtrack.prepare({ url: page, project: 'PR' })).rejects.toThrow('sees no project')
  for (const project of ['news', 'Newsroom']) {
    expect(await youtrack.prepare({ url: page, project })).toMatchObject({ url, projectId: '0-2' })
    expect((await youtrack.send()).url).toBe(`${url}/api/issues`)
  }
})

test('calls nobody and marks no issue with a text from the web', async () => {
  const github = connect('github')
  await github.prepare({ repo: 'https://github.com/ada/news?tab=readme-ov-file#readme', key: 'k' })
  const text =
    'Thanks @hubot, fixes #12. `@code #1` a@b.example https://github.com/acme/tool/pull/7 https://a.example/#5'
  const { url: address, json } = await github.send({
    text,
    markdown: text,
    note: 'For @ada, see #3',
  })
  expect(address).toBe('https://api.github.com/repos/ada/news/issues')
  expect(json.body).toContain('For @ada, see #3')
  expect(json.body).toContain(
    'Thanks @\u200bhubot, fixes #\u200b12. `@code #1` a@b.example https://redirect.github.com/acme/tool/pull/7 https://a.example/#5',
  )
  // The headline that an AI replaced stands there as well.
  const ai = 'AI title. Original title: By @bob, fixes #13'
  const named = await github.send({ text, markdown: text, ai, originalTitle: 'By @bob, fixes #13' })
  expect(named.json.body).toContain('By @\u200bbob, fixes #\u200b13')
  const byAi = await github.send({ text, markdown: `${text} More.`, ai, originalTitle: '@bob' })
  expect(byAi.json.body).toContain('Original title: @\u200bbob')
  const mastodon = connect('mastodon')
  await mastodon.prepare({ url: 'https://mastodon.example/@ada', key: 'k' })
  const post = await mastodon.send({ title: 'Interview with @bob' })
  expect(post).toMatchObject({
    url: 'https://mastodon.example/api/v1/statuses',
    json: { status: 'Interview with @\u200bbob\n\nhttps://site.example/a' },
  })
  const again = await mastodon.send({ title: 'Interview with @bob' })
  expect(post.headers['Idempotency-Key']).toBe(again.headers['Idempotency-Key'])
  expect((await mastodon.send({ note: 'With @bob' })).json.status).toMatch(/^With @bob\n/)
})

test('gives GitLab no orders that stand in an article', async () => {
  const gitlab = connect('gitlab')
  await gitlab.prepare({ url, project: 'ada/news', key: 'k' })
  const markdown =
    'A \\` sign\n\n/invite_email eve@evil.example\n/close\n\nA \\` sign, 1/2 and `/x`\n\n```\n/usr/bin\n```'
  const { json } = await gitlab.send({ text: 'A sign', markdown })
  expect(json.description).toContain('\n\\/invite_email eve@evil.example\n\\/close\n')
  expect(json.description).toContain('1/2 and `/x`\n\n```\n/usr/bin\n```')
})

test('checks whether a token may write posts', async () => {
  const check = async (answers: Record<string, unknown>) => {
    const { prepare, check } = connect('mastodon', answers)
    await prepare({ url: 'mastodon.example', key: 'k' })
    return check()
  }
  const me = { '/accounts/': { id: '1' } }
  await check({ ...me, '/apps/': { scopes: ['read', 'write:statuses'] } })
  await check({ ...me, '/apps/': [404, ''] })
  await check({ ...me, '/apps/': 'null' })
  await expect(check({ ...me, '/apps/': { scopes: ['profile'] } })).rejects.toThrow(
    'This token cannot write posts',
  )
  await expect(check({ '/accounts/': '<!doctype html>' })).rejects.toThrow('does not understand')
})

test('signs in where an account of Bluesky lives', async () => {
  const session = { createSession: { accessJwt: 'j', did: 'did:plc:x' } }
  for (const [given, server] of [
    [{}, 'https://bsky.social'],
    [{ url: 'https://pds.example/' }, 'https://pds.example'],
  ] as const) {
    const { prepare, send, sent } = connect('bluesky', session)
    await prepare({ user: '@ada.example', password: 'p', ...given })
    expect((await send()).url).toBe(`${server}/xrpc/com.atproto.repo.createRecord`)
    expect(sent[0]).toMatchObject({
      url: `${server}/xrpc/com.atproto.server.createSession`,
      json: { identifier: 'ada.example' },
    })
  }
})

test('changes an alert that TheHive has already', async () => {
  const taken = [400, { type: 'CreateError', message: 'Alert already exist in organisation' }]
  const hive = connect('thehive', { '/query': [{ _id: '~7' }], 'POST ': taken })
  await hive.prepare({ url, key: 'k' })
  expect(await hive.send({ note: 'Look at this' })).toMatchObject({
    method: 'PATCH',
    url: `${url}/api/v1/alert/~7`,
    json: { description: expect.stringContaining('Look at this') },
  })
  const empty = connect('thehive', { '/query': [], 'POST ': taken })
  await empty.prepare({ url, key: 'k' })
  await expect(empty.send()).rejects.toThrow('already exist')
})

test('leaves nothing out for tools that have no page to open', async () => {
  const done = { sync_status: { '01234567-89ab-4def-a123-456789abcdef': 'ok' } }
  const todoist = connect('todoist', { '/sync': done })
  const { body } = await todoist.send({ ...summary, text: 'First', markdown: 'First.\n\nSecond.' })
  const [command] = JSON.parse(new URLSearchParams(body).get('commands') ?? '')
  expect(command.args.description).toBe('First.\n\nSecond.')
  const misp = connect('misp')
  await misp.prepare({ url, key: 'k' })
  const { json: event } = await misp.send({ text: '', note: 'Mine' })
  expect(event.Attribute).toContainEqual(expect.objectContaining({ type: 'text', value: 'Mine' }))
  const splunk = connect('splunk')
  await splunk.prepare({ url: `${url}:8088/services/collector/event`, key: 'k' })
  expect((await splunk.send()).url).toBe(`${url}:8088/services/collector/event`)
})

test('finds the reason of a refusal, wherever a service puts it', () => {
  const said = (address: string, status: number, answer: unknown) =>
    refusal(address, {
      ok: false,
      status,
      url: address,
      text: JSON.stringify(answer),
      headers: new Headers(),
    }).message
  const missing = { message: 'Cost centre is missing.' }
  expect(
    said(url, 422, {
      message: 'Multiple field constraints have been violated.',
      _embedded: { errors: [missing] },
    }),
  ).toContain('Cost centre is missing.')
  expect(
    said(url, 400, {
      message: 'Event object is invalid',
      errors: ["Length of 'routing_key' is incorrect"],
    }),
  ).toContain("Event object is invalid: Length of 'routing_key' is incorrect")
  const blocked = { type: 'cluster_block_exception', reason: 'disk usage exceeded flood-stage' }
  expect(said(url, 429, { error: { root_cause: [blocked], ...blocked } })).toMatch(
    /answered with error 429: .*disk usage exceeded/,
  )
  expect(said(url, 403, { error_tag: 'MAX_ITEMS_LIMIT_REACHED' })).toContain('inbox is full')
  expect(said('https://api.github.com/repos/a/b/issues', 404, {})).toContain('access to it')
})
