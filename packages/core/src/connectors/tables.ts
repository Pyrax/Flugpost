import { UserError } from '../context.ts'
import { asText } from './formats.ts'
import { isSame } from './repeats.ts'
import { answerOf, at, bearer, request } from './request.ts'
import { withNote } from './texts.ts'
import { type Item, inGroup, type OutgoingItem } from './types.ts'

const token = { id: 'key', label: 'Token', secret: true }

const row = (item: Item) => ({
  Title: item.title,
  Link: item.url ?? '',
  // A summary has no address to read on, so all of it goes along.
  Text: item.kind === 'summary' ? asText(item.markdown) : withNote(item),
  Outlet: item.outlet ?? '',
  Tags: item.tags.join(', '),
})
type Row = Partial<ReturnType<typeof row>>

/** The column that says most about an item, and what stands in it. */
const clueOf = ({ url, title }: Item) =>
  (url ? ['Link', url] : ['Title', title]) as [string, string]

const rowOf = (rows: Row[], item: OutgoingItem) =>
  rows.find(({ Title, Link, Text }) => isSame(item, { title: Title, text: `${Link} ${Text}` }))

const names = ['Title', 'Link', 'Text', 'Outlet', 'Tags']
const columns = 'The table needs the text columns Title, Link, Text, Outlet and Tags.'

/** Some services take a row without a word about columns that they do not have. */
function checkColumns(found: { name: string }[]): void {
  const missing = names.filter((name) => !found.some((column) => column.name === name))
  if (missing.length > 0)
    throw new UserError(`These columns are missing in the table: ${missing.join(', ')}. ${columns}`)
}

