import { type Disk, type FileLog, writeCarefully } from '../careful.ts'
import { type Context, UserError } from '../context.ts'
import {
  ask,
  asMarkdown,
  at,
  basic,
  bearer,
  cut,
  cutBytes,
  parsed,
  pick,
  refusal,
  request,
  toBase64,
  toHtml,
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

const notion = (key = '') => ({ ...bearer(key), 'Notion-Version': '2026-03-11' })

type NotionColumns = Partial<
  Record<'title' | 'url' | 'date' | 'multi_select' | 'rich_text', string>
>

/** What the columns are often called. Without such a name the first one of its kind is taken. */
const usualNames: Record<string, RegExp> = {
  url: /url|link|address/i,
  date: /publish|date|datum/i,
  multi_select: /tag|topic|label|thema/i,
  rich_text: /source|outlet|site|publisher|quelle/i,
}

/** When the address belongs to a database: its table, and a column for everything that Flugpost can fill in. */
async function notionTable(
  context: Context,
  key: string | undefined,
  id: string,
): Promise<{ source: string; columns: NotionColumns }> {
  const read = (path: string) =>
    ask(context, `https://api.notion.com/v1/${path}`, { headers: notion(key) })
  const database = await read(`databases/${id}`)
  if (database.status === 401) throw refusal(database.url, database)
  const [table] = database.ok
    ? (parsed<{ data_sources?: { id: string }[] }>(database).data_sources ?? [])
    : []
  if (!table) return { source: '', columns: {} }
  const answer = await read(`data_sources/${table.id}`)
  if (!answer.ok) throw refusal(answer.url, answer)
  const { properties = {} } = parsed<{ properties?: Record<string, { type: string }> }>(answer)
  const columns: Record<string, string> = {}
  for (const [name, { type }] of Object.entries(properties)) {
    const isUsual = usualNames[type]?.test(name)
    const isTaken = columns[type] !== undefined && usualNames[type]?.test(columns[type])
    // A text could be for anything, such as notes of the person.
    if (isUsual ? !isTaken : type !== 'rich_text')
      columns[type] = isUsual ? name : (columns[type] ?? name)
  }
  return { source: table.id, columns }
}

function notionValues(columns: NotionColumns, item: Item): Record<string, unknown> {
  const text = (content: string) => [{ text: { content: content.slice(0, 2000) } }]
  const values: [string | undefined, unknown][] = [
    [columns.title ?? 'title', { title: text(item.title) }],
    [item.url ? columns.url : undefined, { url: item.url }],
    [
      item.publishedAt ? columns.date : undefined,
      { date: { start: new Date(item.publishedAt ?? 0).toISOString() } },
    ],
    // A comma would split a tag in two there.
    [
      columns.multi_select,
      { multi_select: item.tags.map((tag) => ({ name: tag.replace(/,/g, ' ').slice(0, 100) })) },
    ],
    [columns.rich_text, { rich_text: text(item.outlet ?? '') }],
  ]
  return Object.fromEntries(values.filter(([name]) => name))
}

/** Places for the text itself. */
export const notes: Connector[] = [
  {
    id: 'notion',
    name: 'Notion',
    group: 'notes',
    help: 'Create an integration on this page and copy its secret. Then open a page or a database in Notion and add the integration under Connections. In a database, links, dates and tags go into their columns.',
    link: 'https://www.notion.so/profile/integrations',
    fields: [
      { ...key, label: 'Secret of the integration' },
      {
        id: 'page',
        label: 'Address of the page or database',
        placeholder: 'https://www.notion.so/…',
      },
    ],
    suggests,
    async prepare(context, values) {
      // The id is the last part of the address: 32 digits, with or without hyphens.
      const id = values.page
        ?.replace(/[?#].*$/, '')
        .match(/[0-9a-f]{8}-?(?:[0-9a-f]{4}-?){3}[0-9a-f]{12}$/i)
      if (!id) throw new UserError('This is not the address of a page in Notion.')
      const { source, columns } = await notionTable(context, values.key, id[0])
      return { ...values, page: id[0], source, columns: JSON.stringify(columns) }
    },
    async send(context, { key, page, source, columns = '{}' }, item) {
      await request(context, 'https://api.notion.com/v1/pages', {
        headers: notion(key),
        json: {
          parent: source
            ? { type: 'data_source_id', data_source_id: source }
            : { type: 'page_id', page_id: page },
          properties: notionValues(JSON.parse(columns), item),
          markdown: asMarkdown(item),
        },
      })
    },
  },
  {
    id: 'obsidian',
    name: 'Obsidian (Local REST API)',
    group: 'notes',
    help: 'For a vault on this computer or in your network. Install the plugin Local REST API in Obsidian, switch on its HTTP server and copy the key from its settings. Obsidian has to be open. When it runs on another computer than Flugpost, also set Binding Host to 0.0.0.0 there.',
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
    help: 'Create an API token on this page. The key of a space is in the address of its pages, after /spaces/. For Confluence on your own server, use a personal access token from your profile and leave the email address empty.',
    link: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    fields: [
      { ...url, placeholder: 'https://company.atlassian.net' },
      { id: 'user', label: 'Email address of your account', optional: true },
      { ...key, label: 'API token' },
      { id: 'space', label: 'Key of the space', placeholder: 'NEWS' },
    ],
    suggests: { summaries: true },
    async prepare(context, values) {
      if (!values.user) return values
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
    async send(context, { url = '', user, key, space, spaceId }, item) {
      // Every title may exist only once in a space.
      const day = new Date(item.publishedAt || context.now()).toISOString().slice(0, 10)
      const title = `${cut(item.title, 230)} (${day})`
      const body = { representation: 'storage', value: toHtml(item) }
      if (user)
        await request(context, at(url, '/wiki/api/v2/pages'), {
          headers: basic(user, key),
          json: { spaceId, status: 'current', title, body },
        })
      // The one on an own server has kept the older interface.
      else
        await request(context, at(url, '/rest/api/content'), {
          headers: bearer(key),
          json: { type: 'page', title, space: { key: space }, body: { storage: body } },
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
    id: 'buttondown',
    name: 'Buttondown (drafts)',
    group: 'notes',
    help: 'Copy the API key from this page. Everything arrives as a draft for your newsletter.',
    link: 'https://buttondown.com/requests',
    fields: [{ ...key, label: 'API key' }],
    suggests: {},
    async send(context, { key }, item) {
      await request(context, 'https://api.buttondown.com/v1/emails', {
        headers: { Authorization: `Token ${key}` },
        json: { subject: item.title, body: asMarkdown(item), status: 'draft' },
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
          // Memos takes 8 KB unless its administrator allows more. The link to the whole article comes first.
          content: `${cutBytes(`# ${item.title}\n\n${asMarkdown(item)}`, 7800 - tags.length)}\n\n${tags}`,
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
  const response = await ask(context, address, { headers })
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
