import { UserError } from '../context.ts'
import { asMarkdown, at, basic, bearer, parsed, request, toBase64 } from './request.ts'
import type { Connector, Item } from './types.ts'

const suggests = { bookmarks: true, summaries: true }
const url = { id: 'url', label: 'Address' }
const key = { id: 'key', label: 'Key', secret: true }

const fileOf = ({ file }: Item, folder = '') => ({
  path: [...folder.split('/'), ...(file?.path ?? '').split('/')].filter(Boolean).join('/'),
  content: file?.content ?? '',
})
const encodePath = (path: string) => path.split('/').map(encodeURIComponent).join('/')

/** Places for the text itself. */
export const notes: Connector[] = [
  {
    id: 'notion',
    name: 'Notion',
    group: 'notes',
    help: 'Create an integration on this page and copy its secret. Then open a page in Notion and add the integration under Connections.',
    link: 'https://www.notion.so/profile/integrations',
    fields: [
      { ...key, label: 'Secret of the integration' },
      { id: 'page', label: 'Address of the page', placeholder: 'https://www.notion.so/…' },
    ],
    suggests,
    async prepare(_, values) {
      // The id is the last part of the address: 32 digits, with or without hyphens.
      const id = values.page
        ?.replace(/[?#].*$/, '')
        .match(/[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}$/i)
      if (!id) throw new UserError('This is not the address of a Notion page.')
      return { ...values, page: id[0] }
    },
    async send(context, { key, page }, item) {
      await request(context, 'https://api.notion.com/v1/pages', {
        headers: { ...bearer(key), 'Notion-Version': '2026-03-11' },
        json: {
          parent: { page_id: page },
          properties: { title: { title: [{ text: { content: item.title.slice(0, 2000) } }] } },
          markdown: asMarkdown(item),
        },
      })
    },
  },
  {
    id: 'obsidian',
    name: 'Obsidian (Local REST API)',
    group: 'notes',
    help: 'For a vault on this computer or in your network. Install the plugin Local REST API in Obsidian, switch on its HTTP server and copy the key from its settings.',
    link: 'https://community.obsidian.md/plugins/obsidian-local-rest-api',
    fields: [
      { ...url, value: 'http://127.0.0.1:27123' },
      key,
      { id: 'folder', label: 'Folder in the vault', value: 'Flugpost', optional: true },
    ],
    suggests,
    async send(context, { url = '', key, folder }, item) {
      const { path, content } = fileOf(item, folder)
      await request(context, at(url, `/vault/${encodePath(path)}`), {
        method: 'PUT',
        headers: { ...bearer(key), 'Content-Type': 'text/markdown' },
        body: content,
      })
    },
  },
  {
    id: 'joplin',
    name: 'Joplin',
    group: 'notes',
    help: 'Switch on the Web Clipper in the settings of Joplin and copy its token.',
    fields: [
      { ...url, value: 'http://127.0.0.1:41184' },
      { ...key, label: 'Token' },
    ],
    suggests,
    async send(context, { url = '', key = '' }, item) {
      await request(context, at(url, `/notes?token=${encodeURIComponent(key)}`), {
        json: { title: item.title, body: asMarkdown(item), source_url: item.url ?? '' },
      })
    },
  },
  {
    id: 'logseq',
    name: 'Logseq',
    group: 'notes',
    help: 'Switch on the HTTP APIs server in the settings of Logseq, start it and create a token there. Everything lands on the page Flugpost.',
    fields: [
      { ...url, value: 'http://127.0.0.1:12315' },
      { ...key, label: 'Token' },
    ],
    suggests,
    async send(context, { url = '', key }, item) {
      await request(context, at(url, '/api'), {
        headers: bearer(key),
        json: {
          method: 'logseq.Editor.appendBlockInPage',
          args: [
            'Flugpost',
            `**${item.title}** ${item.tags.map((tag) => `#${tag}`).join(' ')}\n${asMarkdown(item)}`,
          ],
        },
      })
    },
  },
  {
    id: 'nextcloud',
    name: 'Nextcloud Notes',
    group: 'notes',
    help: 'Create an app password in Nextcloud under Settings, Security.',
    fields: [
      { ...url, placeholder: 'https://cloud.example.org' },
      { id: 'user', label: 'Name' },
      { id: 'password', label: 'App password', secret: true },
    ],
    suggests,
    async send(context, { url = '', user, password }, item) {
      await request(context, at(url, '/index.php/apps/notes/api/v1/notes'), {
        headers: basic(user, password),
        json: {
          title: item.title,
          category: 'Flugpost',
          content: `# ${item.title}\n\n${asMarkdown(item)}`,
        },
      })
    },
  },
  {
    id: 'memos',
    name: 'Memos',
    group: 'notes',
    help: 'Create an access token in Memos under Settings, My Account.',
    fields: [{ ...url, placeholder: 'https://memos.example.org' }, key],
    suggests,
    async send(context, { url = '', key }, item) {
      const tags = item.tags.map((tag) => `#${tag}`).join(' ')
      await request(context, at(url, '/api/v1/memos'), {
        headers: bearer(key),
        json: {
          content: `# ${item.title}\n\n${asMarkdown(item)}\n\n${tags}`,
          visibility: 'PRIVATE',
        },
      })
    },
  },
  {
    id: 'github-files',
    name: 'GitHub (Markdown files)',
    group: 'notes',
    help: 'Every item becomes a Markdown file in a repository, for example for a site or a vault kept in Git. The token needs the permission Contents: Read and write.',
    link: 'https://github.com/settings/personal-access-tokens/new',
    fields: [
      { id: 'repo', label: 'Repository', placeholder: 'name/repository' },
      { ...key, label: 'Token' },
      { id: 'folder', label: 'Folder', value: 'news', optional: true },
    ],
    suggests,
    updates: true,
    async send(context, { repo = '', key, folder }, item) {
      const { path, content } = fileOf(item, folder)
      const address = `https://api.github.com/repos/${repoOf(repo)}/contents/${encodePath(path)}`
      const headers = github(key)
      const old = await context.http(address, { headers })
      const { sha } = old.ok ? parsed<{ sha?: string }>(old) : {}
      await request(context, address, {
        method: 'PUT',
        headers,
        json: { message: `Save ${item.title}`, content: toBase64(content), sha },
      })
    },
  },
  {
    id: 'zotero',
    name: 'Zotero',
    group: 'notes',
    help: 'Create a private key with write access on this page. It also shows your user ID.',
    link: 'https://www.zotero.org/settings/keys',
    fields: [{ id: 'user', label: 'User ID', placeholder: '1234567' }, { ...key }],
    suggests: { bookmarks: true },
    async send(context, { user = '', key = '' }, item) {
      const answer = parsed<{ failed?: Record<string, { message?: string }> }>(
        await request(context, `https://api.zotero.org/users/${user.trim()}/items`, {
          headers: { 'Zotero-API-Key': key, 'Zotero-API-Version': '3' },
          json: [
            {
              itemType: 'webpage',
              title: item.title,
              url: item.url ?? '',
              websiteTitle: item.outlet ?? '',
              abstractNote: item.text,
              date: item.publishedAt ? new Date(item.publishedAt).toISOString().slice(0, 10) : '',
              accessDate: new Date(context.now()).toISOString().slice(0, 19).replace('T', ' '),
              extra: item.note ?? '',
              creators: item.author ? [{ creatorType: 'author', name: item.author }] : [],
              tags: item.tags.map((tag) => ({ tag })),
            },
          ],
        }),
      )
      const [problem] = Object.values(answer.failed ?? {})
      if (problem) throw new UserError(`Zotero refused this: ${problem.message ?? 'unknown'}.`)
    },
  },
]

export const github = (key?: string) => ({
  ...bearer(key),
  Accept: 'application/vnd.github+json',
  'X-GitHub-Api-Version': '2022-11-28',
})

/** Accepts name/repository as well as the address of the repository. */
export const repoOf = (text: string) => {
  const [owner, name] = text
    .trim()
    .replace(/^(https?:\/\/)?(www\.)?github\.com\//, '')
    .split('/')
  if (!owner || !name) throw new UserError('Enter the repository as name/repository.')
  return `${owner}/${name.replace(/\.git$/, '')}`
}
