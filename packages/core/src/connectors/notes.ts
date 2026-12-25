import { escapeSigns } from '../content/markdown.ts'
import { type Context, UserError } from '../context.ts'
import { asText, escapeMarkup, outsideCode, withoutHeadings } from './formats.ts'
import { notion } from './notion.ts'
import { isSame, uuidOf } from './repeats.ts'
import { answerOf, ask, at, basic, bearer, formOf, pick, request } from './request.ts'
import { asMarkdown, cut, cutBytes, sizeOf, toHtml } from './texts.ts'
import { type Item, inGroup, key, type Values } from './types.ts'

const url = { id: 'url', label: 'Address' }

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

/** Every page in a space of Confluence needs a title of its own. */
const datedTitle = (
  { title, publishedAt }: Pick<Item, 'title' | 'publishedAt'>,
  { now }: Context,
  length = 10,
) => {
  const when = new Date(publishedAt || now()).toISOString().replace('T', ' ')
  return `${cut(title, 230)} (${when.slice(0, length)})`
}

const siyuanPath = (title: string) => `/Flugpost/${title.replaceAll('/', ' ')}`

/** The address of any page of Nextcloud is enough. */
const notesAt = (url = '') => {
  const server = url
    .replace(/[?#].*$/, '')
    .replace(/([^/])\/(index\.php|remote\.php|apps|login|settings|f|s)(\/.*)?$/, '$1')
  return at(server, '/index.php/apps/notes/api/v1/notes')
}

/** Every page of Memos answers with success, also to things that are sent there. It never lives below a path. */
async function memosOf(context: Context, { url = '', key }: Values): Promise<string> {
  const { origin } = new URL(at(url, ''))
  // Version 26.10 moved everything from /api/v1 to /api. Older ones only know the first.
  const { status } = await ask(context, `${origin}/api/v1/memos?pageSize=1`, {
    headers: bearer(key),
  })
  return `${origin}${status === 404 || status === 410 ? '/api/memos' : '/api/v1/memos'}`
}

/** Eight signs without 0, 1 and O, which look too much alike. */
const zoteroKey = (delivery: string) =>
  delivery.slice(0, 8).toUpperCase().replaceAll('0', 'G').replaceAll('1', 'H')

/** Places for the text itself. */
export const notes = inGroup({ group: 'notes', suggests: { bookmarks: true, summaries: true } }, [
  notion,
  {
    id: 'joplin',
    name: 'Joplin',
    help: 'Switch on the Web Clipper in the settings of Joplin and copy its token. Everything lands in the notebook that you created last. Joplin has to be open and only answers on its own computer. For Flugpost on a server you need a tunnel, for example with SSH.',
    fields: [
      { ...url, value: 'http://127.0.0.1:41184' },
      { ...key, label: 'Token' },
    ],
    async send(context, { url = '', key = '' }, item) {
      await request(context, at(url, `/notes?token=${encodeURIComponent(key)}`), {
        json: {
          id: item.delivery,
          title: item.title,
          body: asMarkdown(item),
          source_url: item.url ?? '',
        },
        // Joplin loads every picture of a note before it answers.
        timeout: 120_000,
      })
    },
    find: (context, { url = '', key = '' }, item) =>
      request(context, at(url, `/notes/${item.delivery}?token=${encodeURIComponent(key)}`)),
  },
  {
    id: 'logseq',
    name: 'Logseq',
    help: 'Switch on the HTTP APIs server in the settings of Logseq, start it and create a token there. Everything lands on the page Flugpost.',
    fields: [
      { ...url, value: 'http://127.0.0.1:12315' },
      { ...key, label: 'Token' },
    ],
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
    async find(context, { url = '', key }, item) {
      type Block = { content?: string; title?: string }
      const blocks = await answerOf<Block[] | null>(context, at(url, '/api'), {
        headers: bearer(key),
        json: { method: 'logseq.Editor.getPageBlocksTree', args: ['Flugpost'] },
      })
      return blocks?.some(({ content, title = content }) => isSame(item, { title, text: title }))
    },
  },
  {
    id: 'confluence',
    name: 'Confluence',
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
      const { results } = await answerOf<{ results: { id: string }[] }>(
        context,
        at(url, `/wiki/api/v2/spaces?keys=${encodeURIComponent(values.space ?? '')}`),
        { headers: basic(values.user, values.key) },
      )
      if (!results[0]) throw new UserError('Confluence has no space with this key.')
      return { ...values, url, spaceId: results[0].id }
    },
    async send(context, { url = '', user, key, space, spaceId }, item) {
      const body = { representation: 'storage', value: toHtml(item) }
      const create = (title: string) => {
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
      // Every title may exist only once in a space, so a second one on the same day gets the time as well.
      await create(datedTitle(item, context)).catch((error: Error) => {
        if (!error.message.includes('error 400')) throw error
        return create(datedTitle({ title: item.title }, context, 19))
      })
    },
    async find(context, { url = '', user, key, space, spaceId = '' }, item) {
      interface Page {
        createdAt?: string
        history?: { createdDate: string }
        body: { storage: { value: string } }
      }
      const title = datedTitle(item, context)
      const path = user
        ? `/wiki/api/v2/pages?${formOf({ 'space-id': spaceId, title, 'body-format': 'storage' })}`
        : `/rest/api/content?${formOf({ spaceKey: space, title, expand: 'body.storage,history' })}`
      const { results } = await answerOf<{ results: Page[] }>(context, at(url, path), {
        headers: user ? basic(user, key) : bearer(key),
      })
      return results.some(({ createdAt, history, body }) =>
        isSame(item, { title, text: body.storage.value, time: createdAt ?? history?.createdDate }),
      )
    },
  },
  {
    id: 'outline',
    name: 'Outline',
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
      const list = at(origin, '/api/collections.list')
      const { data } = await answerOf<{ data: { id: string; name: string }[] }>(context, list, {
        headers: bearer(values.key),
        // At most 100 come back, so Outline has to look for the name itself.
        json: { limit: 100, query: values.collection },
      })
      const collection = pick(data, values.collection, ({ name }) => name)
      if (!collection) throw new UserError('Outline has no collection with this name.')
      return { ...values, url: origin, collectionId: collection.id }
    },
    async send(context, { url = '', key, collectionId }, item) {
      await request(context, at(url, '/api/documents.create'), {
        headers: bearer(key),
        json: {
          id: uuidOf(item.delivery),
          collectionId,
          title: cut(item.title, 95),
          text: asMarkdown(item),
          publish: true,
        },
      })
    },
    find: (context, { url = '', key }, item) =>
      request(context, at(url, '/api/documents.info'), {
        headers: bearer(key),
        json: { id: uuidOf(item.delivery) },
      }),
  },
  {
    id: 'bookstack',
    name: 'BookStack',
    help: 'Create an API token in BookStack in your profile. It has an ID and a secret. If you cannot create one, an administrator has to give your role the permission Access System API.',
    fields: [
      { ...url, placeholder: 'https://wiki.example.org' },
      { id: 'id', label: 'Token ID' },
      { ...key, label: 'Token secret' },
      { id: 'book', label: 'Name of the book' },
    ],
    suggests: { summaries: true },
    async prepare(context, values) {
      const { data } = await answerOf<{ data: { id: number; name: string }[] }>(
        context,
        at(values.url ?? '', '/api/books?count=500'),
        { headers: { Authorization: `Token ${values.id}:${values.key}` } },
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
    async find(context, { url = '', id, key, bookId }, item) {
      type Page = { name: string; markdown?: string; html?: string; created_at: string }
      const headers = { Authorization: `Token ${id}:${key}` }
      const newest = formOf({
        'filter[name]': cut(item.title, 250),
        'filter[book_id]': bookId,
        sort: '-id',
        count: '1',
      })
      const { data } = await answerOf<{ data: { id: number }[] }>(
        context,
        at(url, `/api/pages?${newest}`),
        { headers },
      )
      if (!data[0]) return
      const page = await answerOf<Page>(context, at(url, `/api/pages/${data[0].id}`), { headers })
      const { name: title, markdown, html, created_at: time } = page
      return isSame(item, { title, text: markdown || html, time })
    },
  },
  {
    id: 'trilium',
    name: 'Trilium Notes',
    help: 'Create a token in Trilium under Options, ETAPI. New notes land at the top of the tree unless you enter the ID of a note.',
    fields: [
      { ...url, value: 'http://127.0.0.1:37840' },
      { ...key, label: 'ETAPI token' },
      { id: 'parent', label: 'ID of the note above', value: 'root' },
    ],
    async send(context, { url = '', key = '', parent }, item) {
      // People copy the address with an open note behind it, or with the path of ETAPI.
      const server = url.replace(/(\/etapi)?\/*([?#].*)?$/, '')
      await request(context, at(server, '/etapi/create-note'), {
        headers: { Authorization: key },
        json: {
          noteId: item.delivery,
          parentNoteId: parent,
          title: item.title,
          type: 'text',
          content: toHtml(item),
        },
        // It has a note with this id, so an earlier try arrived.
        expects: 409,
      })
    },
  },
  {
    id: 'siyuan',
    name: 'SiYuan',
    help: 'Copy the API token from SiYuan under Settings, Authentication. Before version 3.7 it is under Settings, About.',
    fields: [
      { ...url, value: 'http://127.0.0.1:6806' },
      { ...key, label: 'API token' },
      { id: 'notebook', label: 'Name of the notebook' },
    ],
    async prepare(context, values) {
      type Answer = { data?: { notebooks: { id: string; name: string; closed?: boolean }[] } }
      const list = at(values.url ?? '', '/api/notebook/lsNotebooks')
      const { data } = await answerOf<Answer>(context, list, {
        headers: { Authorization: `Token ${values.key}` },
        json: {},
      })
      // SiYuan also lists closed notebooks, but takes nothing for them.
      const open = data?.notebooks.filter(({ closed }) => !closed)
      const notebook = pick(open, values.notebook, ({ name }) => name)
      if (!notebook) throw new UserError('SiYuan has no open notebook with this name.')
      return { ...values, notebookId: notebook.id }
    },
    async send(context, { url = '', key, notebookId }, item) {
      const address = at(url, '/api/filetree/createDocWithMd')
      // Errors arrive as a success with a number.
      const { code, msg } = await answerOf<{ code?: number; msg?: string }>(context, address, {
        headers: { Authorization: `Token ${key}` },
        json: {
          notebook: notebookId,
          path: siyuanPath(item.title),
          markdown: withoutFormulas(asMarkdown(item)),
        },
      })
      if (code) throw new UserError(`SiYuan did not take this: ${msg || `error ${code}`}`)
    },
    async find(context, { url = '', key, notebookId }, item) {
      const read = <T>(path: string, json: unknown) =>
        answerOf<{ data?: T }>(context, at(url, path), {
          headers: { Authorization: `Token ${key}` },
          json,
        })
      const path = siyuanPath(item.title)
      const { data: ids } = await read<string[]>('/api/filetree/getIDsByHPath', {
        notebook: notebookId,
        path,
      })
      // Every id begins with the time.
      const id = ids?.sort().at(-1)
      if (!id) return
      const { data } = await read<{ content: string }>('/api/export/exportMdContent', { id })
      return isSame(item, { title: item.title, text: data?.content })
    },
  },
  {
    id: 'wordpress',
    name: 'WordPress (drafts)',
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
    async find(context, { url = '', user, key, api = '/wp-json' }, item) {
      type Post = { title: { raw: string }; content: { raw: string }; modified_gmt: string }
      // Someone may have published it in the meantime.
      const query = formOf({
        context: 'edit',
        status: 'draft,pending,publish,future,private',
        per_page: '20',
        _fields: 'title,content,modified_gmt',
      })
      const newest = `${api}/wp/v2/posts${api.includes('?') ? '&' : '?'}${query}`
      const posts = await answerOf<Post[]>(context, at(siteOf(url), newest), {
        headers: basic(user, key),
      })
      return posts.some(({ title, content, modified_gmt: time }) =>
        isSame(item, { title: title.raw, text: content.raw, time: `${time}Z` }),
      )
    },
  },
  {
    id: 'buttondown',
    name: 'Buttondown (drafts)',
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
    async find(context, { key }, item) {
      type Email = { subject: string; body: string; creation_date: string }
      const newest = 'https://api.buttondown.com/v1/emails?status=draft&ordering=-creation_date'
      const { results } = await answerOf<{ results: Email[] }>(context, newest, {
        headers: { Authorization: `Token ${key}` },
      })
      return results.some(({ subject: title, body: text, creation_date: time }) =>
        isSame(item, { title, text, time }),
      )
    },
  },
  {
    id: 'nextcloud',
    name: 'Nextcloud Notes',
    help: 'Create an app password in Nextcloud under Settings, Security. The user name is the one you signed in with there, which can be an email address.',
    fields: [
      { ...url, placeholder: 'https://cloud.example.org' },
      { id: 'user', label: 'User name' },
      { id: 'password', label: 'App password', secret: true },
    ],
    async send(context, { url, user, password }, item) {
      await request(context, notesAt(url), {
        headers: basic(user, password),
        json: {
          // The title becomes the name of a file there, and those are limited in bytes.
          title: cutBytes(item.title, 230),
          category: 'Flugpost',
          content: `# ${item.title}\n\n${asMarkdown(item)}`,
        },
      })
    },
    async find(context, { url, user, password }, item) {
      // Of notes that nobody changed since then, only the id comes back. An item is tried for two weeks.
      const since = Math.floor(context.now() / 1000) - 15 * 86_400
      const notes = await answerOf<{ content?: string; modified: number }[]>(
        context,
        `${notesAt(url)}?category=Flugpost&pruneBefore=${since}`,
        { headers: basic(user, password) },
      )
      return notes.some(
        ({ content, modified }) =>
          content && isSame(item, { title: content, text: content, time: modified * 1000 }),
      )
    },
  },
  {
    id: 'memos',
    name: 'Memos',
    help: 'Create an access token in Memos under Settings, Access Tokens. Older versions have it under Settings, My Account.',
    fields: [{ ...url, placeholder: 'https://memos.example.org' }, key],
    async send(context, values, item) {
      // Some feeds put a whole list of words into one tag.
      const tags = cutBytes(
        item.tags.map((tag) => `#${tag.trim().replace(/[\s,]+/g, '-')}`).join(' '),
        2000,
      )
      const text = `# ${escapeSigns(item.title)}\n\n${asMarkdown(item)}`
      // Some older versions choose an id themselves.
      await answerOf(context, `${await memosOf(context, values)}?memoId=${item.delivery}`, {
        headers: bearer(values.key),
        json: {
          // Memos takes 8 KB unless its administrator allows more. The link to the whole article comes first.
          content: `${cutBytes(text, 7800 - sizeOf(tags))}\n\n${tags}`,
          visibility: 'PRIVATE',
        },
      })
    },
    find: async (context, values, item) =>
      answerOf(context, `${await memosOf(context, values)}/${item.delivery}`, {
        headers: bearer(values.key),
      }),
  },
  {
    id: 'zotero',
    name: 'Zotero',
    help: 'Create a private key with write access on this page. It also shows your user ID.',
    link: 'https://www.zotero.org/settings/keys',
    fields: [{ id: 'user', label: 'User ID', placeholder: '1234567' }, key],
    suggests: { bookmarks: true },
    async send(context, { user = '', key = '' }, item) {
      type Answer = { failed?: Record<string, { code?: number; message?: string }> }
      const address = `https://api.zotero.org/users/${user.trim()}/items`
      const { failed } = await answerOf<Answer>(context, address, {
        headers: { 'Zotero-API-Key': key, 'Zotero-API-Version': '3' },
        json: [
          {
            // Zotero refuses version 0 of something that it has already, and says so with 412.
            key: zoteroKey(item.delivery),
            version: 0,
            itemType: 'webpage',
            title: item.title,
            url: item.url ?? '',
            websiteTitle: item.outlet ?? '',
            // A summary has no address to read on, so all of it goes along.
            abstractNote: item.kind === 'summary' ? cut(asText(item.markdown), 10_000) : item.text,
            date: item.publishedAt ? new Date(item.publishedAt).toISOString().slice(0, 10) : '',
            accessDate: new Date(context.now()).toISOString().slice(0, 19).replace('T', ' '),
            extra: item.note ?? '',
            // Zotero refuses a longer name, and some feeds put every author of a paper into one.
            creators: item.author ? [{ creatorType: 'author', name: cut(item.author, 255) }] : [],
            tags: item.tags.map((tag) => ({ tag })),
          },
        ],
      })
      const [problem] = Object.values(failed ?? {})
      if (problem && problem.code !== 412)
        throw new UserError(`Zotero refused this: ${problem.message ?? 'unknown'}.`)
    },
  },
])
