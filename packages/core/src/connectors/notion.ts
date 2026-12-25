import { type Context, UserError } from '../context.ts'
import { outsideCode } from './formats.ts'
import { isSame } from './repeats.ts'
import { answerOf, ask, bearer, parsed, refusal, request } from './request.ts'
import { asMarkdown, cut } from './texts.ts'
import { type Item, key, type Listed } from './types.ts'

const headersOf = (key = '') => ({ ...bearer(key), 'Notion-Version': '2026-03-11' })

const notionAt = (path: string) => `https://api.notion.com/v1/${path}`

interface Page {
  id: string
  created_time: string
  parent: { page_id?: string }
  properties: Record<string, { title?: { plain_text: string }[] }>
}

const titleOf = ({ properties }: Page, column: string) =>
  properties[column]?.title?.map(({ plain_text: text }) => text).join('')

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
  const read = (path: string) => ask(context, notionAt(path), { headers: headersOf(key) })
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
  const text = (content: string) => [{ text: { content: cut(content, 2000) } }]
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
      { multi_select: item.tags.map((tag) => ({ name: cut(tag.replace(/,/g, ' '), 100) })) },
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

export const notion: Listed = {
  id: 'notion',
  name: 'Notion',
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
    await request(context, notionAt('pages'), {
      headers: headersOf(key),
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
  async find(context, { key, page = '', source, columns = '{}' }, item) {
    const headers = headersOf(key)
    const { title = 'title' }: NotionColumns = JSON.parse(columns)
    const [path, json] = source
      ? [
          `data_sources/${source}/query`,
          {
            filter: { property: title, title: { equals: cut(item.title, 2000) } },
            sorts: [{ timestamp: 'created_time', direction: 'descending' }],
            page_size: 5,
          },
        ]
      : [
          'search',
          {
            query: item.title,
            filter: { property: 'object', value: 'page' },
            sort: { timestamp: 'last_edited_time', direction: 'descending' },
            page_size: 10,
          },
        ]
    const { results } = await answerOf<{ results: Page[] }>(context, notionAt(path), {
      headers,
      json,
    })
    const bare = (id = '') => id.replaceAll('-', '')
    const newest = results.find(
      (found) =>
        titleOf(found, title) === cut(item.title, 2000) &&
        (source || bare(found.parent.page_id) === bare(page)),
    )
    if (!newest) return
    const { markdown: text } = await answerOf<{ markdown: string }>(
      context,
      notionAt(`pages/${newest.id}/markdown?markdown_version=v2`),
      { headers },
    )
    return isSame(item, { title: item.title, text, time: newest.created_time })
  },
}
