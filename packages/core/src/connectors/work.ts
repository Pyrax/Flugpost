import { type Context, UserError } from '../context.ts'
import { isSame, uuidOf } from './repeats.ts'
import { answerOf, at, bearer, formOf, parsed, pick, refusal, request } from './request.ts'
import { asMarkdown, cut, issueText, linked, plain, said, toHtml } from './texts.ts'
import { inGroup, key, type OutgoingItem, type Values } from './types.ts'

/** Where something should happen with an article. */
export const work = inGroup({ group: 'work', suggests: {} }, [
  {
    id: 'todoist',
    name: 'Todoist',
    help: 'Copy the API token from this page. Each item becomes a task in the inbox.',
    link: 'https://app.todoist.com/app/settings/integrations/developer',
    fields: [{ ...key, label: 'API token' }],
    async send(context, { key }, item) {
      // The name of a task has room for 500 signs, which a long address alone can fill.
      const args =
        linked(item).length <= 500
          ? {
              content: linked(item),
              // A summary has no address to open, so all of it goes here. There is room for 16383 signs.
              description: item.kind === 'summary' ? plain(item, 16_000) : cut(said(item), 2000),
            }
          : { content: cut(item.title, 480), description: plain(item, 2000) }
      // Only a command has an id that Todoist remembers, for two weeks. A simple request for a task has none.
      const uuid = uuidOf(item.delivery)
      const command = { type: 'item_add', uuid, temp_id: item.delivery, args }
      const url = 'https://api.todoist.com/api/v1/sync'
      const response = await request(context, url, {
        headers: bearer(key),
        form: { commands: JSON.stringify([command]) },
      })
      type Result = 'ok' | { http_code?: number }
      const result = parsed<{ sync_status?: Record<string, Result> }>(response).sync_status?.[uuid]
      if (result !== 'ok')
        throw refusal(url, {
          ...response,
          status: result?.http_code ?? 400,
          text: JSON.stringify(result ?? {}),
        })
    },
  },
  {
    id: 'monday',
    name: 'monday.com',
    help: 'Copy your API token in monday.com under Developers, My access tokens. The text arrives as an update of the new item.',
    fields: [
      {
        id: 'board',
        label: 'Address of the board',
        placeholder: 'https://example.monday.com/boards/…',
      },
      { ...key, label: 'API token' },
    ],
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
        await describe(context, key, created.id, item)
      } catch (error) {
        // Otherwise the next try would leave a second one.
        const remove = 'mutation ($item: ID!) { delete_item (item_id: $item) { id } }'
        await monday(context, key, remove, { item: created.id }).catch(() => {})
        throw error
      }
    },
    async find(context, { boardId, key }, item) {
      type Found = { id: string; created_at: string; updates: { body: string }[] }
      const { boards } = await monday<{ boards: { items_page: { items: Found[] } }[] }>(
        context,
        key,
        `query ($board: [ID!], $names: CompareValue!) { boards (ids: $board) { items_page (limit: 25, query_params:
          { rules: [{ column_id: "name", compare_value: $names, operator: any_of }] }) { items { id created_at updates (limit: 5) { body } } } } }`,
        { board: [boardId], names: [cut(item.title, 250)] },
      )
      const { title } = item
      const found = boards[0]?.items_page.items.find(({ created_at: time, updates }) => {
        const text = updates.map(({ body }) => body).join()
        // When the answer to the first of two requests got lost, the second one with the text was never sent.
        const bare = { ...item, url: null, note: '', markdown: '', text: '' }
        return isSame(updates.length > 0 ? item : bare, { title, text, time })
      })
      if (found?.updates.length === 0) await describe(context, key, found.id, item)
      return found
    },
  },
  {
    id: 'trello',
    name: 'Trello',
    help: 'Create a Power-Up on this page, then an API key for it. The link "Token" beside the key gives you the token.',
    link: 'https://trello.com/power-ups/admin',
    fields: [
      { ...key, label: 'API key' },
      { id: 'token', label: 'Token', secret: true },
      { id: 'board', label: 'Address of the board', placeholder: 'https://trello.com/b/…' },
      { id: 'list', label: 'Name of the list', placeholder: 'To do' },
    ],
    async prepare(context, values) {
      const board = /\/b\/(\w+)/.exec(values.board ?? '')?.[1]
      if (!board) throw new UserError('This is not the address of a Trello board.')
      const lists = await answerOf<{ id: string; name: string }[]>(
        context,
        `https://api.trello.com/1/boards/${board}/lists?${trello(values)}`,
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
    async find(context, values, item) {
      const board = /\/b\/(\w+)/.exec(values.board ?? '')?.[1]
      const cards = await answerOf<{ id: string; name: string; desc: string }[]>(
        context,
        `https://api.trello.com/1/boards/${board}/cards?filter=all&sort=-id&limit=50&fields=name,desc&${trello(values)}`,
      )
      return cards.find(({ id, name, desc }) =>
        // The id begins with the second in which the card was made.
        isSame(item, { title: name, text: desc, time: Number.parseInt(id.slice(0, 8), 16) * 1000 }),
      )
    },
  },
  {
    id: 'asana',
    name: 'Asana',
    help: 'Create a personal access token on this page. Then open the project and copy its address.',
    link: 'https://app.asana.com/0/my-apps',
    fields: [
      { ...key, label: 'Access token' },
      { id: 'project', label: 'Address of the project', placeholder: 'https://app.asana.com/…' },
    ],
    async prepare(_, values) {
      const id = /\/(?:project|0)\/(\d+)/.exec(values.project ?? '')?.[1]
      if (!id) throw new UserError('This is not the address of an Asana project.')
      return { ...values, projectId: id }
    },
    async send(context, { key, projectId }, item) {
      await request(context, 'https://app.asana.com/api/1.0/tasks', {
        headers: bearer(key),
        json: { data: { name: item.title, notes: plain(item, 20_000), projects: [projectId] } },
      })
    },
    async find(context, { key, projectId }, item) {
      type Found = { name: string; notes: string; created_at: string }
      const query = formOf({
        project: projectId,
        modified_since: new Date(lately(context)).toISOString(),
        opt_fields: 'name,notes,created_at',
        limit: '100',
      })
      const url = `https://app.asana.com/api/1.0/tasks?${query}`
      const { data } = await answerOf<{ data: Found[] }>(context, url, { headers: bearer(key) })
      return data.find(({ name, notes, created_at: time }) =>
        isSame(item, { title: name, text: notes, time }),
      )
    },
  },
  {
    id: 'clickup',
    name: 'ClickUp',
    help: 'Copy the API token from this page. Then open the list in the browser and copy its address.',
    link: 'https://app.clickup.com/settings/apps',
    fields: [
      { ...key, label: 'API token' },
      { id: 'list', label: 'Address of the list', placeholder: 'https://app.clickup.com/…' },
    ],
    async prepare(_, values) {
      // The address ends with the number of the view, which contains the number of the list.
      // With 4, 5 or 7 in front, it is the number of a space, a folder or the whole workspace.
      const list = /\/li\/(\d+)|\/(?![457]-)[^/-]+-(\d{6,})-\d+/.exec(values.list ?? '')
      if (!list) throw new UserError('This is not the address of a list in ClickUp.')
      return { ...values, listId: (list[1] ?? list[2]) as string }
    },
    async send(context, { key = '', listId }, item) {
      await request(context, `https://api.clickup.com/api/v2/list/${listId}/task`, {
        headers: { Authorization: key },
        json: { name: item.title, markdown_content: issueText(item), tags: item.tags },
      })
    },
    async find(context, { key = '', listId }, item) {
      type Found = { name: string; markdown_description?: string; date_created: string }
      const query = `include_closed=true&include_markdown_description=true&date_created_gt=${lately(context)}`
      const { tasks } = await answerOf<{ tasks: Found[] }>(
        context,
        `https://api.clickup.com/api/v2/list/${listId}/task?${query}`,
        { headers: { Authorization: key } },
      )
      return tasks.find(({ name, markdown_description: text, date_created: time }) =>
        isSame(item, { title: name, text, time: Number(time) }),
      )
    },
  },
  {
    id: 'vikunja',
    name: 'Vikunja',
    help: 'Create an API token in Vikunja under Settings, API tokens. It needs Read all for projects, and Read all and Create for tasks. If one of them is missing, Vikunja calls the token invalid.',
    fields: [
      { id: 'url', label: 'Address', placeholder: 'https://tasks.example.org' },
      { ...key, label: 'API token' },
      { id: 'project', label: 'Name of the project', value: 'Inbox' },
    ],
    async prepare(context, values) {
      const projects: { id: number; title: string }[] = []
      // The server decides how many come at a time, usually 50, and says how many pages there are.
      for (let page = 1, last = 1; page <= last; page++) {
        const response = await request(
          context,
          at(values.url ?? '', `/api/v1/projects?per_page=250&page=${page}`),
          { headers: bearer(values.key) },
        )
        projects.push(...(parsed<{ id: number; title: string }[] | null>(response) ?? []))
        last = Number(response.headers.get('x-pagination-total-pages'))
      }
      // Saved filters are in this list too, with ids below zero, and cannot hold a task.
      const real = projects.filter(({ id }) => id > 0)
      const project = pick(real, values.project, ({ title }) => title)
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
    async find(context, { url = '', key }, item) {
      type Found = { title: string; description: string; created: string }
      const newest = at(url, '/api/v1/tasks?sort_by=id&order_by=desc&per_page=30')
      const tasks = await answerOf<Found[]>(context, newest, { headers: bearer(key) })
      return tasks.find(({ title, description, created }) =>
        isSame(item, { title, text: description, time: created }),
      )
    },
  },
])

const trello = ({ key = '', token = '' }: Values) => formOf({ key, token })

/** An item is tried for two weeks, so nothing older can be the one that is looked for. */
const lately = ({ now }: Context) => now() - 15 * 86_400_000

/** The text of an item in monday.com. */
const describe = (context: Context, key: string | undefined, id: string, item: OutgoingItem) =>
  monday(
    context,
    key,
    'mutation ($item: ID!, $body: String!) { create_update (item_id: $item, body: $body) { id } }',
    { item: id, body: toHtml(item) },
  )

async function monday<Result>(
  context: Context,
  key = '',
  query: string,
  variables: Record<string, unknown>,
): Promise<Result> {
  const { data, errors } = await answerOf<{ data?: Result; errors?: { message: string }[] }>(
    context,
    'https://api.monday.com/v2',
    { headers: { Authorization: key }, json: { query, variables } },
  )
  if (errors?.[0] || !data)
    throw new UserError(`monday.com did not accept this: ${errors?.[0]?.message ?? 'no answer'}`)
  return data
}
