import { type Context, UserError } from '../context.ts'
import { github, repoOf } from './notes.ts'
import {
  asMarkdown,
  at,
  basic,
  bearer,
  cut,
  linked,
  parsed,
  pick,
  plain,
  request,
  said,
  toHtml,
  withNote,
} from './request.ts'
import type { Connector, Item } from './types.ts'

const key = { id: 'key', label: 'Key', secret: true }
const labels = { id: 'labels', label: 'Labels', optional: true, placeholder: 'news, security' }

/** Where something should happen with an article. */
export const work: Connector[] = [
  {
    id: 'todoist',
    name: 'Todoist',
    group: 'work',
    help: 'Copy the API token from this page. Each item becomes a task in the inbox.',
    link: 'https://app.todoist.com/app/settings/integrations/developer',
    fields: [{ ...key, label: 'API token' }],
    suggests: {},
    async send(context, { key }, item) {
      await request(context, 'https://api.todoist.com/api/v1/tasks', {
        headers: bearer(key),
        // The name of a task has room for 500 signs, which a long address alone can fill.
        json:
          linked(item).length <= 500
            ? { content: linked(item), description: cut(said(item), 2000) }
            : { content: cut(item.title, 480), description: plain(item, 2000) },
      })
    },
  },
  {
    id: 'github',
    name: 'GitHub issues',
    group: 'work',
    help: 'For example an issue for every alert about a vulnerability. The token needs the permission Issues: Read and write.',
    link: 'https://github.com/settings/personal-access-tokens/new',
    fields: [
      { id: 'repo', label: 'Repository', placeholder: 'name/repository' },
      { ...key, label: 'Token' },
      labels,
    ],
    suggests: {},
    async send(context, { repo = '', key, labels = '' }, item) {
      await request(context, `https://api.github.com/repos/${repoOf(repo)}/issues`, {
        headers: github(key),
        json: { title: cut(item.title, 250), body: issueText(item), labels: wordsOf(labels) },
      })
    },
  },
  {
    id: 'gitlab',
    name: 'GitLab issues',
    group: 'work',
    help: 'Create a token with the scope api in GitLab under Preferences, Access tokens.',
    fields: [
      { id: 'url', label: 'Address', value: 'https://gitlab.com' },
      { id: 'project', label: 'Project', placeholder: 'group/project' },
      { ...key, label: 'Token' },
      labels,
    ],
    suggests: {},
    async send(context, { url = '', project = '', key = '', labels = '' }, item) {
      await request(context, at(url, `/api/v4/projects/${encodeURIComponent(project)}/issues`), {
        headers: { 'PRIVATE-TOKEN': key },
        json: { title: cut(item.title, 250), description: issueText(item), labels },
      })
    },
  },
  {
    id: 'forgejo',
    name: 'Forgejo or Gitea issues',
    group: 'work',
    help: 'Also for Codeberg. Create a token in your settings under Applications, with write access to issues.',
    fields: [
      { id: 'url', label: 'Address', value: 'https://codeberg.org' },
      { id: 'repo', label: 'Repository', placeholder: 'name/repository' },
      { ...key, label: 'Token' },
    ],
    suggests: {},
    async send(context, { url = '', repo = '', key }, item) {
      await request(context, at(url, `/api/v1/repos/${repoOf(repo)}/issues`), {
        headers: { Authorization: `token ${key}` },
        json: { title: cut(item.title, 250), body: issueText(item) },
      })
    },
  },
  {
    id: 'openproject',
    name: 'OpenProject',
    group: 'work',
    help: 'Create an API token in OpenProject under My account, Access tokens. The project is the last part of its address.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://openproject.example.org' },
      { id: 'project', label: 'Project', placeholder: 'my-project' },
      { ...key, label: 'API token' },
    ],
    suggests: {},
    async send(context, { url = '', project = '', key }, item) {
      await request(
        context,
        at(url, `/api/v3/projects/${encodeURIComponent(project)}/work_packages`),
        {
          headers: basic('apikey', key),
          json: {
            subject: cut(item.title, 250),
            description: { format: 'markdown', raw: issueText(item) },
          },
        },
      )
    },
  },
  {
    id: 'youtrack',
    name: 'YouTrack',
    group: 'work',
    help: 'Create a permanent token in your profile under Account Security.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://example.youtrack.cloud' },
      { id: 'project', label: 'Short name of the project', placeholder: 'NEWS' },
      { ...key, label: 'Token' },
    ],
    suggests: {},
    async prepare(context, values) {
      const projects = parsed<{ id: string; shortName: string; name: string }[]>(
        await request(
          context,
          at(values.url ?? '', '/api/admin/projects?fields=id,shortName,name&$top=1000'),
          { method: 'GET', headers: { ...bearer(values.key), Accept: 'application/json' } },
        ),
      )
      const project =
        pick(projects, values.project, ({ shortName }) => shortName) ??
        pick(projects, values.project, ({ name }) => name)
      if (!project) throw new UserError('YouTrack has no project with this name.')
      return { ...values, projectId: project.id }
    },
    async send(context, { url = '', projectId, key }, item) {
      await request(context, at(url, '/api/issues'), {
        headers: { ...bearer(key), Accept: 'application/json' },
        json: { project: { id: projectId }, summary: item.title, description: issueText(item) },
      })
    },
  },
  {
    id: 'monday',
    name: 'monday.com',
    group: 'work',
    help: 'Copy your API token in monday.com under Developers, My access tokens. The text arrives as an update of the new item.',
    fields: [
      {
        id: 'board',
        label: 'Address of the board',
        placeholder: 'https://example.monday.com/boards/…',
      },
      { ...key, label: 'API token' },
    ],
    suggests: {},
    async prepare(_, values) {
      const id = /boards\/(\d+)/.exec(values.board ?? '')?.[1]
      if (!id) throw new UserError('This is not the address of a board in monday.com.')
      return { ...values, boardId: id }
    },
    async send(context, { boardId, key }, item) {
      const { create_item: created } = await monday<{ create_item: { id: string } }>(
        context,
        key,
        'mutation ($board: ID!, $name: String!) { create_item (board_id: $board, item_name: $name) { id } }',
        { board: boardId, name: cut(item.title, 250) },
      )
      try {
        await monday(
          context,
          key,
          'mutation ($item: ID!, $body: String!) { create_update (item_id: $item, body: $body) { id } }',
          { item: created.id, body: toHtml(item) },
        )
      } catch (error) {
        // Otherwise the next try would leave a second one.
        const remove = 'mutation ($item: ID!) { delete_item (item_id: $item) { id } }'
        await monday(context, key, remove, { item: created.id }).catch(() => {})
        throw error
      }
    },
  },
  {
    id: 'linear',
    name: 'Linear',
    group: 'work',
    help: 'Create a personal API key on this page. The team is the name in the sidebar of Linear.',
    link: 'https://linear.app/settings/account/security',
    fields: [
      { ...key, label: 'API key' },
      { id: 'team', label: 'Team' },
    ],
    suggests: {},
    async prepare(context, values) {
      const { teams } = await linear<{ teams: { nodes: { id: string; name: string }[] } }>(
        context,
        values.key,
        '{ teams { nodes { id name } } }',
      )
      const team = pick(teams.nodes, values.team, ({ name }) => name)
      if (!team) throw new UserError('Linear has no team with this name.')
      return { ...values, teamId: team.id }
    },
    async send(context, { key, teamId }, item) {
      await linear(
        context,
        key,
        'mutation ($input: IssueCreateInput!) { issueCreate(input: $input) { success } }',
        { input: { teamId, title: cut(item.title, 250), description: issueText(item) } },
      )
    },
  },
  {
    id: 'trello',
    name: 'Trello',
    group: 'work',
    help: 'Create a Power-Up on this page, then an API key for it. The link "Token" beside the key gives you the token.',
    link: 'https://trello.com/power-ups/admin',
    fields: [
      { ...key, label: 'API key' },
      { id: 'token', label: 'Token', secret: true },
      { id: 'board', label: 'Address of the board', placeholder: 'https://trello.com/b/…' },
      { id: 'list', label: 'Name of the list', placeholder: 'To do' },
    ],
    suggests: {},
    async prepare(context, values) {
      const board = /\/b\/(\w+)/.exec(values.board ?? '')?.[1]
      if (!board) throw new UserError('This is not the address of a Trello board.')
      const lists = parsed<{ id: string; name: string }[]>(
        await request(context, `https://api.trello.com/1/boards/${board}/lists?${trello(values)}`, {
          method: 'GET',
        }),
      )
      const list = pick(lists, values.list, ({ name }) => name)
      if (!list) throw new UserError('This board has no list with this name.')
      return { ...values, listId: list.id }
    },
    async send(context, values, item) {
      await request(context, `https://api.trello.com/1/cards?${trello(values)}`, {
        json: { idList: values.listId, name: item.title, desc: cut(asMarkdown(item), 16_000) },
      })
    },
  },
  {
    id: 'asana',
    name: 'Asana',
    group: 'work',
    help: 'Create a personal access token on this page. Then open the project and copy its address.',
    link: 'https://app.asana.com/0/my-apps',
    fields: [
      { ...key, label: 'Access token' },
      { id: 'project', label: 'Address of the project', placeholder: 'https://app.asana.com/…' },
    ],
    suggests: {},
    async prepare(_, values) {
      const id = /\/project\/(\d+)|\/0\/(\d+)/.exec(values.project ?? '')
      if (!id) throw new UserError('This is not the address of an Asana project.')
      return { ...values, projectId: (id[1] ?? id[2]) as string }
    },
    async send(context, { key, projectId }, item) {
      await request(context, 'https://app.asana.com/api/1.0/tasks', {
        headers: bearer(key),
        json: { data: { name: item.title, notes: plain(item, 20_000), projects: [projectId] } },
      })
    },
  },
  {
    id: 'clickup',
    name: 'ClickUp',
    group: 'work',
    help: 'Copy the API token from this page. Then open the list in the browser and copy its address.',
    link: 'https://app.clickup.com/settings/apps',
    fields: [
      { ...key, label: 'API token' },
      { id: 'list', label: 'Address of the list', placeholder: 'https://app.clickup.com/…' },
    ],
    suggests: {},
    async prepare(_, values) {
      // The address ends with the number of the view, which contains the number of the list.
      const list = /\/li\/(\d+)|-(\d{6,})-\d+/.exec(values.list ?? '')
      if (!list) throw new UserError('This is not the address of a list in ClickUp.')
      return { ...values, listId: (list[1] ?? list[2]) as string }
    },
    async send(context, { key = '', listId }, item) {
      await request(context, `https://api.clickup.com/api/v2/list/${listId}/task`, {
        headers: { Authorization: key },
        json: { name: item.title, markdown_content: issueText(item), tags: item.tags },
      })
    },
  },
  {
    id: 'vikunja',
    name: 'Vikunja',
    group: 'work',
    help: 'Create an API token in Vikunja under Settings, API tokens, that may read projects and create tasks.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://tasks.example.org' },
      { ...key, label: 'API token' },
      { id: 'project', label: 'Name of the project', value: 'Inbox' },
    ],
    suggests: {},
    async prepare(context, values) {
      const projects = parsed<{ id: number; title: string }[]>(
        await request(context, at(values.url ?? '', '/api/v1/projects?per_page=250'), {
          method: 'GET',
          headers: bearer(values.key),
        }),
      )
      const project = pick(projects, values.project, ({ title }) => title)
      if (!project) throw new UserError('Vikunja has no project with this name.')
      return { ...values, projectId: String(project.id) }
    },
    async send(context, { url = '', key, projectId }, item) {
      await request(context, at(url, `/api/v1/projects/${projectId}/tasks`), {
        method: 'PUT',
        headers: bearer(key),
        json: { title: cut(item.title, 250), description: toHtml(item) },
      })
    },
  },
  {
    id: 'redmine',
    name: 'Redmine',
    group: 'work',
    help: 'Your API access key is in Redmine under My account. An administrator has to switch on the REST API first.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://redmine.example.org' },
      key,
      { id: 'project', label: 'Identifier of the project', placeholder: 'security' },
    ],
    suggests: {},
    async send(context, { url = '', key = '', project }, item) {
      await request(context, at(url, '/issues.json'), {
        headers: { 'X-Redmine-API-Key': key },
        json: {
          issue: {
            project_id: project,
            subject: cut(item.title, 250),
            description: issueText(item),
          },
        },
      })
    },
  },
  {
    id: 'jira',
    name: 'Jira',
    group: 'work',
    help: 'Create an API token on this page. The project key is the short name in front of every issue number. For Jira on your own server, use a personal access token from your profile and leave the email address empty.',
    link: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://company.atlassian.net' },
      { id: 'user', label: 'Email address of your account', optional: true },
      { ...key, label: 'API token' },
      { id: 'project', label: 'Project key', placeholder: 'SEC' },
      { id: 'type', label: 'Type of issue', value: 'Task' },
    ],
    suggests: {},
    async send(context, { url = '', user, key, project, type }, item) {
      await request(context, at(url, '/rest/api/2/issue'), {
        headers: user ? basic(user, key) : bearer(key),
        json: {
          fields: {
            project: { key: project },
            issuetype: { name: type },
            summary: cut(item.title.replace(/\s+/g, ' '), 250),
            description: plain(item, 20_000),
          },
        },
      })
    },
  },
]

