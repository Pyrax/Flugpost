import { type Disk, type FileLog, writeCarefully } from '../careful.ts'
import { type Context, UserError } from '../context.ts'
import {
  asMarkdown,
  at,
  basic,
  bearer,
  cut,
  parsed,
  pick,
  refusal,
  request,
  toBase64,
  toHtml,
  withNote,
} from './request.ts'
import type { Connector, Item } from './types.ts'

const suggests = { bookmarks: true, summaries: true }
const url = { id: 'url', label: 'Address' }
const key = { id: 'key', label: 'Key', secret: true }

/** Files keep up with later notes, but one that a person changed stays as it is. */
async function saveFile(
  disk: Disk,
  { file, id, title, markdown }: Item,
  folder = '',
  log: FileLog,
): Promise<void> {
  const inside = (path: string) =>
    [...folder.split('/'), ...path.split('/')].filter(Boolean).join('/')
  // A test is no article and has no file of its own.
  const source = file ?? {
    path: `${title}.md`,
    otherPath: `${title} (${id.slice(-4)}).md`,
    content: `# ${title}\n\n${markdown}\n`,
    source: { kind: 'article' as const, id },
  }
  await writeCarefully(disk, log, {
    ...source,
    path: inside(source.path),
    otherPath: inside(source.otherPath),
  })
}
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
    takes: ['bookmarks', 'summaries'],
    updates: true,
    async send(context, { url = '', key, folder }, item, log) {
      const address = (path: string) => at(url, `/vault/${encodePath(path)}`)
      await saveFile(
        {
          read: (path) => readFile(context, address(path), bearer(key)),
          async write(path, body) {
            await request(context, address(path), {
              method: 'PUT',
              headers: { ...bearer(key), 'Content-Type': 'text/markdown' },
              body,
            })
          },
        },
        item,
        folder,
        log,
      )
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
    id: 'confluence',
    name: 'Confluence',
    group: 'notes',
    help: 'Create an API token on this page. The key of a space is in the address of its pages, after /spaces/.',
    link: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    fields: [
      { ...url, placeholder: 'https://company.atlassian.net' },
      { id: 'user', label: 'Email address of your account' },
      { ...key, label: 'API token' },
      { id: 'space', label: 'Key of the space', placeholder: 'NEWS' },
    ],
    suggests: { summaries: true },
    async prepare(context, values) {
      const { results } = parsed<{ results: { id: string }[] }>(
        await request(
          context,
          at(
            values.url ?? '',
            `/wiki/api/v2/spaces?keys=${encodeURIComponent(values.space ?? '')}`,
          ),
          { method: 'GET', headers: basic(values.user, values.key) },
        ),
      )
      if (!results[0]) throw new UserError('Confluence has no space with this key.')
      return { ...values, spaceId: results[0].id }
    },
    async send(context, { url = '', user, key, spaceId }, item) {
      // Every title may exist only once in a space.
      const day = new Date(item.publishedAt || context.now()).toISOString().slice(0, 10)
      await request(context, at(url, '/wiki/api/v2/pages'), {
        headers: basic(user, key),
        json: {
          spaceId,
          status: 'current',
          title: `${cut(item.title, 230)} (${day})`,
          body: { representation: 'storage', value: toHtml(item) },
        },
      })
    },
  },
  {
    id: 'outline',
    name: 'Outline',
    group: 'notes',
    help: 'Create an API key in Outline under Settings, API. The collection is a name in the sidebar.',
    fields: [
      { ...url, value: 'https://app.getoutline.com' },
      key,
      { id: 'collection', label: 'Collection', placeholder: 'News' },
    ],
    suggests: { summaries: true },
    async prepare(context, values) {
      const { data } = parsed<{ data: { id: string; name: string }[] }>(
        await request(context, at(values.url ?? '', '/api/collections.list'), {
          headers: bearer(values.key),
          json: { limit: 100 },
        }),
      )
      const collection = pick(data, values.collection, ({ name }) => name)
      if (!collection) throw new UserError('Outline has no collection with this name.')
      return { ...values, collectionId: collection.id }
    },
    async send(context, { url = '', key, collectionId }, item) {
      await request(context, at(url, '/api/documents.create'), {
        headers: bearer(key),
        json: {
          collectionId,
          title: cut(item.title, 95),
          text: asMarkdown(item),
          publish: true,
        },
      })
    },
  },
  {
    id: 'bookstack',
    name: 'BookStack',
    group: 'notes',
    help: 'Create an API token in BookStack in your profile. It has an ID and a secret.',
    fields: [
      { ...url, placeholder: 'https://wiki.example.org' },
      { id: 'id', label: 'Token ID' },
      { ...key, label: 'Token secret' },
      { id: 'book', label: 'Name of the book' },
    ],
    suggests: { summaries: true },
    async prepare(context, values) {
      const { data } = parsed<{ data: { id: number; name: string }[] }>(
        await request(context, at(values.url ?? '', '/api/books?count=500'), {
          method: 'GET',
          headers: { Authorization: `Token ${values.id}:${values.key}` },
        }),
      )
      const book = pick(data, values.book, ({ name }) => name)
      if (!book) throw new UserError('BookStack has no book with this name.')
      return { ...values, bookId: String(book.id) }
    },
    async send(context, { url = '', id, key, bookId }, item) {
      await request(context, at(url, '/api/pages'), {
        headers: { Authorization: `Token ${id}:${key}` },
        json: { book_id: Number(bookId), name: cut(item.title, 250), markdown: asMarkdown(item) },
      })
    },
  },
  {
    id: 'trilium',
    name: 'Trilium Notes',
    group: 'notes',
    help: 'Create a token in Trilium under Options, ETAPI. New notes land at the top of the tree unless you enter the ID of a note.',
    fields: [
      { ...url, value: 'http://127.0.0.1:37840' },
      { ...key, label: 'ETAPI token' },
      { id: 'parent', label: 'ID of the note above', value: 'root' },
    ],
    suggests,
    async send(context, { url = '', key = '', parent }, item) {
      await request(context, at(url, '/etapi/create-note'), {
        headers: { Authorization: key },
        json: { parentNoteId: parent, title: item.title, type: 'text', content: toHtml(item) },
      })
    },
  },
  {
    id: 'siyuan',
    name: 'SiYuan',
    group: 'notes',
    help: 'Copy the API token from SiYuan under Settings, About.',
    fields: [
      { ...url, value: 'http://127.0.0.1:6806' },
      { ...key, label: 'API token' },
      { id: 'notebook', label: 'Name of the notebook' },
    ],
    suggests,
    async prepare(context, values) {
      const { data } = parsed<{ data?: { notebooks: { id: string; name: string }[] } }>(
        await request(context, at(values.url ?? '', '/api/notebook/lsNotebooks'), {
          headers: { Authorization: `Token ${values.key}` },
          json: {},
        }),
      )
      const notebook = pick(data?.notebooks, values.notebook, ({ name }) => name)
      if (!notebook) throw new UserError('SiYuan has no notebook with this name.')
      return { ...values, notebookId: notebook.id }
    },
    async send(context, { url = '', key, notebookId }, item) {
      await request(context, at(url, '/api/filetree/createDocWithMd'), {
        headers: { Authorization: `Token ${key}` },
        json: {
          notebook: notebookId,
          path: `/Flugpost/${item.title.replaceAll('/', ' ')}`,
          markdown: asMarkdown(item),
        },
      })
    },
  },
  {
    id: 'airtable',
    name: 'Airtable',
    group: 'notes',
    help: 'Create a token on this page with the scope data.records:write for your base. The table needs the text columns Title, Link, Text, Outlet and Tags.',
    link: 'https://airtable.com/create/tokens',
    fields: [
      { ...key, label: 'Token' },
      { id: 'table', label: 'Address of the table', placeholder: 'https://airtable.com/app…/tbl…' },
    ],
    suggests: { bookmarks: true },
    async prepare(_, values) {
      const table = /(app\w{10,})\/(tbl\w{10,})/.exec(values.table ?? '')
      if (!table) throw new UserError('This is not the address of a table in Airtable.')
      return { ...values, tableId: `${table[1]}/${table[2]}` }
    },
    async send(context, { key, tableId }, item) {
      await request(context, `https://api.airtable.com/v0/${tableId}`, {
        headers: bearer(key),
        json: {
          typecast: true,
          records: [
            {
              fields: {
                Title: item.title,
                Link: item.url ?? '',
                Text: withNote(item),
                Outlet: item.outlet ?? '',
                Tags: item.tags.join(', '),
              },
            },
          ],
        },
      })
    },
  },
  {
    id: 'wordpress',
    name: 'WordPress (drafts)',
    group: 'notes',
    help: 'Create an application password in WordPress in your profile. Everything arrives as a draft, for example for a link collection or a newsletter.',
    fields: [
      { ...url, placeholder: 'https://blog.example.org' },
      { id: 'user', label: 'Name' },
      { ...key, label: 'Application password' },
    ],
    suggests: {},
    async send(context, { url = '', user, key }, item) {
      await request(context, at(url, '/wp-json/wp/v2/posts'), {
        headers: basic(user, key),
        json: { status: 'draft', title: item.title, content: toHtml(item) },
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
    takes: ['bookmarks', 'summaries'],
    updates: true,
    async send(context, { repo = '', key, folder }, item, log) {
      const address = (path: string) =>
        `https://api.github.com/repos/${repoOf(repo)}/contents/${encodePath(path)}`
      const headers = github(key)
      let sha: string | undefined
      await saveFile(
        {
          async read(path) {
            sha = undefined
            const text = await readFile(context, address(path), headers)
            if (text === undefined) return undefined
            const old = JSON.parse(text) as { sha?: string; content?: string }
            sha = old.sha
            return fromBase64(old.content ?? '')
          },
          async write(path, content) {
            await request(context, address(path), {
              method: 'PUT',
              headers,
              json: { message: `Save ${item.title}`, content: toBase64(content), sha },
            })
          },
        },
        item,
        folder,
        log,
      )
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

/** Undefined when nothing is there. Any other refusal must not look like an empty place. */
async function readFile(
  context: Context,
  address: string,
  headers: Record<string, string>,
): Promise<string | undefined> {
  const response = await context.http(address, { headers, own: true })
  if (response.ok) return response.text
  if (response.status === 404) return undefined
  throw refusal(address, response)
}

const fromBase64 = (text: string) =>
  new TextDecoder().decode(
    Uint8Array.from(atob(text.replace(/\s/g, '')), (char) => char.charCodeAt(0)),
  )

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
