import { escapeText } from '../content/markdown.ts'
import { type Context, UserError } from '../context.ts'
import { asText, escapeMarkup, withoutHeadings } from './formats.ts'
import { ask, at, basic, bearer, parsed, pick, refusal, request } from './request.ts'
import { asMarkdown, cut, cutBytes, toHtml } from './texts.ts'
import type { Connector, Item } from './types.ts'

const suggests = { bookmarks: true, summaries: true }
const url = { id: 'url', label: 'Address' }
const key = { id: 'key', label: 'Key', secret: true }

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

/** Notion only shows a picture that stands on its own, so one inside a text moves in front of it. */
const withOwnImages = (markdown: string) =>
  outsideCode(markdown, (part) => part.split('\n\n').flatMap(imagesFirst).join('\n\n'))

function imagesFirst(block: string): string | string[] {
  const images: string[] = []
  const rest = block.replace(
    /\\.|(`+)[\s\S]*?\1|!\[(?:\\.|[^\]\\])*\]\((?:<[^>]*>|[^\s)]*)\)/g,
    (found) => {
      if (!found.startsWith('!')) return found
      images.push(found)
      return ''
    },
  )
  if (images.length === 0) return block
  const text = rest
    // Nothing is left of a link that was only around a picture.
    .replace(/\[\s*\]\((?:<[^>]*>|[^\s)]*)\)/g, '')
    // The text below a picture in a list moves up to the sign of its entry.
    .replace(/^([ \t]*(?:-|\d+\.))[ \t]*(?:\n[ \t]*)+\n[ \t]+(?=\S)/gm, '$1 ')
    // Nothing is left of an entry or a heading that was only a picture.
    .replace(/^(?:#{1,6}|([ \t]*)(?:-|\d+\.))[ \t]*(?:\n(?!\1[ \t]+\S)|(?![\s\S]))/gm, '')
    .trim()
  return text ? [...images, text] : images
}

/** Changes a text but leaves blocks of code in it as they are. */
const outsideCode = (markdown: string, change: (part: string) => string) =>
  markdown
    .split(/(^`{3,}[\s\S]*?^`{3,}$)/m)
    // Every second part is code.
    .map((part, index) => (index % 2 ? part : change(part)))
    .join('')

/** In Logseq a heading or a minus sign begins a new block, and one block shows no more than that. */
const inOneBlock = (markdown: string) =>
  outsideCode(markdown, (part) => withoutHeadings(part).replace(/^([ \t]*)- /gm, '$1* '))

/** Anything but letters, digits and a few signs would end a tag in Logseq. */
const logseqTag = (tag: string) => (/[^\p{L}\p{N}/_-]/u.test(tag) ? `#[[${tag}]]` : `#${tag}`)

/** SiYuan reads what stands between two dollar signs as a formula. Code and addresses stay as they are. */
const withoutFormulas = (markdown: string) =>
  markdown.replace(/\\.|(`+)[\s\S]*?\1|\]\([^)\n]*\)|\$/g, (found) =>
    found === '$' ? '\\$' : found,
  )

/** People copy the address of a page in the admin area, or the whole one that a message of Flugpost names. */
const siteOf = (url = '') =>
  url.replace(/([^/])\/(wp-(admin|json|login\.php)(?![\w-]).*)?([?#].*)?$/, '$1')

/** Places for the text itself. */
export const notes: Connector[] = [
  {
    id: 'notion',
    name: 'Notion',
    group: 'notes',
    help: 'Create an internal connection on this page and copy its API token under Configuration. Then open a page or a database in Notion and add the connection in the menu ••• under Connections. In a database, links, dates and tags go into their columns.',
    link: 'https://app.notion.com/developers/connections',
    fields: [
      { ...key, label: 'API token' },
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
          markdown: withOwnImages(asMarkdown(item)),
          markdown_version: 'v2',
        },
      })
    },
  },
  {
    id: 'joplin',
    name: 'Joplin',
    group: 'notes',
    help: 'Switch on the Web Clipper in the settings of Joplin and copy its token. Everything lands in the notebook that you created last. Joplin has to be open and only answers on its own computer. For Flugpost on a server you need a tunnel, for example with SSH.',
    fields: [
      { ...url, value: 'http://127.0.0.1:41184' },
      { ...key, label: 'Token' },
    ],
    suggests,
    async send(context, { url = '', key = '' }, item) {
      await request(context, at(url, `/notes?token=${encodeURIComponent(key)}`), {
        json: { title: item.title, body: asMarkdown(item), source_url: item.url ?? '' },
        // Joplin loads every picture of a note before it answers.
        timeout: 120_000,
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
            `**${item.title}** ${item.tags.map(logseqTag).join(' ')}\n${inOneBlock(asMarkdown(item))}`,
          ],
        },
      })
    },
  },
  {
    id: 'confluence',
    name: 'Confluence',
    group: 'notes',
    help: 'On this page, choose Create API token, not the one with scopes. The key of a space is in the address of its pages, after /spaces/. For Confluence on your own server, use a personal access token from your profile and leave the email address empty.',
    link: 'https://id.atlassian.com/manage-profile/security/api-tokens',
    fields: [
      { ...url, placeholder: 'https://company.atlassian.net' },
      { id: 'user', label: 'Email address of your account', optional: true },
      { ...key, label: 'API token' },
      { id: 'space', label: 'Key of the space', placeholder: 'NEWS' },
    ],
    suggests: { summaries: true },
    async prepare(context, values) {
      if (!values.user) {
        if (/\.atlassian\.net(\/|$)/i.test(values.url ?? ''))
          throw new UserError(
            'Enter the email address of your account. Confluence in the cloud needs it.',
          )
        return values
      }
      // In the browser every address there goes on with /wiki.
      const url = (values.url ?? '').replace(/\/wiki([/?#].*)?$/, '')
      const { results } = parsed<{ results: { id: string }[] }>(
        await request(
          context,
          at(url, `/wiki/api/v2/spaces?keys=${encodeURIComponent(values.space ?? '')}`),
          { method: 'GET', headers: basic(values.user, values.key) },
        ),
      )
      if (!results[0]) throw new UserError('Confluence has no space with this key.')
      return { ...values, url, spaceId: results[0].id }
    },
    async send(context, { url = '', user, key, space, spaceId }, item) {
      const body = { representation: 'storage', value: toHtml(item) }
      const create = (when: string) => {
        const title = `${cut(item.title, 230)} (${when})`
        return user
          ? request(context, at(url, '/wiki/api/v2/pages'), {
              headers: basic(user, key),
              json: { spaceId, status: 'current', title, body },
            })
          : // The one on an own server has kept the older interface.
            request(context, at(url, '/rest/api/content'), {
              headers: bearer(key),
              json: { type: 'page', title, space: { key: space }, body: { storage: body } },
            })
      }
      const isoTime = (time: number) => new Date(time).toISOString().replace('T', ' ')
      // Every title may exist only once in a space, so a second one on the same day gets the time as well.
      await create(isoTime(item.publishedAt || context.now()).slice(0, 10)).catch(
        (error: Error) => {
          if (!error.message.includes('error 400')) throw error
          return create(isoTime(context.now()).slice(0, 19))
        },
      )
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
      // People also copy the address of a page there, and other programs want it with /api.
      const { origin } = new URL(values.url ?? '')
      const { data } = parsed<{ data: { id: string; name: string }[] }>(
        await request(context, at(origin, '/api/collections.list'), {
          headers: bearer(values.key),
          // At most 100 come back, so Outline has to look for the name itself.
          json: { limit: 100, query: values.collection },
        }),
      )
      const collection = pick(data, values.collection, ({ name }) => name)
      if (!collection) throw new UserError('Outline has no collection with this name.')
      return { ...values, url: origin, collectionId: collection.id }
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
    help: 'Create an API token in BookStack in your profile. It has an ID and a secret. If you cannot create one, an administrator has to give your role the permission Access System API.',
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
      // People copy the address with an open note behind it, or with the path of ETAPI.
      const server = url.replace(/(\/etapi)?\/*([?#].*)?$/, '')
      await request(context, at(server, '/etapi/create-note'), {
        headers: { Authorization: key },
        json: { parentNoteId: parent, title: item.title, type: 'text', content: toHtml(item) },
      })
    },
  },
  {
    id: 'siyuan',
    name: 'SiYuan',
    group: 'notes',
    help: 'Copy the API token from SiYuan under Settings, Authentication. Before version 3.7 it is under Settings, About.',
    fields: [
      { ...url, value: 'http://127.0.0.1:6806' },
      { ...key, label: 'API token' },
      { id: 'notebook', label: 'Name of the notebook' },
    ],
    suggests,
    async prepare(context, values) {
      const { data } = parsed<{
        data?: { notebooks: { id: string; name: string; closed?: boolean }[] }
      }>(
        await request(context, at(values.url ?? '', '/api/notebook/lsNotebooks'), {
          headers: { Authorization: `Token ${values.key}` },
          json: {},
        }),
      )
      // SiYuan also lists closed notebooks, but takes nothing for them.
      const open = data?.notebooks.filter(({ closed }) => !closed)
      const notebook = pick(open, values.notebook, ({ name }) => name)
      if (!notebook) throw new UserError('SiYuan has no open notebook with this name.')
      return { ...values, notebookId: notebook.id }
    },
    async send(context, { url = '', key, notebookId }, item) {
      const answer = await request(context, at(url, '/api/filetree/createDocWithMd'), {
        headers: { Authorization: `Token ${key}` },
        json: {
          notebook: notebookId,
          path: `/Flugpost/${item.title.replaceAll('/', ' ')}`,
          markdown: withoutFormulas(asMarkdown(item)),
        },
      })
      // Errors arrive as a success with a number.
      const { code, msg } = parsed<{ code?: number; msg?: string }>(answer)
      if (code) throw new UserError(`SiYuan did not take this: ${msg || `error ${code}`}`)
    },
  },
  {
    id: 'wordpress',
    name: 'WordPress (drafts)',
    group: 'notes',
    help: 'Create an application password in WordPress in your profile. Your usual password does not work here. If a new one is refused too, look at Tools, Site Health in WordPress, because some servers drop it on the way. Everything arrives as a draft, for example for a link collection or a newsletter.',
    fields: [
      { ...url, placeholder: 'https://blog.example.org' },
      { id: 'user', label: 'Name' },
      { ...key, label: 'Application password' },
    ],
    suggests: {},
    async prepare(context, values) {
      const url = siteOf(values.url)
      // Without pretty permalinks, WordPress only knows the second address and shows a page at the first.
      const { status, text } = await ask(context, at(url, '/wp-json/'))
      const isPage = [200, 404].includes(status) && !/^\s*\{/.test(text)
      return { ...values, url, api: isPage ? '/?rest_route=' : '/wp-json' }
    },
    async send(context, { url = '', user, key, api = '/wp-json' }, item) {
      const { status } = await request(context, at(siteOf(url), `${api}/wp/v2/posts`), {
        headers: basic(user, key),
        // WordPress reads a title as HTML.
        json: { status: 'draft', title: escapeMarkup(item.title), content: toHtml(item) },
      })
      // WordPress answers 201 to a new draft. Anything else is a page of the website or of its host.
      if (status !== 201)
        throw new UserError(
          'The website sent one of its pages and saved no draft. Check the address.',
        )
    },
  },
  {
    id: 'buttondown',
    name: 'Buttondown (drafts)',
    group: 'notes',
    help: 'Copy an API key from this page, or create one. It must be allowed to write emails. Everything arrives as a draft for your newsletter.',
    link: 'https://buttondown.com/keys',
    fields: [{ ...key, label: 'API key' }],
    suggests: {},
    async send(context, { key }, item) {
      await request(context, 'https://api.buttondown.com/v1/emails', {
        headers: { Authorization: `Token ${key}` },
        json: {
          subject: item.title,
          // Without the comment, Buttondown guesses, and HTML tags are one of its signs, also in code.
          body: `<!-- buttondown-editor-mode: plaintext -->${asMarkdown(item)}`,
          status: 'draft',
        },
      })
    },
  },
  {
    id: 'nextcloud',
    name: 'Nextcloud Notes',
    group: 'notes',
    help: 'Create an app password in Nextcloud under Settings, Security. The user name is the one you signed in with there, which can be an e-mail address.',
    fields: [
      { ...url, placeholder: 'https://cloud.example.org' },
      { id: 'user', label: 'User name' },
      { id: 'password', label: 'App password', secret: true },
    ],
    suggests,
    async send(context, { url = '', user, password }, item) {
      // The address of any page of Nextcloud is enough.
      const server = url
        .replace(/[?#].*$/, '')
        .replace(/([^/])\/(index\.php|remote\.php|apps|login|settings|f|s)(\/.*)?$/, '$1')
      await request(context, at(server, '/index.php/apps/notes/api/v1/notes'), {
        headers: basic(user, password),
        json: {
          // The title becomes the name of a file there, and those are limited in bytes.
          title: cutBytes(item.title, 230),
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
    help: 'Create an access token in Memos under Settings, Access Tokens. Older versions have it under Settings, My Account.',
    fields: [{ ...url, placeholder: 'https://memos.example.org' }, key],
    suggests,
    async send(context, { url = '', key }, item) {
      const tags = item.tags.map((tag) => `#${tag.trim().replace(/[\s,]+/g, '-')}`).join(' ')
      const text = `# ${escapeText(item.title)}\n\n${asMarkdown(item)}`
      // Every page of Memos answers with success, also to things that are sent there. It never lives below a path.
      const { origin } = new URL(at(url, ''))
      const headers = bearer(key)
      // Version 26.10 moved everything from /api/v1 to /api. Older ones only know the first.
      const { status } = await ask(context, `${origin}/api/v1/memos?pageSize=1`, { headers })
      const path = status === 404 || status === 410 ? '/api/memos' : '/api/v1/memos'
      parsed(
        await request(context, `${origin}${path}`, {
          headers,
          json: {
            // Memos takes 8 KB unless its administrator allows more. The link to the whole article comes first.
            content: `${cutBytes(text, 7800 - tags.length)}\n\n${tags}`,
            visibility: 'PRIVATE',
          },
        }),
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
              // A summary has no address to read on, so all of it goes along.
              abstractNote:
                item.kind === 'summary' ? cut(asText(item.markdown), 10_000) : item.text,
              date: item.publishedAt ? new Date(item.publishedAt).toISOString().slice(0, 10) : '',
              accessDate: new Date(context.now()).toISOString().slice(0, 19).replace('T', ' '),
              extra: item.note ?? '',
              // Zotero refuses a longer name, and some feeds put every author of a paper into one.
              creators: item.author ? [{ creatorType: 'author', name: cut(item.author, 255) }] : [],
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