/** For teams that watch over the security of others. */
export const security: Connector[] = [
  {
    id: 'pagerduty',
    name: 'PagerDuty',
    group: 'security',
    help: 'Open a service, then Integrations, and add Events API V2. Copy its integration key. Every alert opens an incident.',
    fields: [
      { ...key, label: 'Integration key' },
      {
        id: 'severity',
        label: 'Severity',
        value: 'warning',
        placeholder: 'critical, error, warning or info',
      },
    ],
    suggests: { alerts: true },
    takes: ['alerts'],
    async prepare(_, values) {
      const severity = values.severity?.toLowerCase() ?? ''
      if (!['critical', 'error', 'warning', 'info'].includes(severity))
        throw new UserError('The severity is one of critical, error, warning or info.')
      return { ...values, severity }
    },
    async check(context, { key }) {
      // A test opens an incident that wakes someone, so it is closed in the next moment.
      const test = { routing_key: key, dedup_key: `flugpost-test-${context.now()}` }
      const send = (json: object) =>
        request(context, 'https://events.pagerduty.com/v2/enqueue', { json: { ...test, ...json } })
      const payload = { summary: 'Flugpost is connected', source: 'Flugpost', severity: 'info' }
      await send({ event_action: 'trigger', payload })
      await send({ event_action: 'resolve' })
    },
    async send(context, { key, severity }, item) {
      await request(context, 'https://events.pagerduty.com/v2/enqueue', {
        json: {
          routing_key: key,
          event_action: 'trigger',
          dedup_key: item.id,
          payload: {
            summary: cut(item.title, 1000),
            source: item.outlet || 'Flugpost',
            severity,
            custom_details: { text: cut(item.text, 4000), note: item.note },
          },
          links: item.url ? [{ href: item.url, text: item.outlet || 'Article' }] : [],
        },
      })
    },
  },
  {
    id: 'misp',
    name: 'MISP',
    group: 'security',
    help: 'Create a key in MISP under My Profile, Auth keys. Every item becomes an event with its link and its CVE numbers, visible to your organisation only.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://misp.example.org' },
      { ...key, label: 'Authentication key' },
    ],
    suggests: {},
    async send(context, { url = '', key = '' }, item) {
      const add = (type: string, value: string) => ({
        type,
        value,
        category: 'External analysis',
        to_ids: false,
      })
      await request(context, at(url, '/events/add'), {
        headers: { Authorization: key, Accept: 'application/json' },
        json: {
          info: item.title,
          distribution: '0',
          threat_level_id: '4',
          analysis: '0',
          date: new Date(item.publishedAt || context.now()).toISOString().slice(0, 10),
          Attribute: [
            ...(item.url ? [add('link', item.url)] : []),
            ...(item.text ? [add('text', withNote(item))] : []),
            ...vulnerabilitiesIn(item).map((id) => add('vulnerability', id)),
          ],
        },
      })
    },
  },
  {
    id: 'splunk',
    name: 'Splunk',
    group: 'security',
    help: 'Create a token in Splunk under Settings, Data inputs, HTTP Event Collector. The address often ends with port 8088 and needs a certificate that this device trusts.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://splunk.example.org:8088' },
      { ...key, label: 'Token' },
    ],
    suggests: { alerts: true },
    async send(context, { url = '', key }, item) {
      await request(context, at(url, '/services/collector/event'), {
        headers: { Authorization: `Splunk ${key}` },
        json: {
          time: context.now() / 1000,
          source: 'flugpost',
          sourcetype: 'flugpost:item',
          event: eventOf(item),
        },
      })
    },
  },
  {
    id: 'elasticsearch',
    name: 'Elasticsearch or OpenSearch',
    group: 'security',
    help: 'Every item becomes a document in the index. Enter a user name and password, or only an API key.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://elastic.example.org:9200' },
      { id: 'index', label: 'Index', value: 'flugpost' },
      { id: 'user', label: 'User name', optional: true },
      { ...key, label: 'Password or API key' },
    ],
    suggests: { alerts: true },
    updates: true,
    async send(context, { url = '', index = '', user, key = '' }, item) {
      const path = [index, '_doc', item.id].map(encodeURIComponent).join('/')
      await request(context, at(url, `/${path}`), {
        method: 'PUT',
        headers: user ? basic(user, key) : { Authorization: `ApiKey ${key}` },
        json: { '@timestamp': new Date(context.now()).toISOString(), ...eventOf(item) },
      })
    },
  },
  {
    id: 'thehive',
    name: 'TheHive',
    group: 'security',
    help: 'Create an API key for your user in TheHive. Every item becomes an alert that can turn into a case.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://thehive.example.org' },
      { ...key, label: 'API key' },
    ],
    suggests: { alerts: true },
    async send(context, { url = '', key }, item) {
      await request(context, at(url, '/api/v1/alert'), {
        headers: bearer(key),
        json: {
          type: 'news',
          source: 'Flugpost',
          sourceRef: item.id,
          title: cut(item.title, 500),
          description: issueText(item),
          severity: 2,
          tags: [...item.tags, ...vulnerabilitiesIn(item)],
          externalLink: item.url ?? undefined,
        },
      })
    },
  },
]