/** One row for every item. */
export const tables = inGroup({ group: 'tables', suggests: { bookmarks: true } }, [
  {
    id: 'airtable',
    name: 'Airtable',
    help: `Create a token on this page with the scope data.records:write for your base. ${columns}`,
    link: 'https://airtable.com/create/tokens',
    fields: [
      token,
      { id: 'table', label: 'Address of the table', placeholder: 'https://airtable.com/app…/tbl…' },
    ],
    async prepare(_, values) {
      const table = /(app\w{10,})\/(tbl\w{10,})/.exec(values.table ?? '')
      if (!table) throw new UserError('This is not the address of a table in Airtable.')
      return { ...values, tableId: `${table[1]}/${table[2]}` }
    },
    async send(context, { key, tableId }, item) {
      await request(context, `https://api.airtable.com/v0/${tableId}`, {
        headers: bearer(key),
        json: { typecast: true, records: [{ fields: row(item) }] },
      })
    },
    /**
     * To read, a token would need another permission. But Airtable also looks itself, and adds the row when there is none.
     */
    async find(context, { key, tableId }, item) {
      const { records } = await answerOf<{ records: unknown[] }>(
        context,
        `https://api.airtable.com/v0/${tableId}`,
        {
          method: 'PATCH',
          headers: bearer(key),
          json: {
            // With another text it is another row, or it would write over what stands there.
            performUpsert: { fieldsToMergeOn: ['Title', 'Text', ...(item.url ? ['Link'] : [])] },
            typecast: true,
            records: [{ fields: row(item) }],
          },
        },
      )
      return records[0]
    },
  },
  {
    id: 'baserow',
    name: 'Baserow',
    help: `Create a database token in the settings of your account. ${columns}`,
    fields: [
      {
        id: 'table',
        label: 'Address of the table',
        placeholder: 'https://baserow.io/database/1/table/2',
      },
      token,
    ],
    async prepare(context, values) {
      const [, server = '', id] =
        /^(https?:\/\/[^/]+)\/.*table\/(\d+)/.exec(values.table ?? '') ?? []
      if (!id) throw new UserError('This is not the address of a table in Baserow.')
      // Only the hosted service has a server of its own for programs.
      const api = server.replace(/^https:\/\/(www\.)?baserow\.io$/, 'https://api.baserow.io')
      checkColumns(
        await answerOf(context, `${api}/api/database/fields/table/${id}/`, {
          headers: { Authorization: `Token ${values.key}` },
        }),
      )
      return { ...values, rows: `${api}/api/database/rows/table/${id}/?user_field_names=true` }
    },
    async send(context, { rows = '', key }, item) {
      await request(context, rows, { headers: { Authorization: `Token ${key}` }, json: row(item) })
    },
    async find(context, { rows = '', key }, item) {
      const [field, value] = clueOf(item)
      const only = { filter_type: 'AND', filters: [{ type: 'equal', field, value }] }
      const { results } = await answerOf<{ results: Row[] }>(
        context,
        `${rows}&filters=${encodeURIComponent(JSON.stringify(only))}`,
        { headers: { Authorization: `Token ${key}` } },
      )
      return rowOf(results, item)
    },
  },
  {
    id: 'nocodb',
    name: 'NocoDB',
    help: `Create a token under Account, Tokens, and copy the ID from the menu of the table. ${columns}`,
    fields: [
      { id: 'url', label: 'Address', value: 'https://app.nocodb.com' },
      { id: 'table', label: 'ID of the table', placeholder: 'm1a2b3c4d5e6f7g' },
      token,
    ],
    async prepare(context, values) {
      // The browser shows /dashboard/#/… behind the address of a server, which is not part of it.
      const url = (values.url ?? '').replace(/(\/dashboard)?\/*([?#].*)?$/, '')
      const path = `/api/v2/tables/${encodeURIComponent(values.table ?? '')}/records`
      // NocoDB leaves out what has no column and still says that it worked. Reading names the missing ones.
      await request(context, at(url, `${path}?limit=1&fields=${names.join(',')}`), {
        headers: { 'xc-token': values.key ?? '' },
      })
      return { ...values, url }
    },
    async send(context, { url = '', table = '', key = '' }, item) {
      await request(context, at(url, `/api/v2/tables/${encodeURIComponent(table)}/records`), {
        headers: { 'xc-token': key },
        json: row(item),
      })
    },
    async find(context, { url = '', table = '', key = '' }, item) {
      const [field, value] = clueOf(item)
      // Only newer versions know quotation marks, so they are left out where nothing needs them.
      const where = /[,()]/.test(value)
        ? `@(${field},eq,${JSON.stringify(value)})`
        : `(${field},eq,${value})`
      const path = `/api/v2/tables/${encodeURIComponent(table)}/records?where=${encodeURIComponent(where)}`
      const { list } = await answerOf<{ list: Row[] }>(context, at(url, path), {
        headers: { 'xc-token': key },
      })
      return rowOf(list, item)
    },
  },
  {
    id: 'grist',
    name: 'Grist',
    help: `Create an API key in the settings of your profile. The ID of the document is in its settings, and the ID of the table is under Raw data. ${columns}`,
    fields: [
      { id: 'url', label: 'Address', value: 'https://docs.getgrist.com' },
      { id: 'document', label: 'ID of the document' },
      { id: 'table', label: 'ID of the table', value: 'Table1' },
      { ...token, label: 'API key' },
    ],
    async send(context, { url = '', document = '', table = '', key }, item) {
      const path = [document, 'tables', table, 'records'].map(encodeURIComponent).join('/')
      await request(context, at(url, `/api/docs/${path}`), {
        headers: bearer(key),
        json: { records: [{ fields: row(item) }] },
      })
    },
    async find(context, { url = '', document = '', table = '', key }, item) {
      const path = [document, 'tables', table, 'records'].map(encodeURIComponent).join('/')
      const [field, value] = clueOf(item)
      const only = encodeURIComponent(JSON.stringify({ [field]: [value] }))
      const { records } = await answerOf<{ records: { fields: Row }[] }>(
        context,
        at(url, `/api/docs/${path}?filter=${only}`),
        { headers: bearer(key) },
      )
      return rowOf(
        records.map(({ fields }) => fields),
        item,
      )
    },
  },
  {
    id: 'coda',
    name: 'Coda',
    help: `Create an API token on this page. ${columns}`,
    link: 'https://coda.io/account',
    fields: [
      { id: 'page', label: 'Address of the doc', placeholder: 'https://coda.io/d/…' },
      { id: 'table', label: 'Name of the table' },
      { ...token, label: 'API token' },
    ],
    async prepare(context, values) {
      // https://coda.io/d/Reading-list_dAbCdEf1234/… has the id behind "_d".
      const id = /\/d\/(?:[^/]*_)?d([\w-]{10})(?:[/?#]|$)/.exec(values.page ?? '')?.[1]
      if (!id) throw new UserError('This is not the address of a doc in Coda.')
      const read = <T>(path: string) =>
        answerOf<T>(context, `https://coda.io/apis/v1/docs/${id}/tables/${path}`, {
          headers: bearer(values.key),
        })
      const found = await read<{ id: string; tableType?: string; parentTable?: { id: string } }>(
        encodeURIComponent(values.table ?? ''),
      )
      // Rows can only be added to the table itself, not to a view of it.
      const tableId = (found.tableType === 'view' && found.parentTable?.id) || found.id
      // Coda accepts a row before it looks at the columns.
      const { items = [] } = await read<{ items?: { name: string }[] }>(
        `${encodeURIComponent(tableId)}/columns?limit=100`,
      )
      checkColumns(items)
      return { ...values, document: id, tableId }
    },
    // Connections from before have no tableId.
    async send(context, { document, table = '', tableId = table, key }, item) {
      const cells = Object.entries(row(item)).map(([column, value]) => ({ column, value }))
      await request(
        context,
        `https://coda.io/apis/v1/docs/${document}/tables/${encodeURIComponent(tableId)}/rows`,
        { headers: bearer(key), json: { rows: [{ cells }] } },
      )
    },
    async find(context, { document, table = '', tableId = table, key }, item) {
      const only = clueOf(item)
        .map((word) => JSON.stringify(word))
        .join(':')
      const { items } = await answerOf<{ items: { values: Row }[] }>(
        context,
        `https://coda.io/apis/v1/docs/${document}/tables/${encodeURIComponent(tableId)}/rows?useColumnNames=true&query=${encodeURIComponent(only)}`,
        { headers: bearer(key) },
      )
      return rowOf(
        items.map(({ values }) => values),
        item,
      )
    },
  },
])
