import { type Context, UserError } from '../context.ts'
import { github, repoOf } from './files.ts'
import { isSame, uuidOf } from './repeats.ts'
import { answerOf, at, basic, bearer, detailOf, formOf, parsed, pick, request } from './request.ts'
import { cut, issueText, plain } from './texts.ts'
import { inGroup, key, type OutgoingItem } from './types.ts'

const labels = { id: 'labels', label: 'Labels', optional: true, placeholder: 'news, security' }

/** Accepts the address of a project on this server as well as its path. */
const pathOf = (text: string, url: string) => {
  const bare = (address: string) => address.replace(/^https?:\/\//i, '')
  const server = bare(at(url, '/'))
  return (bare(text).startsWith(server) ? bare(text).slice(server.length) : text)
    .replace(/(\/-\/|[?#]).*$/, '')
    .replace(/^\/+|\/+$/g, '')
    .replace(/\.git$/, '')
}

/** What GitHub, Forgejo and GitLab tell about an issue. */
interface Issue {
  title: string
  body?: string
  description?: string
  created_at: string
}

/** They list the newest issues first. The one that is looked for came last, or a few others after it. */
const issueOf = (issues: Issue[], item: OutgoingItem) =>
  issues.find(({ title, body, description, created_at: time }) =>
    isSame(item, {
      title,
      text: (body ?? description)?.replaceAll('//redirect.github.com/', '//github.com/'),
      time,
    }),
  )

/** Trackers of teams that write software or look after something. */
export const issues = inGroup({ group: 'work', suggests: {} }, [
  {
    id: 'github',
    name: 'GitHub issues',
    help: 'For example an issue for every alert about a vulnerability. The token needs access to the repository and the permission Issues: Read and write.',
    link: 'https://github.com/settings/personal-access-tokens/new',
    fields: [
      { id: 'repo', label: 'Repository', placeholder: 'name/repository' },
      { ...key, label: 'Token' },
      labels,
    ],
    async send(context, { repo = '', key, labels = '' }, item) {
      await request(context, `https://api.github.com/repos/${repoOf(repo)}/issues`, {
        headers: github(key),
        json: {
          title: cut(item.title, 250),
          // GitHub leaves a trace in every issue that is linked. This address of theirs leads there without one.
          body: issueText(item).replace(
            /https:\/\/github\.com\/(?=[\w.-]+\/[\w.-]+\/(issues|pull|discussions)\/\d)/g,
            'https://redirect.github.com/',
          ),
          labels: labels
            .split(',')
            .map((label) => label.trim())
            .filter(Boolean),
        },
      })
    },
    async find(context, { repo = '', key }, item) {
      const list = `https://api.github.com/repos/${repoOf(repo)}/issues?state=all&per_page=30`
      return issueOf(await answerOf(context, list, { headers: github(key) }), item)
    },
  },
  {
    id: 'gitlab',
    name: 'GitLab issues',
    help: 'Create a token with the scope api in GitLab under Preferences, Access tokens.',
    fields: [
      { id: 'url', label: 'Address', value: 'https://gitlab.com' },
      { id: 'project', label: 'Project', placeholder: 'group/project' },
      { ...key, label: 'Token' },
      labels,
    ],
    async send(context, { url = '', project = '', key = '', labels = '' }, item) {
      const id = encodeURIComponent(pathOf(project, url))
      await request(context, at(url, `/api/v4/projects/${id}/issues`), {
        headers: { 'PRIVATE-TOKEN': key },
        json: { title: cut(item.title, 250), description: issueText(item), labels },
      })
    },
    async find(context, { url = '', project = '', key = '' }, item) {
      const id = encodeURIComponent(pathOf(project, url))
      const list = at(url, `/api/v4/projects/${id}/issues?per_page=30`)
      return issueOf(await answerOf(context, list, { headers: { 'PRIVATE-TOKEN': key } }), item)
    },
  },
  {
    id: 'forgejo',
    name: 'Forgejo or Gitea issues',
    help: 'Also for Codeberg. Create a token in your settings under Applications, with write access to issues.',
    fields: [
      { id: 'url', label: 'Address', value: 'https://codeberg.org' },
      { id: 'repo', label: 'Repository', placeholder: 'name/repository' },
      { ...key, label: 'Token' },
    ],
    async send(context, { url = '', repo = '', key }, item) {
      await request(context, at(url, `/api/v1/repos/${repoOf(pathOf(repo, url))}/issues`), {
        headers: { Authorization: `token ${key}` },
        json: { title: cut(item.title, 250), body: issueText(item) },
      })
    },
    async find(context, { url = '', repo = '', key }, item) {
      const path = `/api/v1/repos/${repoOf(pathOf(repo, url))}/issues?state=all&type=issues&limit=30`
      const headers = { Authorization: `token ${key}` }
      return issueOf(await answerOf(context, at(url, path), { headers }), item)
    },
  },
  {
    id: 'openproject',
    name: 'OpenProject',
    help: 'Create an API token in OpenProject under My account, Access tokens. The project is the last part of its address.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://openproject.example.org' },
      { id: 'project', label: 'Project', placeholder: 'my-project' },
      { ...key, label: 'API token' },
    ],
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
    async find(context, { url = '', project = '', key }, item) {
      type Found = { subject: string; description?: { raw?: string }; createdAt: string }
      // Without a filter of its own, it leaves out what is done already.
      const newest = formOf({ filters: '[]', sortBy: '[["id","desc"]]', pageSize: '30' })
      const path = `/api/v3/projects/${encodeURIComponent(project)}/work_packages?${newest}`
      const { _embedded: list } = await answerOf<{ _embedded: { elements: Found[] } }>(
        context,
        at(url, path),
        { headers: basic('apikey', key) },
      )
      return list.elements.find(({ subject, description, createdAt }) =>
        isSame(item, { title: subject, text: description?.raw, time: createdAt }),
      )
    },
  },
  {
    id: 'youtrack',
    name: 'YouTrack',
    help: 'Create a permanent token in your profile under Account Security.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://example.youtrack.cloud' },
      { id: 'project', label: 'Short name of the project', placeholder: 'NEWS' },
      { ...key, label: 'Token' },
    ],
    async prepare(context, values) {
      // People copy the address of the page they are on.
      const url = (values.url ?? '').replace(
        /(\w)\/(issues?|articles|agiles|projects|dashboard)([/?#].*)?$/,
        '$1',
      )
      const projects = await answerOf<{ id: string; shortName: string; name: string }[]>(
        context,
        at(url, '/api/admin/projects?fields=id,shortName,name&$top=1000'),
        { headers: { ...bearer(values.key), Accept: 'application/json' } },
      )
      // Only the whole name counts, because PR is also a part of "Demo project".
      const wanted = values.project?.toLowerCase()
      const project =
        projects.find(({ shortName }) => shortName.toLowerCase() === wanted) ??
        projects.find(({ name }) => name.toLowerCase() === wanted)
      if (!project)
        throw new UserError('Your account sees no project with this short name in YouTrack.')
      return { ...values, url, projectId: project.id }
    },
    async send(context, { url = '', projectId, key }, item) {
      await request(context, at(url, '/api/issues'), {
        headers: { ...bearer(key), Accept: 'application/json' },
        json: { project: { id: projectId }, summary: item.title, description: issueText(item) },
      })
    },
    async find(context, { url = '', project, key }, item) {
      type Found = { summary: string; description: string; created: number }
      const query = formOf({
        query: `project: {${project}} sort by: created desc`,
        fields: 'summary,description,created',
        $top: '30',
      })
      const issues = await answerOf<Found[]>(context, at(url, `/api/issues?${query}`), {
        headers: { ...bearer(key), Accept: 'application/json' },
      })
      return issues.find(({ summary, description, created }) =>
        isSame(item, { title: summary, text: description, time: created }),
      )
    },
  },
  {
    id: 'linear',
    name: 'Linear',
    help: 'Create a personal API key on this page. The team is the name in the sidebar of Linear.',
    link: 'https://linear.app/settings/account/security',
    fields: [
      { ...key, label: 'API key' },
      { id: 'team', label: 'Team' },
    ],
    async prepare(context, values) {
      const { teams } = await linear<{ teams: { nodes: { id: string; name: string }[] } }>(
        context,
        values.key,
        // Without a filter, Linear gives only the first 50 teams.
        'query ($name: String!) { teams(filter: { name: { containsIgnoreCase: $name } }) { nodes { id name } } }',
        { name: values.team },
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
        {
          input: {
            id: uuidOf(item.delivery),
            teamId,
            title: cut(item.title, 250),
            description: issueText(item),
          },
        },
      )
    },
    find: (context, { key }, item) =>
      linear(context, key, 'query ($id: String!) { issue(id: $id) { id } }', {
        id: uuidOf(item.delivery),
      }),
  },
  {
    id: 'redmine',
    name: 'Redmine',
    help: 'Your API access key is in Redmine under My account. An administrator has to switch on the REST API first. If your Redmine uses Textile, enter that as the text formatting.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://redmine.example.org' },
      key,
      { id: 'project', label: 'Identifier of the project', placeholder: 'security' },
      { id: 'format', label: 'Text formatting', value: 'Markdown', optional: true },
    ],
    async send(context, { url = '', key = '', project, format }, item) {
      // Redmine does not say which formatting it uses. Text without any can be read everywhere.
      const isMarkdown = !format || /mark/i.test(format)
      await request(context, at(url, '/issues.json'), {
        headers: { 'X-Redmine-API-Key': key },
        json: {
          issue: {
            project_id: project,
            subject: cut(item.title, 250),
            description: isMarkdown ? issueText(item) : plain(item, 60_000),
          },
        },
      })
    },
    async find(context, { url = '', key = '', project = '' }, item) {
      type Found = { subject: string; description: string; created_on: string }
      const path = `/projects/${encodeURIComponent(project)}/issues.json?status_id=*&sort=id:desc&limit=30`
      const { issues } = await answerOf<{ issues: Found[] }>(context, at(url, path), {
        headers: { 'X-Redmine-API-Key': key },
      })
      return issues.find(({ subject, description, created_on: time }) =>
        isSame(item, { title: subject, text: description, time }),
      )
    },
  },
  {
    id: 'jira',
    name: 'Jira',
    help: 'On this page, choose Create API token, not the one with scopes. The project key is the short name in front of every issue number. For Jira on your own server, use a personal access token from your profile and leave the email address empty.',
    link: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://company.atlassian.net' },
      { id: 'user', label: 'Email address of your account', optional: true },
      { ...key, label: 'API token' },
      { id: 'project', label: 'Project key', placeholder: 'SEC' },
      { id: 'type', label: 'Type of issue', value: 'Task' },
    ],
    async prepare(_, values) {
      const { origin, hostname } = new URL(at(values.url ?? '', ''))
      if (!hostname.endsWith('.atlassian.net')) return values
      if (!values.user)
        throw new UserError('Jira at atlassian.net also needs the email address of your account.')
      // People copy the address of a board, but the interface is always at the start.
      return { ...values, url: origin }
    },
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
    async find(context, { url = '', user, key, project }, item) {
      type Found = { fields: { summary: string; description: string | null; created: string } }
      const query = formOf({
        jql: `project = "${project}" ORDER BY created DESC`,
        fields: 'summary,description,created',
        maxResults: '30',
      })
      // Atlassian took the older address away in the cloud, and an own server only knows that one.
      const isCloud = new URL(at(url, '')).hostname.endsWith('.atlassian.net')
      const search = at(url, `/rest/api/2/search${isCloud ? '/jql' : ''}?${query}`)
      const { issues } = await answerOf<{ issues: Found[] }>(context, search, {
        headers: user ? basic(user, key) : bearer(key),
      })
      return issues.find(({ fields: { summary, description, created } }) =>
        isSame(item, { title: summary, text: description, time: created }),
      )
    },
  },
])

/** Linear answers with "OK" even when it refuses, and explains it in the text. */
async function linear<T>(context: Context, key = '', query: string, variables = {}): Promise<T> {
  const response = await request(context, 'https://api.linear.app/graphql', {
    headers: { Authorization: key },
    json: { query, variables },
  })
  const { data, errors } = parsed<{ data?: T; errors?: unknown[] }>(response)
  if (!data || errors?.length)
    throw new UserError(`Linear did not accept this${detailOf(response.text)}`)
  return data
}