const vulnerabilitiesIn = ({ title, text, markdown }: Item) => [
  ...new Set(
    `${title} ${text} ${markdown}`.match(/CVE-\d{4}-\d{4,7}/gi)?.map((id) => id.toUpperCase()),
  ),
]

const trello = ({ key = '', token = '' }: Record<string, string>) =>
  `key=${encodeURIComponent(key)}&token=${encodeURIComponent(token)}`

/** Linear answers with "OK" even when it refuses, and explains it in the text. */
async function linear<T>(context: Context, key = '', query: string, variables = {}): Promise<T> {
  const { data, errors } = parsed<{ data?: T; errors?: { message: string }[] }>(
    await request(context, 'https://api.linear.app/graphql', {
      headers: { Authorization: key },
      json: { query, variables },
    }),
  )
  if (!data || errors?.length) throw new UserError(`Linear: ${errors?.[0]?.message ?? 'no answer'}`)
  return data
}

const issueText = (item: Item) => cut(asMarkdown(item), 60_000)
const wordsOf = (text: string) =>
  text
    .split(',')
    .map((word) => word.trim())
    .filter(Boolean)

/** For programs that search and count events. */
const eventOf = (item: Item) => ({
  id: item.id,
  kind: item.kind,
  title: item.title,
  url: item.url,
  text: withNote(item),
  outlet: item.outlet,
  tags: item.tags,
  vulnerabilities: vulnerabilitiesIn(item),
  published: item.publishedAt ? new Date(item.publishedAt).toISOString() : undefined,
})

async function monday<Result>(
  context: Context,
  key = '',
  query: string,
  variables: Record<string, unknown>,
): Promise<Result> {
  const { data, errors } = parsed<{ data?: Result; errors?: { message: string }[] }>(
    await request(context, 'https://api.monday.com/v2', {
      headers: { Authorization: key },
      json: { query, variables },
    }),
  )
  if (errors?.[0] || !data)
    throw new UserError(`monday.com did not accept this: ${errors?.[0]?.message ?? 'no answer'}`)
  return data
}
